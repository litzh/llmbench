# LLMBench

个人 AI 评测站。作者通过 Git 维护公开题目、实验和作品，访客的回放记录与 HTML 文件保存在当前浏览器的 IndexedDB。第一版可以回放历史实验，未接入模型 API，也没有上传服务。

## 本地启动

在仓库根目录使用 Node.js 24、npm 和 uv。Python 项目锁定在 3.13。

```sh
uv sync --project tools --locked
npm ci --prefix site --ignore-scripts
npm --prefix site run dev
```

打开 [本地首页](http://127.0.0.1:4321/llmbench/)。开发时前端代码会热更新。修改 `content/` 后重启开发服务，重新生成静态数据与路由。

| 路径 | 用途 |
| --- | --- |
| `content/topics/`、`content/models/` | 一个主题或模型一个 YAML 文件，文件名去掉扩展名就是 ID |
| `content/benchmarks/<id>/` | 评测声明、题面、可选说明与封面、题库、公开实验 |
| `mrbench/` | 原有 Python CLI、生成、选择、验证、评分和运行工具，见 [MRBench 文档](mrbench/README.md) |
| `tools/` | 通过 uv 引用本地 mrbench 包，校验内容、导入答卷、编译网站数据 |
| `site/` | Astro 静态路由、React 交互、TypeScript、CSS 和 Dexie 本地存储 |
| `site/public/data/`、`site/dist/` | 可重新生成的目录，分别存放前端数据和最终网站 |

首页、模型页、我的实验和评测详情是四种页面。每个评测会生成自己的详情地址。单提示词和多题评测共用「评测 → 题组 → 题目 → 实验答卷」结构，单提示词默认只有一题 `default`。推理评测按共同题目比较同一题组、协议和时限下的答卷，作品评测按题目并排展示 HTML。

## 新增评测与题目

ID 用小写英文字母、数字和中划线。主题和模型都用 `name` 指定显示名，例如 `content/models/my-model.yaml` 写入 `name: My Model`。演示用的虚构模型和对应实验都要加 `example: true`，模型页和最近更新会排除这些数据。

### 一个提示词，外部执行

新建 `content/benchmarks/solar-system/benchmark.yaml`。

```yaml
id: solar-system
title: 太阳系演示
topic: visual
description: 观察天体轨迹和时间控制。
execution: external
scoring: manual
output: html
```

同目录新建 `prompt.md`，直接写入给模型的提示词。到这里就能生成页面。可选的 `cover.svg` 用于首页，`README.md` 用于评测说明，支持空行分段和单独成段的 `## 二级标题`。完整样例见 [双摆](content/benchmarks/double-pendulum/)。

要公开某次作品，在该评测下新建 `runs/20261217-my-model/`，放入 `artifact.html` 和 `run.yaml`。也可以加 `review.md` 写简评。

```yaml
model: my-model
date: 2026-12-17
```

多题评测用 `cases/*.md` 代替 `prompt.md`，按文件名排序。多题实验每题一份 `artifacts/<题号>.html`。作品需为自包含的单文件 HTML，最大 3 MiB。页面用沙箱 iframe 运行内联脚本，限制外部资源。公开作品会自动预览，提交前应检查源码。访客导入的文件需主动点击才运行，请只打开可信文件。

### 手写推理题

在另一个评测的 `benchmark.yaml` 中设置 `execution: browser`、`scoring: exact`，省略 `output`。`prompt.md` 或 `cases/01.md` 的头部填写题号、标题和字符串答案。

```markdown
---
id: addition
title: 加法
difficulty: easy
answer: "3"
---
1 + 2 等于多少？只输出数字。
```

系统自动生成 `all` 题组。先运行 `uv run --project tools llmbench inspect <评测ID>` 查看题号和两项摘要，再添加 `runs/<实验ID>/run.yaml`。将下面的占位值替换为实际摘要。

```yaml
model: my-model
date: 2026-12-17
protocol: strict
timeout_seconds: 60
dataset_hash: "<题库摘要>"
suite_hash: "<题组摘要>"
```

同目录的 `predictions.jsonl` 每题一行。构建时会去掉作答和答案的首尾空白再精确比较，检查漏题、重复题号和版本不符。

```json
{"id":"addition","status":"ok","response":"3","latency_seconds":1.2}
```

题目和顺序会影响摘要。已有公开答卷后若要改题，建议创建新的评测 ID 保留历史版本。不要把旧实验的摘要改成新题库的摘要。

## MRBench 与 GitHub Actions

[MRBench 声明](content/benchmarks/mrbench/benchmark.yaml) 定义了 Quick PNG、心理旋转专项、精选体验三个题组。网站复用 Python 的 `select_diagnostic` 和 `score_items`。公开数据保存模型回答和耗时，正确率、逐题结果、检查点恢复和限时曲线在构建时重新计算。

### 导入一次本地实验

先注册模型，再指定本地运行目录和一个新的实验 ID。示例中的实验已经收录，实际使用时请换成自己的目录和 ID。

```sh
uv run --project tools llmbench inspect mrbench --suite quick-png
uv run --project tools llmbench import-mrbench mrbench/runs/20261216-164502-027766-diagnostic \
  --model deepseek-v4-flash --id 20261216-deepseek-strict
```

导入器读取 `config.json`、`predictions.jsonl` 和 `summary.json`，检查题库摘要和有序题号，复算并核对原报告后才写入新目录。支持 diagnostic 的 Strict 和 Checkpoint。默认取运行目录前八位作为日期，可传 `--date YYYY-MM-DD`，导入到其他评测用 `--benchmark <id>`。导入时只取指定字段，请在提交前复核模型原文、评语及 HTML 中是否含有隐私信息。

### 冻结旧题与生成新题

- 现有 `diagnostic-v1` 使用 `source: frozen`。题号依赖题面和原始像素，不同系统字体可能改变图像。仓库只保存历史 Quick PNG 的 48 题快照。每次构建核对快照摘要、题号和像素。`llmbench freeze <原始题库目录> <新快照目录>` 可从完整 diagnostic 题库提取该子集。
- 新评测可以复用 MRBench 声明，将 `dataset` 改成下方配置，再写入 `datasets/diagnostic-v2/config.yaml`。可从 [生成参数](mrbench/configs/diagnostic.yaml) 复制一份并更新 `name`。初次生成可先把 `count` 设为 4、`candidates` 设为 1 验证流程。用 `inspect` 获取摘要，在生成环境一致时可用 `dataset.hash` 锁定题库。
- 缓存位于 `.generated/datasets/`。内容键包含生成配置、平台、Python 版本、依赖锁和 MRBench 源码。缓存命中后仍会检查题库完整性。CI 会运行一次小规模的生成与缓存复用测试。完整题库、原始日志、私有模型配置和生成目录都不提交。

```yaml
dataset:
  id: diagnostic-v2
  source: generate
```

## 校验和发布

```sh
uv run --project tools ruff check tools/src tools/tests
uv run --project tools pytest -q tools/tests
npm --prefix site run check
npm --prefix site run build
npm --prefix site run preview
```

浏览器测试使用构建好的 `site/dist/`，在另一个终端进入 `site/` 后运行 `npx playwright install chromium` 和 `npm test`。可用 `CHROMIUM_BIN` 指向本机 Chromium。原有 MRBench 测试在 `mrbench/` 中执行 `uv run pytest -q`。

[Pages 工作流](.github/workflows/pages.yml) 在推送、PR 或手动触发时校验并构建。首次发布时，在仓库 Settings → Pages → Build and deployment 中选择 GitHub Actions。只有默认分支的推送或手动运行会部署 `site/dist/`。默认站点为 `https://litzh.github.io/llmbench/`，可通过 `SITE_URL` 和 `BASE_PATH` 调整。

**公开范围**　`content/` 中的参考答案、模型最终回答、检查点和作品都是公开资料。网站没有密钥配置和社区投稿入口。访客在“我的实验”中可以暂停、继续、导出、改名和删除本地记录。清除站点数据会丢失记录，切换域名或端口也会切换存储空间。
