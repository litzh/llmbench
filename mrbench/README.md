# mrbench 0.5

面向多模态模型和纯文本模型的三维空间能力基准。对同一批积木分别提供 PNG、SVG 源码、VoxLang 和三维坐标，测量能力门槛、相似结构辨别和表征迁移。默认单轮独立作答，可选限时检查点协议。使用 Python 3.10+，仅 API 实跑需要模型服务。

[诊断题库预览](datasets/diagnostic-v1/preview.html) · [校验结果](datasets/diagnostic-v1/validation.json) · [离线规则对比](reports/svg-baselines.html) · [生成配置](configs/diagnostic.yaml)

## V0.5 限时检查点

在项目目录执行 `uv sync --locked`。已有命令默认使用 `--protocol strict`，保持单轮无工具评测。选择 `--protocol checkpoint` 时，每题只向模型开放本地 `checkpoint` 函数。模型可以查时间和暂存完整候选答案，得不到任何判题、渲染、计算或搜索结果。

### 先试一题

```bash
# 检查选题与请求预算，不调用模型。去掉 --dry-run 后会实际发送请求
uv run mrbench run datasets/diagnostic-v1 -m vision-a --suite quick --modality png \
  --protocol checkpoint --timeout 600 --max-retries 0 --limit 1 --dry-run

# 通过本地 AGY 适配器主持一道题，不使用 API
uv run mrbench agy serve datasets/diagnostic-v1/public/diagnostic.jsonl \
  25cad5fc06969df4 --timeout 600 -o runs/agy-demo/predictions.jsonl
```

AGY 需要宿主转发题面、图片和工具消息。收到 `ready` 后，输入 `{"answer":"B"}` 暂存、`{}` 查时，宿主用 `{"final":"ANSWER: C"}` 交卷。每题一个进程，可并发追加同一预测文件。完整的 Quick PNG 选题、事件格式、续接与离线评分见 [AGY 接入说明](examples/agy/README.md)。

### 时间与工具规则

| 600 秒示例 | 已用比例 | 返回状态 | 提示 |
| --- | --- | --- | --- |
| 0–300 秒 | 低于 50% | `normal` | 尽早保存初步判断 |
| 300–480 秒 | 50% 起 | `reminder` | 暂存或验证候选答案 |
| 480–570 秒 | 80% 起 | `warning` | 尽快收尾 |
| 570–600 秒 | 95% 起 | `urgent` | 立即提交，关闭后续工具调用 |
| 满 600 秒 | 100% | `timeout` | 停止等待，离线尝试恢复 |

- `--timeout` 单位为秒，省略时使用模型的 `timeout_seconds`。首次排队和限流结束后开始计时，后续请求、限流和重试共用剩余时间。每阶段最多 8 次检查点，查询也计次，第 8 次要求立即交卷。每次工具调用都可能增加一次模型请求及历史输入费用。`--dry-run` 分列基础请求数和不含重试的请求上限。
- `checkpoint()` 或 `checkpoint(answer=null)` 只查时间。`checkpoint(answer="B")` 记录新候选，支持 YES/NO、多选、完整 VoxLang 或任务要求的文本，最多 32,768 字符。每轮只接受一个调用。未知工具、重复字段、非法参数和越过上限的工具请求均以 `tool_call` 结束。
- API 需要支持 Chat Completions 的 `tools`、`tool_choice` 和多轮工具消息。支持流式和 `--no-stream`，不会回传或落盘独立推理字段。普通 API 只能在模型调用检查点时返回时间，无法向进行中的推理插入提醒。若首次调用前就超时，仍然没有答案可恢复。AGY 额外发出三个 `timer` 事件，支持中断的宿主可主动催交。断开连接不能保证服务端停止计费。
- 各题独立，Relay 两个阶段只传递描述、共用题目时限，按第二阶段的重建答案计分。使用不同模型时请设置相同的时限。检查点协议关闭跨实验描述缓存。
- 每次检查点立即写入 `checkpoints.jsonl`。进程中断后使用 `uv run mrbench run --resume <实验目录>`，有落盘检查点时保留剩余时间，停机时间也计入预算。超时题不会重问。已有检查点后遇到接口错误也保留原记录。时限和协议不能在续跑时修改。

