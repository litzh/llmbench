"""Command line for authoring, inspecting, verifying and scoring local datasets."""

import asyncio
import json
from datetime import datetime
from pathlib import Path

import typer
import yaml
from pydantic import ValidationError
from rich.console import Console
from rich.progress import Progress

from . import __version__
from .agy import app as agy_app
from .config import read_config
from .diagnostic import DiagnosticConfig, generate_diagnostic
from .evaluator import score_dataset
from .experiment import forecast, prepare, restore, stages
from .generator import generate
from .models import DEFAULT_MODELS, load_models
from .monitor import monitor
from .preview import write_preview
from .report import write_report
from .runner import execute
from .storage import load_items, manifest, write_json
from .validation import check_integrity, validate

app = typer.Typer(
    no_args_is_help=True,
    add_completion=False,
    help="生成和校验三维积木题库，使用独立上下文进行严格单轮或限时检查点评测。",
    pretty_exceptions_enable=False,
)
app.add_typer(agy_app, name="agy")
console = Console(highlight=False)
stderr = Console(stderr=True, highlight=False)


@app.callback(invoke_without_command=True)
def root(ctx: typer.Context, version: bool = typer.Option(False, "--version", help="显示版本。")):
    if version:
        console.print(f"mrbench {__version__}")
        raise typer.Exit()
    if ctx.invoked_subcommand is None:
        console.print(ctx.get_help())


def show(result):
    status = result["status"]
    if result.get("tasks"):
        console.print(
            f"物体 {result['shapes']} · 题目 {result['items']} · "
            + " · ".join(f"{k} {n}" for k, n in result["tasks"].items())
        )
        if result["positions"]:
            console.print(
                "答案分布  "
                + "   ".join(f"{k} × {n}" for k, n in sorted(result["positions"].items()))
            )
        if result["shortcuts"]:
            rates = result["shortcuts"]["accuracy"]
            console.print(
                "无题干测试  " + "   ".join(f"{k} {rate:.2%}" for k, rate in rates.items())
            )
            if "contrast_accuracy" in result["shortcuts"]:
                console.print(
                    f"固定选项四目标组 {result['shortcuts']['verified_fixed_option_groups']} · 已验证每个答案恰好一次"
                )
    for warn in result["warnings"]:
        console.print(warn, style="yellow", markup=False)
    for error in result["errors"][:10]:
        stderr.print(error, style="red", markup=False)
    console.print(
        f"校验 {status}", style={"PASS": "green", "WARN": "yellow", "FAIL": "red"}[status]
    )


@app.command("generate")
def generate_cmd(
    config: Path | None = typer.Option(
        None, "--config", "-c", exists=True, dir_okay=False, help="YAML 生成配置。"
    ),
    out: Path | None = typer.Option(
        None, "--out", "-o", help="输出到新目录，默认 datasets/<name>。"
    ),
    suite: str | None = typer.Option(None, help="指定 diagnostic 生成多表征诊断题库。"),
    task: str | None = typer.Option(None, help="match、reconstruct 或 all。"),
    count: int | None = typer.Option(
        None, "--count", "-n", help="基础物体数量，每个物体可出多题。"
    ),
    difficulty: str | None = typer.Option(
        None, "--difficulty", "-d", help="easy、medium、hard、expert 或 mixed。"
    ),
    seed: str | None = typer.Option(None, help="固定随机种子。"),
    kind: str | None = typer.Option(None, "--type", help="Match 题型 choice、binary 或 multiple。"),
    angles: str | None = typer.Option(None, help="旋转角度，用英文逗号分隔。"),
    views: str | None = typer.Option(None, help="重建视图 single、dual、triple，可用逗号组合。"),
    visibility: float | None = typer.Option(
        None, "--min-visibility", help="覆盖难度预设的最低可见比例 (0, 1]。"
    ),
    overwrite: bool = typer.Option(
        False, "--overwrite", help="替换已有题库，拒绝覆盖未管理的文件。"
    ),
):
    """生成固定种子的题库，校验通过后发布。命令行优先于配置文件。"""
    raw = yaml.safe_load(config.read_text(encoding="utf-8")) if config else {}
    if not isinstance(raw, dict):
        raise ValueError("配置文件顶层应为对象")
    if suite is not None or "suite" in raw:
        if any(v is not None for v in (task, kind, angles, views, visibility)):
            raise ValueError("诊断题库使用固定任务和双视图，不接受标准题库的题型和渲染参数")
        overrides = dict(suite=suite, count=count, difficulty=difficulty, seed=seed)
        raw.update({k: v for k, v in overrides.items() if v is not None})
        cfg = DiagnosticConfig.model_validate(raw)
        generate_bank = generate_diagnostic
    else:
        generate_bank = generate
        cfg = read_config(
            config,
            task=task,
            kind=kind,
            angles=angles,
            views=views,
            visibility=visibility,
            count=count,
            difficulty=difficulty,
            seed=seed,
        )
    if out is None and (not cfg.name or Path(cfg.name).name != cfg.name or cfg.name == ".."):
        raise ValueError("请指定有效 name 或显式指定 --out")
    dest = out or Path("datasets") / cfg.name
    with Progress(console=stderr, disable=not stderr.is_terminal, transient=True) as bar:
        job = bar.add_task("生成物体", total=cfg.count)

        def progress(n):
            bar.update(job, completed=n, description="校验题库" if n == cfg.count else "生成物体")

        meta, result = generate_bank(cfg, dest, overwrite=overwrite, progress=progress)
    console.print(f"{dest}  ·  {meta['dataset_hash'][:12]}", markup=False)
    show(result)


