# 开发与验证

在仓库根目录使用 Node.js 24+ 和 npm。执行 `npm ci --ignore-scripts` 安装锁定依赖。仓库内直接使用 TypeScript ESM 源码。离线回归无需配置模型密钥。

## 常用命令

| 命令 | 验证范围 |
| --- | --- |
| `npm run check:architecture` | 对照[迁移清单](../architecture/migration.md)检查依赖 |
| `npm run check` | 架构检查、根目录 TypeScript、数据生成和 Astro 检查 |
| `npm run test:baseline` | [v0.5 回归样本](../architecture/README.md#回归样本)，包含完整的 MRBench 生成 |
| `npm run test:integration` | 题库、实验、ZIP、复判、本地工作台和收录 |
| `npm test` | Node 全套测试，按环境跳过未启用的专项 |
| `npm run build:console` 和 `npm run test:console` | 先构建 Vite 控制台，再串行执行启用 `LLMBENCH_BROWSER=1` 的控制台、矩阵、工坊、HTML 取证和收录测试 |
| `npm run build` 和 `npm run test:browser` | 先构建静态站，再通过 Playwright 验证 `/llmbench/` 下的交互及 Worker、WASM 资源加载 |

首次运行浏览器测试前执行 `npx playwright install chromium`，也可通过 `CHROMIUM_BIN` 指向已有的兼容浏览器。控制台取证和渲染要求支持 Chromium 沙箱。网站测试启动本机 4337 端口，服务类测试会临时监听回环端口。

Docker 专项需要可用的 Docker、`node:24-slim`、uv 和 Python 3.10+，并要求绑定挂载的 Worker 与 QuickJS 依赖对容器内的非 root 用户可读。先运行 `npm run data` 准备 MRBench，再执行以下命令。也可在 GitHub Actions 手动启动工作流时勾选 Docker。完整 1,000 局为独立可选项，见[专项运行指南](../../packages/engine/local/README.md)。

```sh
docker pull node:24-slim
LLMBENCH_DOCKER=1 node --test --test-concurrency=1 --test-name-pattern=Docker tests/local-service.test.ts tests/poker-formal.test.ts
```

## 开发工作区包

1. 新包放入根 `workspaces` 匹配的目录，声明名称、ESM、依赖和 `exports`。添加包后更新锁文件。跨包引用使用包名与公开子路径，类型引用也遵守[依赖方向](../architecture/README.md#依赖方向)。
2. 浏览器可用代码与 Node 专属入口分开。Node 实现使用 `node.ts`、`node/`、`node-*.ts` 或 `*.node.ts`，通过包的 `./node` 子路径导出。不要在通用入口重新导出它。通用模块通过参数获取题目、规则及资源。
3. 在 `tests/` 添加离线行为测试。改动包边界时运行架构检查，移除提示失效的清单行。若同一条引用同时违反多条规则，修复其中一项后只保留其余仍存在的规则。不要批量刷新清单或样本。
4. 迁移 Worker、WASM 和运行时路径时，还要构建并运行对应宿主。检查器使用 TypeScript 语法树解析工作区源码和 Astro 文件的前置脚本，识别导入、重导出、类型引用、静态字符串拼接、部分常量模板和模块相对 URL。依赖运行时输入的路径仍需实际加载来验证。构建产物、依赖目录和测试目录不参与生产包依赖检查。