### 得分与复核

正常提交始终优先，哪怕答错。**只有超时才恢复最后一个格式有效的候选**，有效性沿用原评分器，重建还要通过几何检查。程序不会从多个候选中挑选得分最高的答案。截断、接口错误、违规调用、无效终答均不回退。原始 `predictions.jsonl` 保留超时状态和未评分时间线，离线 `score` 会重新判定并恢复。每条外部预测应包含 `id`、`protocol`、`timeout_seconds`、`latency_seconds`、`status`、`response`、`checkpoints`。每次调用按顺序记录 `elapsed_seconds` 和 `answer`，查询时答案为 null。

| 报告指标 | 计算方式 |
| --- | --- |
| 正常提交正确率 | 正常终答正确数 / 全部题目 |
| 预算内正确率 | 含超时恢复的正确数 / 全部题目，作为主得分 |
| 暂存覆盖率 | 至少提交过一次候选的题目比例，不含只查时间 |
| 超时恢复率 | 成功恢复有效候选数 / 超时题数，恢复后仍可能答错 |
| 首次有效答案 | 每题首次有效候选或正常有效终答的耗时中位数，只统计有有效答案的题 |
| 修订收益 | 同时有有效候选和正常有效终答的题中，终答相对首次有效候选的正确率变化 |

Describe 的成功指描述格式有效。报告按 30、60、120、300、600 秒及实际截止时间中不超过时限的档位回放，重现该时点已提交或可恢复的答案。回放无法预测模型在另一时限下会如何分配推理时间。`compare` 只对齐相同协议，检查点实验还要求时限一致。旧的无协议报告按 strict 读取。

## V0.4 空间诊断

默认诊断题库 `datasets/diagnostic-v1` 有 96 个基础结构，四档难度各 24 个。每个结构产生 85 条独立请求，共 **8,160 题**，其中 3,648 题输入 SVG 源码。一次快速筛查只取 64 题。预览页可以切换同题表征，文本条件下的配图只供人审阅。

### 先看一道题

同一道近似辨别题的 [完整 SVG 提示词](examples/svg/question.txt)、[目标主视图](examples/svg/target-main.svg)、[目标右视图](examples/svg/target-right.svg) 和 [对应 PNG 拼图](datasets/diagnostic-v1/public/images/63de8cdbef8fb08c.png) 可直接打开。选择 `--modality svg` 时，整条用户消息是普通字符串，含内联 SVG，无图片附件。模型配置可声明 `vision: false`。

两种视觉表征都用右侧相差 90° 的双视图。先剔除内部面、背面和遮挡区域，合并裁剪产生的内部切线，将可见面顶点量化到 0.1 像素，再按屏幕几何排序。SVG 不含三维坐标、体素分组、语义 ID 或相机参数。PNG 由同一组顶点绘制，浏览器和 Pillow 的边缘抗锯齿可能不同。SVG 只作为文本发送，不执行其中的内容或模型返回的代码。

### 运行与费用

在项目目录执行 `uv sync --locked`，按下文配置模型。下列命令都不会发送请求。

```bash
uv run mrbench validate datasets/diagnostic-v1 --strict --rerender
uv run mrbench preview datasets/diagnostic-v1
uv run mrbench run datasets/diagnostic-v1 -m vision-a --suite quick --dry-run
uv run mrbench run datasets/diagnostic-v1 -m vision-a --suite contrast --modality svg --limit 4 --dry-run
uv run mrbench run datasets/diagnostic-v1 -m vision-b --suite core --ability chirality --modality png,svg --dry-run
uv run mrbench run datasets/diagnostic-v1 -m vision-b --ability discrimination --modality svg --variant base,path,relative --dry-run
```

去掉 `--dry-run` 会实际调用模型。建议先跑一组固定选项的 4 道 SVG 题。当前题库最长提示词有 36,987 个字符，`input_summary` 会列出筛选后的表征、能力、最长及累计字符数。字符数与计费 token 数不同，需留足上下文和输出空间。大规模评测前先核对预算、并发、超时和重试设置。