@app.command("validate")
def validate_cmd(
    dataset: Path,
    rerender: bool = typer.Option(False, "--rerender", help="重新渲染并逐像素比对。"),
    strict: bool = typer.Option(False, "--strict", help="有警告时也以非零状态退出。"),
    as_json: bool = typer.Option(False, "--json", help="标准输出为 JSON。"),
):
    """独立校验题库和无题干基线，保存 validation.json。"""
    result = validate(dataset, rerender=rerender)
    if as_json:
        typer.echo(json.dumps(result, ensure_ascii=False))
    else:
        show(result)
    if result["errors"] or (strict and result["warnings"]):
        raise typer.Exit(1)


@app.command("preview")
def preview_cmd(
    dataset: Path,
    out: Path | None = typer.Option(
        None, "--out", "-o", help="默认在题库根目录生成 preview.html。"
    ),
):
    """生成离线审题页面，包含参考答案，不可提供给模型。"""
    check_integrity(dataset)
    path = out or dataset / "preview.html"
    write_preview(dataset, path)
    console.print(f"预览（含答案）  {path.resolve()}", markup=False)


@app.command("inspect")
def inspect_cmd(
    dataset: Path,
    item_id: str | None = typer.Argument(None, help="题号或唯一前缀。省略时查看清单。"),
):
    """以 JSON 显示题库摘要，或单道题的相机、结构和答案。"""
    meta = check_integrity(dataset)
    data = {k: v for k, v in meta.items() if k != "hashes"}
    if item_id:
        found = [item for item in load_items(dataset) if item["id"].startswith(item_id)]
        if len(found) != 1:
            raise ValueError(f"匹配到 {len(found)} 道题，请指定唯一的题号前缀")
        data = found[0]
    typer.echo(json.dumps(data, ensure_ascii=False, indent=2))


