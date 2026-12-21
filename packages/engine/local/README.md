# LLMBench 本地评测

## 快速开始

首次使用需 Node.js 24、npm 和 Docker。macOS 可以先启动 Colima。以下命令在仓库根目录执行。

```sh
npm ci --ignore-scripts
docker pull node:24-slim
npm run bench:serve
```

再次启动只需最后一行。控制台只监听本机。打开 `runs/bench/console.html` 可直接登录，也可访问 [127.0.0.1:6101](http://127.0.0.1:6101/) 并选择 `runs/bench/admin.key`。为每位参测者新建一个会话，按项目选择题组或单题，填写模型与工具版本。把「复制发题提示词」的内容发给 AI。AI 用 curl 读任务，自己下载所需材料和示例、检查、测试并选定最终版本。

参测工具需要能访问评测方的本机回环地址。另一个容器或远程机器上的 127.0.0.1 指向它自己。为参测工具分配独立空目录，隔离仓库、管理凭据和其他会话，盲测时也应限制外网。不要共享管理页面、快捷登录文件或整个 `runs/`。专属链接包含有效凭据，避免贴入公开日志。会话关闭后链接立即失效，归档和历史仍可由组织者读取。

## 项目与交付

| 项目 | 给 AI 的材料与接口 | 冻结和后续处理 |
| --- | --- | --- |
| SwitchRun 单人求解 | `/maps`、`/rules`、`/api`、`/types`、`/example`。上传 `solver.ts`，可用 `?map=practice-1` 指定一图 | 先跑满 15 张公开图。控制台提供逐图轨迹。正式 27 图由组织者在冻结后另跑 |
| SwitchRun 地图设计 | `/kit` 含模拟器和三个内置求解器，`/guide` 为 SDK 说明。上传单图或批量 JSON，也可用单图 ZIP 加 `?id=my-level` | 核对作者证明、同批与公开图重复布局，校准难度。导出包的 `files/submission/` 可用于验收，保密库查重和入库需组织者决定 |
| Arena 双人对战 | `/sdk`、`/rules`、`/maps`、`/opponents`、`/replays/:id`。上传 `agent.ts` | 三图、三对手、换边，共 18 场。冻结要求完整默认种子赛程 |
| Poker Rogue | `/kit`、`/guide`、`/rules`、`/catalog`。ZIP 根目录有 `agent.json` 和离线可运行的完整项目 | 每个会话开发额度 1,000 局，按批预扣。至少有一局正常结束后可冻结。开发成绩与正式公开种子复测分开 |
| BlackBox | `/questions`、`/query`、`/paper`、`/example`。提交每题的四个预测、规则和 JS 函数 | 领卷后关闭该题查询，整组只判一次。额外 64 个隐藏输入验证程序 |
| MRBench | `/kit` 包含所选图片、题目与空白答卷，也可经 `/questions` 逐张获取图片 | 只接收答案 JSON，整组一次性交卷，使用原判分器。支持精选、心理旋转专项、Quick PNG 或单题 |

BlackBox 和 MRBench 的 Agent 测试允许 AI 操作外部工具，单独记录，不并入原有在线 API 实验。两者的 `/check` 只验格式，`/test` 会锁定答卷。魔金永继续使用网页上的题面、外观图和人工评价。

### 组织者复测

会话目录为 `runs/bench/sessions/<会话编号>/`。冻结后原始文件、结果和提交信息位于 `final/`，历史版本和测试附件位于 `tests/`。导出归档包含提交原文、结果、摘要、附件或回放。归档不含控制台密钥和会话元数据中的凭据。提交文件由参测者编写，对外分享前仍要检查文件内容。

使用 SwitchRun v2-1 快照复测冻结程序时，在仓库根目录把下列 SESSION 换成实际的会话目录名。Colima 需要能挂载创建临时文件的目录。使用新批次目录以保留旧结果。

```sh
SESSION=替换为会话编号
TMPDIR="$PWD/runs" npm run switchrun:match -- --docker \
  --root archive/switchrun/private/v2-1 --maps all \
  --solver "runs/bench/sessions/$SESSION/final/solver.ts" --name challenger \
  --out "runs/switchrun/round-$SESSION"
```

制图验收见[SwitchRun 评测操作](../switchrun/README.md)，自动玩家正式评测见[Poker Rogue 操作指南](../../../tools/poker-rogue/README.md)。这两项都不会因为会话提交而自动修改题库或公开成绩。

## 通用协议

专属任务入口为 `http://127.0.0.1:6101/s/<凭据>/task`。以移除末尾 `/task` 的 URL 为 BASE。也支持直接访问根路径接口并使用 `Authorization: Bearer <凭据>`。以下操作只针对当前会话。

- `GET /task` 返回按项目生成的任务和可执行示例。用 `GET /status` 查询状态、测试范围或剩余额度。
- `POST /check` 和 `POST /test` 直接发送原始文件。前者只做项目对应的接口或格式检查。后者成功排队返回 HTTP 202 和 testId。
- `GET /results/:testId` 查询进度和结果。只有状态为 completed 且 eligible 为 true 的测试可提交。一次只运行一批，同一会话忙碌时拒绝并发写入。失败信息在 error 字段中。服务重启时未完成任务记为中断。
- `GET /results` 列出历史。用 `/results/:testId/source` 获取原文，`/results/:testId/files/<文件名>` 获取结果中列出的附件。
- `POST /submit` 发送 `{"testId":"已完成的测试编号"}`，服务核对 SHA-256 后冻结所选版本。用 `GET /submission` 验证冻结记录。每会话只提交一次，之后只读。
- 控制台可查看历史和导出冻结结果。关闭会话会中断现有批次并撤销参测者权限，不能撤销已完成的提交。

## 隔离与验证

默认模式要求本机已有 `node:24-slim`。服务、可信裁判、数据判分和网页运行在宿主机。SwitchRun 求解、制图校准、Arena 策略、Poker 玩家和 BlackBox 的 QuickJS 评分任务使用独立禁网、非 root、只读 Docker 容器，限制 CPU、内存和进程数。Docker 失败时不会自动改为在本机执行。MRBench 无需执行用户代码。Poker 默认使用 Node.js，其他语言可在启动时设置 `POKER_AGENT_IMAGE` 指向本地镜像，需要包含 Node 24 及相应语言的运行时。策略须离线运行，容器内仅有临时可写空间。

`npm run bench:serve -- --port 6102` 会使用独立的 `runs/bench-6102/`。仅测试可信示例时可显式使用 `--local`，存档目录追加 `-local`，Poker 只接受未经改动的示例 ZIP。旧版 `npm run arena:serve` 仍使用 6100 端口和原有的 Arena 本地目录。

常规验证使用 `npm run check`、`npm test`、`npm run build` 和 `npm run test:browser`。准备镜像并生成题库后可执行以下测试，实际通过 HTTP 验证全部六个项目，结束时清理临时会话。

```sh
LLMBENCH_DOCKER=1 node --test tests/local-service.test.ts
```