```bash
uv run mrbench run datasets/diagnostic-v1 -m vision-a --suite contrast --modality svg \
  --limit 4 --timeout 300 --max-retries 0 -o runs/a-svg
uv run mrbench run datasets/diagnostic-v1 -m vision-b --suite contrast --modality svg \
  --limit 4 --timeout 300 --max-retries 0 -o runs/b-svg
uv run mrbench compare runs/a-svg runs/b-svg -o reports/a-vs-b.html
```

诊断题库可省略 `--task diagnostic`。同时省略子集、能力、表征和变体时，`run` 默认选择 `quick`。只指定表征、能力或变体时从全库筛选，运行全集请用 `--suite diagnostic`。表征、能力和变体各自可用英文逗号列出多个值，不同字段取交集。再按 `--difficulty`、`--offset`、`--limit` 限定范围。切断题组会减少可配对样本，报告只对齐已选中的题。表征间比较应把相应表征放在同一次实验中。

| run 的 --suite | 选题方式 | 全部表征 | 仅 SVG |
| --- | --- | ---: | ---: |
| quick | 前 4 个结构各取 10 道 PNG 基础题，近似辨别再取 3 种文本、SVG 相对路径、PNG 换序和镜像 | 64 | 8 |
| core | 仅基准条件，用于分能力测门槛 | 3,552 | 960 |
| contrast | 固定四个选项，让四个结构轮流作为目标 | 1,536 | 384 |
| ceiling | 镜像辨别、近似辨别和重建的全部条件 | 4,320 | 1,632 |
| generalization | 所有 SVG 及近似辨别、重建的其他表征 | 6,048 | 3,648 |
| diagnostic | 全库 | 8,160 | 3,648 |

### 能力与变体

| --ability | 考察内容 | 答题方式 |
| --- | --- | --- |
| color、count | 识别着色方块、数方块。颜色识别仅提供 PNG 和 SVG | 四选一 |
| adjacency、distance | 两个标色方块是否共面相邻、沿连接图最短步数 | 判断、四选一 |
| topology、direction | 计数非分叉直角拐点、辨别两个局部方向是否平行 | 四选一、判断 |
| rotation、chirality | 旋转后重合，分别用单块移动、镜像作为反例 | 判断 |
| discrimination | 等块数、等连接图、等分段的两对手性结构 | 四选一 |
| reconstruct | 从双视图或坐标重建，不给出可直接复制的 VoxLang | 输出 VoxLang |

`--modality` 支持 `png`、`svg`、`voxlang`、`coordinates`。文本控制组独立旋转各物体，打乱坐标顺序或重新选择遍历起点。纯文本模型只可选后三种。不同表征所需的计数、解析、数值推理与上下文长度有差异，分差只支持定位待验证的瓶颈。

- `base` 是基准题。SVG 用 polygon 表达，`path` 和 `relative` 改用绝对与相对路径，保持有序顶点、颜色、视图和答案一致。
- `view` 重新选择目标的双视角，适用于 PNG、SVG 的近似辨别和重建。
- `permute1`、`permute2`、`permute3` 循环移位选项。报告按实际选中的结构比较，单独统计四次选择一致率与四次全对率。
- `mirror`、`edit`、`mirror_edit` 分别把目标改成镜像、移动一个末端方块、改动后的镜像。与基准题组成固定选项四目标组，校验器逐字节比对选项像素或文本，确认每个答案出现一次。报告列出四次选择互异率和四次全对率。

### 如何判读

每次诊断自动生成逐题复核页 `report.html` 和能力分析 `profile.html`，对应的 JSON 为 `summary.json` 与 `profile.json`。`compare` 接收一个或多个实验目录或离线评分 JSON，要求题库摘要相同。默认在共同题号上比较，允许切换到各自范围查看覆盖率。无共同题号时不计算逐题得失。