@app.command("score")
def score_cmd(
    dataset: Path,
    predictions: Path = typer.Option(
        ...,
        "--predictions",
        "-p",
        exists=True,
        dir_okay=False,
        help="每行一个包含 id 和 response 的 JSON 对象。",
    ),
    task: str | None = typer.Option(
        None, help="match、reconstruct 或 diagnostic，单任务题库自动选择。"
    ),
    out: Path | None = typer.Option(None, "--out", "-o", help="JSON 报告，默认写入预测文件旁。"),
    diff_dir: Path | None = typer.Option(None, "--render-diff", help="重建错误对齐图的输出目录。"),
    suite: str | None = typer.Option(None, help="诊断子集，与 run 的选题条件一致。"),
    modality: str | None = typer.Option(None, help="按输入表征筛选，支持逗号分隔。"),
    ability: str | None = typer.Option(None, help="按诊断能力筛选，支持逗号分隔。"),
    variant: str | None = typer.Option(None, help="按诊断变体筛选，支持逗号分隔。"),
    difficulty: str | None = typer.Option(None, help="只评分选定难度。"),
    offset: int = typer.Option(0, min=0, help="筛选后跳过的题目数。"),
    limit: int | None = typer.Option(None, min=1, help="限制评分题目数。"),
):
    """按任务评分已有模型回答，不发起网络请求。"""
    meta = check_integrity(dataset)
    if task is None:
        if len(meta["tasks"]) > 1:
            raise ValueError("请用 --task 选择 match 或 reconstruct")
        task = next(iter(meta["tasks"]))
    report = out or predictions.with_suffix(f".{task}.score.json")
    for dest in (report, diff_dir):
        if dest and dest.resolve().is_relative_to((dataset / "public").resolve()):
            raise ValueError("评分结果包含答案，不能写入 public/")
    if report.resolve() in {
        (dataset / p).resolve()
        for p in [*meta["hashes"], "manifest.json", "validation.json", "preview.html"]
    }:
        raise ValueError("报告路径不能覆盖题库文件")
    if report.resolve() == predictions.resolve():
        raise ValueError("报告路径不能与预测文件相同")
    result = score_dataset(
        dataset,
        task,
        predictions,
        diff_dir=diff_dir,
        review_dir=report.parent,
        suite=suite,
        modality=modality,
        ability=ability,
        variant=variant,
        difficulty=difficulty,
        offset=offset,
        limit=limit,
    )
    result["dataset_hash"] = meta["dataset_hash"]
    result["scorer_version"] = __version__
    if task == "diagnostic":
        result["dataset_total"] = meta["item_count"]
    write_json(report, result)
    console.print(f"有效回答 {result['valid']}/{result['total']}")
    if task in ("match", "diagnostic"):
        console.print(f"准确率 {result['accuracy']:.2%}")
    elif task == "describe":
        console.print(f"描述格式有效率 {result['valid_rate']:.2%}")
    else:
        console.print(
            f"完全一致 {result['exact_match_rate']:.2%}   平均 3D IoU {result['mean_3d_iou']:.2%}"
        )
    show_checkpoint(result)
    console.print(f"评分报告  {report}", markup=False)


def show_checkpoint(result):
    if not (metrics := result.get("checkpoint")):
        return
    label = "有效率" if result["task"] == "describe" else "正确率"
    first, gain = metrics["first_answer_seconds"], metrics["revision_gain"]
    console.print(
        f"正常提交{label} {metrics['final_accuracy']:.2%}  ·  "
        f"含恢复{label} {metrics['budget_accuracy']:.2%}  ·  "
        f"暂存覆盖 {metrics['checkpoint_coverage']:.2%}"
    )
    parts = [f"超时恢复 {metrics['recovered']}/{metrics['timeouts']}"]
    if first is not None:
        parts.append(f"首次答案中位 {first:.2f}s")
    if gain is not None:
        parts.append(f"修订收益 {gain * 100:+.2f} 个百分点（{metrics['revision_count']} 题）")
    console.print("  ·  ".join(parts))


@app.command("models")
def models_cmd(
    config: Path = typer.Option(DEFAULT_MODELS, "--config", "-c", help="本地模型注册表。"),
):
    """离线检查模型别名、能力声明和鉴权配置，不打印密钥或发送请求。"""
    for name, spec in load_models(config).items():
        try:
            auth = "已配置" if spec.credential() else "免鉴权"
        except ValueError as exc:
            auth = str(exc)
        console.print(
            f"{name}  ·  {spec.model}  ·  {'图文' if spec.vision else '文本'}  ·  {auth}",
            markup=False,
        )


async def _run_with_status(run, plan, items, specs, resume):
    async with monitor(stderr, plan["task"], len(items)) as meter:
        return await execute(run, plan, items, specs, resume=resume, meter=meter)


