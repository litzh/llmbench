# 开发与验证

在仓库根目录使用 Node.js 24+ 和 npm。执行 `npm ci --ignore-scripts` 安装锁定依赖。仓库内直接使用 TypeScript ESM 源码。离线回归无需配置模型密钥。

## 常用命令

| 命令 | 验证范围 |
| --- | --- |
| `npm run check:architecture` | 对照[迁移清单](../architecture/migration.md)检查依赖 |
| `npm run check` | 架构检查、根目录和控制台 TypeScript、数据生成和 Astro 检查 |
| `npm run test:baseline` | [v0.5 回归样本](../architecture/README.md#回归样本)，包含完整的 MRBench 生成 |
| `npm run test:model` | 四种模型协议的消息、工具调用和响应处理 |
| `npm run test:harness` | Agent 对话、上下文、任务、沙箱、自测和轨迹回放 |
| `npm run test:harness:standalone` | 在独立目录比较 Node.js 与 Chromium 的执行结果，验证 Vite 构建后的 Worker 和 WASM |
| `npm run build:harness` 和 `npm run test:harness:demo` | [独立 Agent 工作区](../../packages/harness-ui/README.md)的类型、模块依赖和浏览器交互 |
| `npm run test:questions` | 通用题型注册、旧版黑盒、试卷、工坊与程序验证 |
| `npm run test:experiments` | 实验存储、冻结提交、历史 ZIP、复测、比较与重复导入 |
| `npm run test:local` | 工作区、项目服务、成绩收录、发布与回退 |
| `npm run build:poker` | 提前编译锁定的 Poker 引擎 |
| `npm run test:poker` | 引擎规则、主仓运行器、开发服务与发布回归 |
| `npm run test:poker:install` | 在新目录离线安装本地 tarball，对照模块、JSON Lines 和主仓评测 |
| `npm run test:poker:full` | 用可信示例策略执行正式 1,000 局、导出回放、盲评并在临时目录收录。需要 uv 与 Python |
| `npm run test:integration` | 题库、实验、ZIP、复判、本地工作台和收录 |
| `npm test` | Node 全套测试，按环境跳过未启用的专项 |
| `npm run build:console` 和 `npm run test:console` | 先构建 Vite 控制台，再串行执行启用 `LLMBENCH_BROWSER=1` 的控制台、矩阵、工坊、HTML 取证和收录测试 |
| `npm run build` 和 `npm run test:browser` | 先构建静态站，再通过 Playwright 验证 `/llmbench/` 下的交互及 Worker、WASM 资源加载 |

首次运行浏览器测试前执行 `npx playwright install chromium`，也可通过 `CHROMIUM_BIN` 指向已有的兼容浏览器。控制台取证和渲染要求支持 Chromium 沙箱。网站和独立 Demo 测试分别启动本机 4337 和 4347 端口，服务类测试会临时监听回环端口。

Docker 专项需要可用的 Docker、`node:24-slim`、uv 和 Python 3.10+，并要求绑定挂载的 Worker 与 QuickJS 依赖对容器内的非 root 用户可读。先运行 `npm run data` 准备 MRBench，再执行以下命令。也可在 GitHub Actions 手动启动工作流时勾选 Docker。完整 1,000 局可在手动工作流中单独勾选，见[专项运行指南](../../packages/local/README.md)。

```sh
docker pull node:24-slim
LLMBENCH_DOCKER=1 node --test --test-concurrency=1 --test-name-pattern=Docker tests/local-service.test.ts tests/poker-formal.test.ts
```

## 独立验证 Harness

完成依赖和浏览器安装后，在根目录执行 `npm run test:harness:standalone`。该命令在临时目录中复制 `@llmbench/common`、`@llmbench/model`、`@llmbench/harness` 和已安装的 Zod、fflate、quickjs-wasi。三个工作区链接都指向临时目录内的副本。验证无需生成题库、构建网站或配置模型。

[同一份离线脚本](../../tools/harness-standalone/exercise.ts)在两个环境中使用模拟模型，执行 QuickJS、读写虚拟文件、导出并恢复 ZIP、回放后继续对话，再运行自定义任务和内置自测。Node.js 使用 `@llmbench/harness/node`，浏览器使用 `@llmbench/harness/browser`。Playwright 从 `/llmbench/` 加载 Vite 构建产物，检查 Worker 和 WASM 请求。命令结束后清理临时目录。

接入自己的宿主时，从 `@llmbench/harness` 导入 Agent 和任务接口，按需从 `@llmbench/harness/testing` 加载离线场景。运行示例见 [Harness 指南](../../packages/harness/README.md#独立使用)。

## 独立验证 Poker

在 LLMBench 根目录执行 `npm ci --ignore-scripts` 会下载 [Poker 引擎 0.1.0](https://github.com/litzh/poker/tree/6859a118ce285668c8f86bfe5d966ea6409bcf9a) 的锁定源码，无需单独克隆。首次使用时自动在本地编译。以下命令可提前构建引擎，验证主仓集成和离线安装。

```sh
npm run build:poker
npm run test:poker
npm run test:poker:install
```

[离线安装测试](../../tools/test-poker-install.ts)使用空 npm 缓存和单独的消费者目录，检查声明能否编译、数据和示例是否完整、安装目录是否为实际副本。运行时禁用 TypeScript 源码加载，并限制 Node.js 只读取临时项目。模块和 JSON Lines 逐步重放同一组动作，核对观察、可选动作、事件、得分和结局。

主仓通过[引擎适配器](../../tools/poker-rogue/engine.mjs)按 `--engine`、`ENGINE_ROOT`、锁定依赖的顺序选定引擎。外部路径指向包含 `package.json` 的安装目录或源码目录。版本错误时评测会拒绝启动，不会扣减开发额度。详见[开发服务说明](../../tools/poker-rogue/README.md#引擎和连接)。

修改游戏算法、独立构建和打包请在 [Poker 仓库](https://github.com/litzh/poker)进行。修改源码后请重新构建，以更新已有的 `dist/`。两个仓库位于同一父目录时，可在 LLMBench 根目录运行 `npm run poker:verify -- --engine ../poker` 核对图鉴。

## 开发工作区包

1. 新包放入根 `workspaces` 匹配的目录，声明名称、ESM、依赖和 `exports`。添加包后更新锁文件。跨包引用使用包名与公开子路径，类型引用也遵守[依赖方向](../architecture/README.md#依赖方向)。
2. 浏览器可用代码与 Node 专属入口分开。Node 实现使用 `node.ts`、`node/`、`node-*.ts` 或 `*.node.ts`，通过包的 `./node` 子路径导出。不要在通用入口重新导出它。通用模块通过参数获取题目、规则及资源。
3. 在 `tests/` 添加离线行为测试。改动包边界时运行架构检查，移除提示失效的清单行。若同一条引用同时违反多条规则，修复其中一项后只保留其余仍存在的规则。不要批量刷新清单或样本。
4. 迁移 Worker、WASM 和运行时路径时，还要构建并运行对应宿主。检查器使用 TypeScript 语法树解析工作区源码和 Astro 文件的前置脚本，识别导入、重导出、类型引用、静态字符串拼接、部分常量模板和模块相对 URL。依赖运行时输入的路径仍需实际加载来验证。构建产物、依赖目录和测试目录不参与生产包依赖检查。