- 门槛按能力、表征和难度分组，仅统计 `base`。用 `(正确率 − 随机概率) / (1 − 随机概率)` 调整答对率与 Wilson 95% 区间。四选一取 0.25，判断取 0.5，重建按完全一致率计算，随机概率按 0 处理。低于随机表现时校正分可为负。
- 区间下限至少 70% 记为通过，上限低于 70% 记为未通过，其他情况待定。少于 8 个基础结构或全部缺失、超时、请求出错的分组也记为待定。无效或缺失回答在主分数中计零。70% 和最低样本量为初始分析约定，尚未用真实模型校准。快速筛查用于找线索，不能给出可靠的门槛结论。
- 相似度分组仅统计近似辨别基础题。旋转相似度取目标在 23 个非恒等保向旋转和任意整数平移下的最大三维 IoU。镜像相似度对镜像枚举全部 24 种保向旋转。末端移动一块的 IoU 为 `(n−1)/(n+1)`，会随总块数变化。
- 表征迁移只比较同一基题。成对指标同时给出两次全对率、正确率变化和是否按预期保持或改变选择。稳定选错或每次改选错误结构都可能符合行为预期，需要结合全对率。跨变体汇总的多次测量相关，不能当作独立样本。

标准诊断库的 96 道 SVG 基础近似辨别题中，始终选源码最长项可得 35.94%（并列平分）。在完整的四目标组中，同一策略得 25%。用 `uv run examples/svg_baselines.py` 可生成三种忽略目标的规则在全部 960 道 SVG 近似辨别题上的[对比报告](reports/svg-baselines.html)，其中并列取首个选项，包含换序、改写和视角变体。报告不含真实模型成绩。

### 复现与离线评分

```bash
uv run mrbench generate --suite diagnostic -n 4 --seed 42 -o datasets/diag-small
uv run mrbench generate -c configs/diagnostic.yaml -o datasets/diag-reproduction
uv run mrbench score datasets/diagnostic-v1 -p runs/a-svg/predictions.jsonl \
  --suite contrast --modality svg --limit 4 -o reports/a-svg.json
uv run mrbench compare reports/a-svg.json -o reports/a-svg-profile.html
```

诊断题库采用 schema 3。`public/diagnostic.jsonl` 每条只公开题号、任务、类型、提示词和图片列表，文本题的 `images` 为空。按单题独立请求，不要让同一模型上下文看到其他表征或整份题库。外部评分默认以全库为分母，评测子集请在 `score` 重复相同筛选条件。不要将私有答案、预览或运行记录交给被测模型。

诊断库的简单档使用 6–8 块、3–5 段，中等档使用 9–11 块、4–5 段，其他几何范围沿用下方标准题库的预设。每个基础物体默认从最多 4 组符合要求的候选中，按两对结构的旋转和镜像相似度之和优先选取，配置项为 `candidates`。每个目标等概率从组内四种结构选取。每块在两视图中较高的可见率应达到该档阈值，按裁剪后描边前的投影面积计算。双视图降低遮挡歧义，不能保证数学上的唯一解。当前版本使用固定题组，未包含自适应追问、连续动作或新物体族。

## 标准题库与基础流程

[直接打开标准题库预览](datasets/standard-v2/preview.html) · [查看校验结果](datasets/standard-v2/validation.json) · [标准配置](configs/standard.yaml)

标准题库包含 100 个不同的手性物体，每个物体有 1 道单选题和 3 道重建题，共 400 题。预览内含答案，给模型的内容仅来自 `public/`。V0.1 的 `mcq_v1`、`i2t2i_v1` 仅供历史对照，命令与文件格式均已更新。

## 快速开始

在 `mrbench/` 目录运行以下命令。

```bash
uv sync --locked
uv run mrbench --help
uv run mrbench generate -c configs/quick.yaml --out datasets/demo
uv run mrbench validate datasets/demo --rerender
uv run mrbench preview datasets/demo
uv run mrbench inspect datasets/demo
```

用浏览器直接打开 `datasets/demo/preview.html`。可按任务、题型、难度、方块数筛选，按 ← → 翻页，放大题图，展开答案后拖动三维参考物体。标记疑题后可以填写备注并导出 JSONL。标记只存于当前浏览器，若禁用了本地存储，请在关闭前导出。发送审题页给协作者时需保留题图的相对路径。