@app.command("run")
def run_cmd(
    dataset: Path | None = typer.Argument(None, help="题库目录，续跑时省略。"),
    task: str | None = typer.Option(
        None, help="match、reconstruct、describe、build、relay 或 diagnostic。"
    ),
    suite: str | None = typer.Option(
        None,
        help="诊断子集 quick、core、ceiling、contrast、generalization 或 diagnostic 全集。无诊断筛选时默认 quick。",
    ),
    modality: str | None = typer.Option(
        None, help="输入表征 png、svg、voxlang、coordinates，可用逗号组合。"
    ),
    ability: str | None = typer.Option(
        None, help="诊断能力，如 count、chirality、discrimination，可用逗号组合。"
    ),
    variant: str | None = typer.Option(
        None,
        help="诊断变体 base、path、relative、view、mirror、edit、mirror_edit、permute1/2/3，可用逗号组合。",
    ),
    model: str | None = typer.Option(
        None, "--model", "-m", help="模型别名，Relay 同模型时也可使用。"
    ),
    encoder: str | None = typer.Option(None, help="Relay 描述模型。"),
    decoder: str | None = typer.Option(None, help="Relay 重建模型。"),
    config: Path | None = typer.Option(
        None, "--config", "-c", help="模型配置，默认 configs/models.yaml。"
    ),
    out: Path | None = typer.Option(
        None, "--out", "-o", help="新实验目录，默认在 runs 下自动创建。"
    ),
    limit: int | None = typer.Option(None, min=1, help="按筛选后的题目数限制请求范围。"),
    offset: int = typer.Option(0, min=0, help="跳过筛选后的前 N 题。"),
    view: str | None = typer.Option(None, help="只跑 single、dual 或 triple。"),
    difficulty: str | None = typer.Option(None, help="只跑选定难度。"),
    concurrency: int | None = typer.Option(None, min=1, max=64, help="覆盖每个模型的并发上限。"),
    max_retries: int | None = typer.Option(
        None, min=0, max=8, help="每次请求最多重试次数，0 禁止重试。"
    ),
    protocol: str | None = typer.Option(
        None, help="strict 单轮无工具（默认），checkpoint 仅允许计时与暂存答案。"
    ),
    timeout: int | None = typer.Option(
        None, min=1, max=3600, help="秒数。strict 限单次请求，checkpoint 限整题。"
    ),
    resume: Path | None = typer.Option(None, help="继续已有实验，跳过已回答的阶段。"),
    stream: bool | None = typer.Option(
        None, "--stream/--no-stream", help="默认流式接收，关闭时只在整题返回后更新用量。"
    ),
    no_cache: bool = typer.Option(False, "--no-cache", help="禁用同级实验之间的描述缓存。"),
    dry_run: bool = typer.Option(False, "--dry-run", help="只输出计划和可选成本估算，不发请求。"),
    input_tokens: int | None = typer.Option(
        None, "--estimate-input-tokens", min=0, help="每次请求预估输入 tokens。"
    ),
    output_tokens: int | None = typer.Option(
        None, "--estimate-output-tokens", min=0, help="每次请求预估输出 tokens。"
    ),
):
    """执行模型评测，自动记录进度、评分与生成 HTML 报告。"""
    if resume:
        if (
            max_retries is not None
            or timeout is not None
            or protocol is not None
            or any(
                (
                    dataset,
                    task,
                    suite,
                    modality,
                    ability,
                    variant,
                    model,
                    encoder,
                    decoder,
                    out,
                    limit,
                    offset,
                    view,
                    difficulty,
                    concurrency,
                    no_cache,
                )
            )
        ):
            raise ValueError(
                "续跑使用已保存的实验设置，可附加 --config、--dry-run 或 --no-stream/--stream"
            )
        run = resume
        plan, items, specs = restore(run, config)
        if stream is not None:
            specs = {
                name: spec.model_copy(update={"stream": stream}) for name, spec in specs.items()
            }
    else:
        if dataset and task is None and manifest(dataset)["schema_version"] == 3:
            task = "diagnostic"
        if task == "diagnostic" and not any((suite, ability, modality, variant)):
            suite = "quick"
        if not dataset or not task:
            raise ValueError("请提供题库目录和 --task，或使用 --resume")
        aliases = stages(task, model, encoder, decoder)
        plan, items, specs = prepare(
            dataset,
            config or DEFAULT_MODELS,
            task,
            aliases,
            limit=limit,
            offset=offset,
            view=view,
            difficulty=difficulty,
            concurrency=concurrency,
            max_retries=max_retries,
            timeout=timeout,
            cache=not no_cache,
            suite=suite,
            modality=modality,
            ability=ability,
            variant=variant,
            stream=stream,
            protocol=protocol if protocol is not None else "strict",
        )
        run = out or Path("runs") / f"{datetime.now():%Y%m%d-%H%M%S-%f}-{task}"
    if dry_run:
        typer.echo(
            json.dumps(
                forecast(plan, specs, input_tokens, output_tokens, resume=resume),
                ensure_ascii=False,
                indent=2,
            )
        )
        return
    if input_tokens is not None or output_tokens is not None:
        raise ValueError("成本估算参数仅用于 --dry-run")
    console.print(f"实验  {run}  ·  {len(items)} 题  ·  {plan['protocol']}", markup=False)
    result = asyncio.run(_run_with_status(run, plan, items, specs, bool(resume)))
    console.print(
        f"有效回答 {result['valid']}/{result['total']}  ·  {result['status_counts']}", markup=False
    )
    for metric, title in (
        ("accuracy", "准确率"),
        ("exact_match_rate", "完全一致"),
        ("mean_3d_iou", "3D IoU"),
        ("valid_rate", "描述格式有效率"),
    ):
        if metric in result:
            console.print(f"{title} {result[metric]:.2%}")
    show_checkpoint(result)
    usage = result["usage"]
    console.print(
        f"请求 {usage['requests']}  ·  缓存 {usage['cache_hits']}  ·  耗时 {usage['elapsed_seconds']:.1f}s"
    )
    est_in, est_out = usage["estimated_input_tokens"], usage["estimated_output_tokens"]
    approx = "≈" if est_in or est_out else ""
    console.print(
        f"输入 {'≈' if est_in else ''}{usage['input_tokens'] + est_in:,} · 平均 {usage['input_tps'] or 0:,.1f} TPS  │  "
        f"输出 {'≈' if est_out else ''}{usage['output_tokens'] + est_out:,} · 平均 {usage['output_tps'] or 0:,.1f} TPS  │  "
        f"合计 {approx}{usage['total_tokens'] + est_in + est_out:,} tokens"
    )
    if usage["unmetered_requests"]:
        console.print(
            f"{usage['unmetered_requests']} 次请求缺少网关用量，≈ 为文本估算，不含未计量图片。"
        )
    if usage["cost_usd"] is not None:
        console.print(f"已计价部分约 ${usage['cost_usd']:.6f}")
    if usage["unpriced_requests"]:
        console.print(f"未计价请求 {usage['unpriced_requests']}")
    console.print(f"报告  {run.resolve() / 'report.html'}", markup=False)
    if plan["task"] == "diagnostic":
        console.print(f"能力分析  {run.resolve() / 'profile.html'}", markup=False)
    if any(result["status_counts"].get(status) for status in ("api_error", "timeout")):
        raise typer.Exit(1)