## 接入模型

使用 [模型配置模板](configs/models.example.yaml) 为每个服务创建一个别名。首次配置运行以下命令，已有本地配置会保留。

```bash
cp -n configs/models.example.yaml configs/models.yaml
chmod 600 configs/models.yaml
uv run mrbench models
```

编辑 `configs/models.yaml`。文件已从 Git 忽略，密钥建议使用 `${环境变量名}` 引用当前进程环境变量。不会自动加载 .env 文件。也可以在本地配置里填写密钥字符串，免鉴权服务写 `api_key: null`。切勿在共享示例或运行参数中放入密钥。

```yaml
defaults:
  provider: openai-compatible
  timeout_seconds: 240
  concurrency: 2
  rpm: 30
  max_retries: 0
models:
  vision-a:
    base_url: "https://your-gateway.example/v1"
    model: "your-vision-model"
    api_key: "${MRBENCH_API_KEY}"
    vision: true
  text-decoder:
    base_url: "http://127.0.0.1:8000/v1"
    model: "your-text-model"
    api_key: null
    vision: false
```

客户端按 Chat Completions 格式请求，在网关前缀后追加 `/chat/completions`，默认开启流式接收。每个模型可覆盖 defaults，可选 `temperature`、`reasoning_effort`、`max_tokens` 或 `max_completion_tokens`，最后两项互斥。未配置的采样参数不发送。`vision` 是操作者对能力的声明，`models` 只做离线检查。服务端是否实际使用了图像，需要另行验证。

### 实时进度与 token 统计

`mrbench run` 在交互终端每 250 毫秒刷新一次状态条，重定向或简易终端每 15 秒向 stderr 打印一行。示例中的数值仅用于展示格式。

```text
diagnostic  7/64  02:16  ·  近 10s 吞吐  ━━━━──────────────────────────────────
输入 ≈42,310  ≈0.0 TPS  │  输出 ≈2,052  ≈31.5 TPS  │  合计 ≈44,362
生成 1  ·  等首段 1  ·  最长静默 38s · diagnostic/1eed3e0d · 距超时 262s
```

- 输入 TPS 为近 10 秒提交的文本量除以窗口时长，无法直接测量服务端预填充速度。输出 TPS 按收到的增量统计，包含网关返回的推理增量，只计长度，不显示或保存推理文本。并发请求合并计算。等待长回答时输入 TPS 归零是正常现象。
- 最长静默显示最久未收到新内容的在途请求、题号前缀和该次请求的剩余时间。30 秒后状态变黄。保活消息不会重置静默时间。长时间静默可能来自排队、网关缓冲或未公开的推理。排队、限流与重试等待单独计数。
- `≈` 表示估算，暂按每 3 个 UTF-8 字节约 1 个 token 计算。不同模型、语言和 SVG 源码的实际分词会有偏差。图像等网关计量，绝不按 Base64 长度计算。收到用量后自动校正，未回报的估算值在 JSON 中独立保存，不参与计费。结束后显示累计输入、输出、合计和全程平均 TPS。续跑会带入已记录用量，缓存命中不重复计数。
- 网关默认收到 `stream: true` 和 `stream_options.include_usage: true`。如网关只接受前者，可在模型配置中设 `stream_usage: false`。如不支持流式，使用 `--no-stream` 或配置 `stream: false`。也可在续跑时临时切换，如 `uv run mrbench run --resume runs/a-svg --no-stream`。仅返回整段 JSON 的网关可正常评分，但输出用量要等请求结束才更新。

## 运行实验

| 任务 | 每题发给模型的内容 | 评分 |
| --- | --- | --- |
| match | 公开选择题拼图和提示词 | 准确率与错误类型 |
| reconstruct | 单、双或三视图拼图和重建提示词 | 结构对齐与 IoU |
| describe | 拼图和自然语言描述要求，不展示 DSL | 只检查格式，不能判断结构正确性 |
| build | 程序生成的中文搭建说明和 VoxLang 规则，不发图 | 每个物体一次，按重建评分 |
| relay | 第一阶段同 describe，第二阶段仅接收描述与解码提示词 | 按最终重建评分，描述失败时跳过解码 |

默认 `strict` 模式下每题每阶段只有一条独立的用户消息。无工具定义、历史对话、评分反馈或自动纠错。不执行函数、联网搜索或运行模型返回的代码。收到工具调用直接记作 `tool_call`，不继续对话。协议只约束客户端，若网关内置了服务端工具，应在网关侧一并关闭。模型可在一次请求中自行推理。报告保留最终文本，忽略独立的推理字段。

```bash
# 先预览请求数，不发网络请求，不创建运行目录
uv run mrbench run datasets/standard-v2 --task match -m vision-a --limit 1 --dry-run

# 以下命令会实际调用配置的模型。先用一题测试，关闭重试
uv run mrbench run datasets/standard-v2 --task match -m vision-a \
  --difficulty easy --limit 1 --max-retries 0 --timeout 240 -o runs/check-a

uv run mrbench run datasets/standard-v2 --task reconstruct -m vision-a --view dual --limit 3
uv run mrbench run datasets/standard-v2 --task describe -m vision-a --view dual --limit 3
uv run mrbench run datasets/standard-v2 --task build -m text-decoder --limit 3
uv run mrbench run datasets/standard-v2 --task relay --view dual --limit 3 \
  --encoder vision-a --decoder text-decoder

# 同一个模型独立完成两阶段时使用 --task relay -m vision-a
uv run mrbench run --resume runs/check-a --dry-run
uv run mrbench run --resume runs/check-a
uv run mrbench report runs/check-a
```

未指定 `--limit` 时运行整个筛选集合。先按 `--view` 和 `--difficulty` 筛选，再按题库顺序应用 `--offset` 和 `--limit`。自动评分仅使用此次选中的题目作分母。Describe 和 Relay 使用重建题的题号；Build 按物体去重，题号为 `build-<shape_id>`。同一批题目可以用不同模型别名分别运行。

### 运行记录和费用

- 每个实验写入独立目录，默认 `runs/<时间>-<任务>`。打开 `report.html` 审阅题图、模型回答、错误类型和重建差异。题图通过相对路径引用。报告、明细和中间描述可能含答案，勿提供给模型。
- `config.json` 记录题库摘要、选定题号、模型 ID、网关摘要和运行参数。`requests.jsonl` 只存提示词与图片相对路径。`responses.jsonl` 每阶段完成后立即落盘，保留状态、模型文本、用量和延迟。结束时生成 `predictions.jsonl`、`scores.jsonl`、`summary.json` 和报告。请求头、明文密钥和图片 Base64 不进入记录。
- 仅对尚未收到生成内容的超时、连接故障、HTTP 408、429 和 5xx 自动重试。流式超时覆盖整个请求。已收到部分输出后中断的请求不会自动重发，也不会用残缺答案评分，可显式续跑。错误答案、无效格式、工具调用和截断不会自动重问。每个模型独立限流。超时的请求可能已在服务端产生费用，大规模评测前建议小样本测量耗时，按需增大 `timeout_seconds`。
- `strict` 的 `--resume` 按阶段跳过已完成的回答，仅补跑缺失、API 错误和超时。可更新密钥、超时和限流设置，题库、版本及推理参数须保持一致。中断时若服务已收到请求但结果尚未落盘，续跑可能产生一次额外请求。
- `strict` 默认仅在同级实验之间复用成功的 Describe 结果，便于多个解码模型共用相同的文本。缓存位于实验父目录的 `.mrbench-cache/`。独立重复实验请给新目录并指定 `--no-cache`，不会跨实验复用最终答案。
- 为每个模型设置 `pricing: {input: 1.0, output: 4.0}` 可按每百万 token 的美元单价估算费用，数值仅为示例。`--dry-run` 可同时给出 `--estimate-input-tokens 600 --estimate-output-tokens 2000`，按每次请求的假设用量估计。计划数按剩余阶段统计，不扣除跨实验缓存、跳过解码或额外重试。实跑使用服务返回的 token 数；缺失用量或单价的请求单独计数，未计价不表示免费。