@app.command("report")
def report_cmd(run: Path, out: Path | None = typer.Option(None, "--out", "-o")):
    """从实验摘要重新生成离线 HTML 报告，无需模型。"""
    console.print(str(write_report(run, out)), markup=False)


@app.command("compare")
def compare_cmd(
    runs: list[Path] = typer.Argument(..., exists=True, help="诊断实验目录或离线评分 JSON。"),
    out: Path = typer.Option(
        Path("reports/comparison.html"), "--out", "-o", help="同时保存 HTML 与同名 JSON。"
    ),
):
    """分析单次诊断，或在相同题号上比较多组模型。"""
    from .comparison import compare_runs

    result = compare_runs(runs, out)
    console.print(
        f"{len(runs)} 份实验 · 共同 {result['common_total']} 题 · 合计去重 {result['union_total']} 题"
    )
    console.print(str(out.resolve()), markup=False)


def main(argv=None):
    try:
        app(args=argv, prog_name="mrbench")
    except SystemExit as exc:
        return exc.code
    except ValidationError as exc:
        for error in exc.errors():
            field = ".".join(map(str, error["loc"])) or "config"
            stderr.print(f"{field} · {error['msg']}", style="red", markup=False)
        return 2
    except (ValueError, OSError, yaml.YAMLError, KeyError) as exc:
        stderr.print(f"错误 · {exc}", style="red", markup=False)
        return 2
    return 0