## 生成

```bash
# 生成 100 个基础物体，使用默认单选和双视图重建
uv run mrbench generate -n 100 --seed 42 -o datasets/baseline

# 用同一批物体对照单、双、三视图
uv run mrbench generate --task reconstruct --views single,dual,triple \
  --difficulty mixed -n 100 -o datasets/views

# 选择题支持 choice、binary 和 multiple
uv run mrbench generate --task match --type multiple --angles 45,90,135,180 \
  --difficulty hard -n 40 -o datasets/multiple

# 从标准配置复现题库，写到新目录
uv run mrbench generate -c configs/standard.yaml --out datasets/reproduction
```

`--count` 指基础物体数量。每种 Match 类型生成一题，每个选定的重建视图数量生成一题。默认任务为两者，指定 `--task match`、`--task reconstruct` 或 `--task all` 可替换任务选择。命令行参数优先于 YAML，未识别的配置字段会报错。默认输出目录为 `datasets/<name>`。

题库先在同一文件系统的临时目录生成并校验，硬性约束不满足时整体退出。已存在的目录默认拒绝写入。`--overwrite` 可替换当前版本的题库及其默认预览，需重新运行 `preview`。含额外实验文件的目录会受到保护。不要把模型回答或报告放在题库目录中。

### 难度与约束

| 难度   | 方块数 | 直线段数 | 分叉 | 最低可见率 |
| ------ | -----: | -------: | ---- | ---------: |
| easy   |   5–8 |     3–4 | 禁止 |        35% |
| medium |  8–11 |     4–5 | 禁止 |        28% |
| hard   | 12–16 |     6–8 | 允许 |        16% |
| expert | 17–24 |    8–12 | 要求 |         8% |

`mixed` 在四档间均衡分配。难度是待实验校准的生成预设。段数按邻接树中合并共线的二度节点后剩下的边数计算。分叉会把直线拆成多段。YAML 的 `geometry.cubes` 和 `geometry.segments` 使用闭区间，`geometry.branching` 覆盖预设。最多 48 块。过窄的几何区间可能没有足够多的唯一结构，过高的可见率也可能无解。每个物体最多尝试 160 次，失败时不会放宽要求或填入重复物体。

`render.resolution` 为单面板边长（160–1024 像素），`supersampling` 为 1–4 倍超采样，`color` 可选 `mono` 或 `segment`。默认单色，分段颜色可提供额外线索，两种条件应分别报告。`--min-visibility` 或 `render.min_visibility` 可以统一覆盖各档阈值。

### 任务协议

- **Match** 有单选、二分类和多选。单选恰有一个正确项，二分类判断两件物体是否可以旋转重合，多选有 1–3 个正确项。单选答案位置、二分类标签及角度分别均衡打散。多选在 14 个非空、非全集的答案组合中采样。角度表示完整相机坐标系的相对旋转角，非两个观察方向的夹角。所有选项采用相同的连续旋转轴采样与可见性筛选，不在题图显示种子。
- **Reconstruct** 从单张拼图还原 VoxLang。多视图采用正交的相机方向和透视投影。为同一物体同时生成多档视图时，后一档保留前一档的全部视图。分组比较应使用同一次生成的题库。
- **结构** 目标必须面连通、无碰撞、无额外面接触，具有手性且无非平凡保向旋转对称。使用立方体的 24 种保向旋转和平移去重。镜像保留为不同结构。
- **干扰项** 支持 `mirror` 镜像、`endpoint` 改末端、`bend` 移动内部转折后的子树、`length` 在两段间转移一块、`branch` 平移分叉位置、`similar` 从最多 8 个可行编辑中取对齐 IoU 最高者。候选池在 `tasks.match.distractors` 配置。每题的错误选项与目标等方块数，且互不旋转等价。多选允许多个正确视角。
- **可见率** 使用与题图相同的相机和投影，在固定 160×160 的无抗锯齿 ID 缓冲区估计每个方块的可见像素数，除以它按同一投影单独绘制时的像素数。Match 的每个面板都必须达标。重建按每块在所有视图中的最高可见率取最小值。达标并不保证投影可以唯一还原结构。

## 题库校验与查看

```bash
uv run mrbench validate datasets/standard-v2 --strict --rerender
uv run mrbench validate datasets/standard-v2 --json
uv run mrbench inspect datasets/standard-v2 e06e6a
```

`inspect` 可接受题号的唯一前缀，省略题号时打印摘要。题号由提示词和题图像素计算，`shape_id` 由旋转与平移归一后的坐标生成。清单记录生成器版本、内容摘要及文件哈希。固定依赖、操作系统和字体有助于逐像素复现。跨平台字体或数值库差异可能改变图像和题号，正式比较时应分发同一份题库。

`validate` 重新检查文件完整性、引用、题目格式、几何约束、参考程序、可见率、角度、正确项与答案分布，结果写入 `validation.json`。`--rerender` 还会逐像素重渲染比对。硬错误返回 1，普通警告默认不阻断，`--strict` 将警告也视为失败。

四选一另有无题干测试，只读取选项像素。颜色规则将题库分成两半，用另一半的无标签选项统计每个面板最常见的三种候选颜色，再选择稀有颜色占比最高的一项。还测试亮度、暗像素面积、包围盒极值及最常见位置。并列时平分得分。预警线为 `0.25 + 3 × sqrt(0.25 × 0.75 / n)`，少于 40 题会提示样本不足。它们用于发现可疑线索，无法排除所有潜在捷径。

## 对外部预测评分

也可独立使用 `score`，不调用模型。将 `public/<task>.jsonl` 每行的 `prompt` 和 `images` 提供给外部模型，图片路径相对于 `public/`。每题使用独立上下文，尤其要避免同一物体的不同视图互相泄漏。

每个任务单独提供一个 JSONL 预测文件。以下示例的 ID 需替换为对应公开题号。

```jsonl
{"id":"题号1","response":"ANSWER: B"}
{"id":"题号2","response":"ANSWER: A,C"}
{"id":"题号3","response":"ANSWER: YES"}
{"id":"题号4","response":"START\nR 2\nU 2\nB 1"}
{"id":"题号5","status":"timeout"}
```

```bash
uv run mrbench score datasets/standard-v2 --task match \
  --predictions runs/match.jsonl --out runs/match-report.json

uv run mrbench score datasets/standard-v2 --task reconstruct \
  --predictions runs/reconstruct.jsonl --render-diff runs/diffs
```

单任务题库可省略 `--task`。报告默认写入预测文件旁边的 `<stem>.<task>.score.json`。未知或重复的题号会报错。缺失、超时、API 错误、歧义、语法与几何错误分开统计。主分数以整个任务为分母，无效回答记零，另列仅有效回答得分。报告提供按难度、题型、方块数、分段和分叉数量的分组。重建实验可查看 `by_type` 中的逐视图成绩。同一物体的多视图结果存在相关性，逐题 Wilson 区间仅供描述。

- Match 读取最后一个非空行，多选按集合精确比较。报告含准确率、按角度分组、干扰项误选次数。二分类还提供混淆矩阵、精确率、召回率和 F1。
- 重建枚举 24 种保向旋转与所有可能产生重叠的整数平移，求最大三维交并比。报告含精确匹配、镜像错误、普通及镜像 IoU、方块数误差、缺失与多余块数、邻接树拓扑一致率。拓扑相同并不要求转弯方向相同。差异图中绿色表示重叠，红色表示多余，蓝紫色线框表示缺失。

### VoxLang

只接受完整的纯文本程序或单个代码块，每行一条指令，允许 `#` 注释。首行 `START` 放置第一块。`R/L` 为 ±X、`U/D` 为 ±Y、`F/B` 为 ±Z，正 Z 朝向观察者。方向后为新增加的方块数，不含转角。每个程序最多 256 块。锚点名不能重复，GOTO 必须引用已定义锚点，禁止重叠。

```voxlang
START
R 2
MARK joint
U 2
GOTO joint
B 1
```

## 开发与测试

```bash
uv run pytest -q
uv run ruff check src tests
uv run ruff format --check src tests
uv build --wheel
```
