# 开发与验证

在仓库根目录使用 Node.js 24+ 和 npm。执行 `npm ci --ignore-scripts` 安装锁定依赖，再运行 `npm run build:games` 编译 ModelKit、Poker、Switch、BlackBox、Rotation 和 Strudel Ear。仓库内直接使用 TypeScript ESM 源码。离线回归无需配置模型密钥。

项目级 [npm 配置](../../.npmrc)允许 npm 12 获取根项目直接声明的 ModelKit、Poker、Switch、BlackBox、Rotation 和 Strudel Ear 源码归档。各地址均使用完整的 Git 提交号，锁文件记录归档校验值。

## 常用命令

| 命令 | 验证范围 |
| --- | --- |
| `npm run check:architecture` | 对照[迁移清单](../architecture/migration.md)检查依赖 |
| `npm run check` | 架构检查、根目录和控制台 TypeScript、数据生成和 Astro 检查 |
| `npm run test:baseline` | [v0.5 回归样本](../architecture/README.md#回归样本)，包含完整的 MRBench 生成 |
| `npm run build:modelkit` | 编译锁定的 ModelKit 源码 |
| `npm run test:modelkit` | 独立 SDK、调试记录、连接、探针与本地转发 |
| `npm run test:modelkit:install` | 空缓存离线安装，验证声明、无 React 运行时和 CLI |
| `npm run test:model` | 四种模型协议的消息、工具调用和响应处理 |
| `npm run build:web-harness` | 准备锁定的 ModelKit 与 Web Harness |
| `npm run test:web-harness` | 独立包的执行器、调试、环境分支、场景和批量 CLI |
| `npm run test:web-harness:install` | 空缓存安装，验证 SDK 类型、无 React 执行和命令行 |
| `npm run test:harness` | Agent 对话、上下文、任务、沙箱、自测和轨迹回放 |
| `npm run test:harness:standalone` | 在独立目录比较 Node.js 与 Chromium 的执行结果，验证 Vite 构建后的 Worker 和 WASM |
| `npm run build:harness` 和 `npm run test:harness:demo` | [独立 Agent 工作区](../../packages/harness-ui/README.md)的类型、模块依赖和浏览器交互 |
| `npm run test:questions` | 通用题型注册、旧版黑盒、试卷、工坊与程序验证 |
| `npm run test:experiments` | 实验存储、冻结提交、历史 ZIP、复测、比较与重复导入 |
| `npm run test:local` | 工作区、项目服务、成绩收录、发布与回退 |
| `npm run build:games` | 编译 ModelKit 和五个游戏包，供直接执行源码脚本和测试 |
| `npm run build:strudel-ear` | 编译 Strudel Ear、离线渲染脚本和 Worker |
| `npm run test:strudel-ear` | 游戏包、正式曲库、评分协议、会话与回放归档 |
| `npm run test:strudel-ear:install` | 新目录离线安装并验证类型、Worker 与 CLI |
| `npm run build:rotation` | 编译 Rotation 核心、工坊和命令行 |
| `npm run test:rotation` | 几何投影、VoxLang、题库配对、历史摘要、工坊出题和本地发卷 |
| `npm run test:rotation:install` | 空缓存离线安装、几何 API、批量 CLI 和回放 |
| `npm run build:blackbox` | 编译锁定的 BlackBox 游戏包 |
| `npm run test:blackbox` | 游戏包测试、正式题库、模型工具调用、旧版记录、工坊与复判 |
| `npm run test:blackbox:install` | 空缓存离线安装、类型声明、批量运行、QuickJS 与回放 |
| `npm run build:switch` | 编译锁定的 Switch 源码和资源 |
| `npm run test:switch` | 单人评测、制图、Arena、任务包、历史回放与归档 |
| `npm run build:poker` | 编译锁定的 Poker 游戏包 |
| `npm run test:poker` | 游戏规则、独立 Runner、回放、开发服务与发布回归 |
| `npm run test:poker:install` | 在新目录离线安装本地 tarball，对照模块、JSON Lines 和主仓评测 |
| `npm run test:poker:full` | 用可信示例策略执行正式 1,000 局、导出回放、盲评并在临时目录收录 |
| `npm run test:integration` | 题库、实验、ZIP、复判、本地工作台和收录 |
| `npm test` | Node 全套测试，按环境跳过未启用的专项 |
| `npm run build:console` 和 `npm run test:console` | 先构建 Vite 控制台，再串行执行启用 `LLMBENCH_BROWSER=1` 的控制台、矩阵、工坊、HTML 取证和收录测试 |
| `npm run build` 和 `npm run test:browser` | 先构建静态站，再通过 Playwright 验证 `/llmbench/` 下的交互及 Worker、WASM 资源加载 |

首次运行浏览器测试前执行 `npx playwright install chromium`，也可通过 `CHROMIUM_BIN` 指向已有的兼容浏览器。控制台取证和渲染要求支持 Chromium 沙箱。网站和独立 Demo 测试分别启动本机 4337 和 4347 端口，服务类测试会临时监听回环端口。

Docker 专项需要可用的 Docker 和 `node:24-slim`，并要求绑定挂载的 Worker 与 QuickJS 依赖对容器内的非 root 用户可读。先运行 `npm run data` 准备 MRBench，再执行以下命令。也可在 GitHub Actions 手动启动工作流时勾选 Docker。完整 1,000 局可在手动工作流中单独勾选，见[专项运行指南](../../packages/local/README.md)。

```sh
docker pull node:24-slim
LLMBENCH_DOCKER=1 node --test --test-concurrency=1 --test-name-pattern=Docker tests/local-service.test.ts tests/poker-formal.test.ts tests/local-blackbox.test.ts
```

## 验证 ModelKit

主仓通过完整 Git 提交锁定 [ModelKit 0.1.1](https://github.com/litzh/modelkit/tree/357555824c2134f6a748f1084bef62c37f6f104f)。清空依赖后可从 `npm ci --ignore-scripts` 开始，再运行以下命令。

```sh
npm run test:modelkit
npm run test:modelkit:install
npm run test:model
npm run test:harness:standalone
```

SDK 与调试工具的源码、示例和浏览器测试由独立仓库维护。可在 ModelKit 仓库运行 `npm run test:web`，使用本机模拟上游验证浏览器直连和受限服务。主仓的 [Model 兼容层](../../packages/model/README.md)读取 v0.5 预设并保留评测参数，更新依赖时应核对旧配置序列化结果、模型指纹和工具回传。

## 独立验证 Harness

[Web Harness 0.1.1](https://github.com/litzh/web-harness/tree/15dc0115c70e25b1556f72e698d1bc36caa1dc57) 与 ModelKit 分别锁定完整 Git 提交。Web Harness 通过 peer dependency 共享主仓的同一份 ModelKit。更新时同步修改根依赖和锁文件，再执行 `npm run test:web-harness` 和 `npm run test:web-harness:install`。工作台浏览器测试在独立仓库运行 `npm run test:web`，主仓的 `apps/harness-demo` 仅验证嵌入式组件。

完成依赖和浏览器安装后，在根目录执行 `npm run test:harness:standalone`。该命令在临时目录中仅复制已编译的 Web Harness、ModelKit 和 Zod、fflate、quickjs-wasi 运行时，不链接工作区源码。验证无需生成题库、构建网站或配置模型。

[同一份离线脚本](../../tools/harness-standalone/exercise.ts)在两个环境中使用模拟模型，执行 QuickJS、读写虚拟文件、导出并恢复 ZIP、回放后继续对话，再运行自定义任务和内置自测。Node.js 使用 `web-harness/node`，浏览器使用 `web-harness/browser`。Playwright 从 `/llmbench/` 加载 Vite 构建产物，检查 Worker 和 WASM 请求。命令结束后清理临时目录。

接入自己的宿主时，从 `web-harness` 导入 Agent 和任务接口，按需从 `web-harness/testing` 加载离线场景。运行示例见 [Harness 指南](../../packages/harness/README.md#独立使用)。

## 验证 Strudel Ear

主仓锁定 [Strudel Ear 0.1.0](https://github.com/litzh/strudel-ear/tree/25bed8b7806e4620ffdbdee53f80fdcaa1a9cec6)。Node.js 24、Chrome 或 Playwright Chromium 可用时，在仓库根目录运行以下检查。浏览器路径可以用 `CHROMIUM_BIN` 指定。

```sh
STRUDEL_EAR_TEST_BROWSER=1 npm run test:strudel-ear
STRUDEL_EAR_TEST_BROWSER=1 npm run test:strudel-ear:install
npm run build
npm test -w apps/site -- strudel-ear
```

更新依赖时核对六首参考音频和题库摘要。仅在主动调整题库时使用 `npm run strudel:render-refs`，该命令会覆盖全部参考 WAV。独立音乐工作台、[工坊](https://github.com/litzh/strudel-ear/blob/25bed8b7806e4620ffdbdee53f80fdcaa1a9cec6/docs/author.md)和 [AI 策略](https://github.com/litzh/strudel-ear/blob/25bed8b7806e4620ffdbdee53f80fdcaa1a9cec6/docs/runner.md)在游戏仓库开发。正式曲目在主仓登记，只有示范曲向玩家发放参考代码。

## 验证 Rotation

LLMBench 使用[锁定的 Rotation 0.1.0](https://github.com/litzh/rotation/tree/09a2486f98ae3e21b8ee354a3461e5f8df44e7b9)。在主仓根目录验证两个独立的 MRBench 评测。第一次构建会完整生成旧题图和新题组。

```sh
npm run test:rotation
npm run test:rotation:install
npm run build
npm test -w apps/site -- site.spec.ts -g 投影对照
```

旧版 [diagnostic-v1](../../content/benchmarks/mrbench/benchmark.yaml) 的 48 张原图和重建答案由基线测试验证。新版 [projection-v1](../../content/benchmarks/mrbench-projection/benchmark.yaml) 包含 48 组配对的 PNG、DSL 和两者结合的题面。升级前核对像素、坐标、配对、提交格式和题库摘要。若正式题库内容改变，发布新版本并保留已有声明。

独立开发时在 Rotation 仓库运行 `npm ci`、`npm run dev`。参见[工坊指南](https://github.com/litzh/rotation/blob/09a2486f98ae3e21b8ee354a3461e5f8df44e7b9/kit/WORKSHOP.md)、[DSL 参考](https://github.com/litzh/rotation/blob/09a2486f98ae3e21b8ee354a3461e5f8df44e7b9/kit/PROJECTION.md)与[Runner 说明](https://github.com/litzh/rotation/blob/09a2486f98ae3e21b8ee354a3461e5f8df44e7b9/kit/RUNNER.md)。

## 验证 BlackBox

在主仓运行以下命令即可验证锁定的 [BlackBox 0.1.0](https://github.com/litzh/blackbox/tree/1434b959ee21eca0b7c463eb1b5ea7ef40a20276) 和[评测接入](../../domains/blackbox/README.md)。

```sh
npm run blackbox:check
npm run test:blackbox
npm run test:blackbox:install
```

在独立仓库运行 `npm ci` 和 `npm run dev` 可试玩、出题或导入回放。`npm run batch -- --workers 2` 可离线运行示例题。升级游戏包时固定完整提交并更新锁文件，核对正式题的摘要、题面和评分文件，再测试浏览器回放、控制台收录和 Docker 工坊。

## 验证 Switch

根项目锁定 [Switch 0.1.0](https://github.com/litzh/switch/tree/a19bb6e0627d3f7b299f7c3c42fac0d1bd2add20) 的 GitHub 源码归档。工作区通过公开包入口使用同一份 `switch@0.1.0`。正常安装会编译依赖，禁用安装脚本时可在根目录显式构建。`npm run check` 和 `npm run test:switch` 也会检查构建产物。

```sh
npm ci --ignore-scripts
npm run build:switch
npm run test:switch
npm run build
npm test -w apps/site -- switchrun
```

[独立游戏](https://github.com/litzh/switch#直接玩)包含网页和命令行工具。更新依赖时固定完整提交号，重新生成锁文件，再验证旧版地图证明、回放、任务包和题库摘要。平台接入见[评测说明](../../domains/switchrun/README.md)。原有 `switchrun` 命令只用于平台操作。

## 独立验证 Poker

在 LLMBench 根目录执行 `npm ci --ignore-scripts` 会下载 [Poker 游戏包 0.1.0](https://github.com/litzh/poker/tree/6b7678c734b2508de19bc43e28fe3f11c87fb581) 的锁定源码，无需单独克隆。首次使用时自动在本地编译。以下命令可提前构建引擎，验证主仓集成和离线安装。

```sh
npm run build:poker
npm run test:poker
npm run test:poker:install
```

[离线安装测试](../../tools/test-poker-install.ts)使用空 npm 缓存和单独的消费者目录，检查声明能否编译、数据和示例是否完整、安装目录是否为实际副本。运行时禁用 TypeScript 源码加载，并限制 Node.js 只读取临时项目。模块和 JSON Lines 逐步重放同一组动作，核对观察、可选动作、事件、得分和结局。

主仓通过[引擎适配器](../../tools/poker-rogue/engine.mjs)按 `--engine`、`ENGINE_ROOT`、锁定依赖的顺序选定引擎。外部路径指向包含 `package.json` 的安装目录或源码目录。版本错误时评测会拒绝启动，不会扣减开发额度。详见[开发服务说明](../../tools/poker-rogue/README.md#引擎和连接)。

网页、游戏算法、内置策略、Runner、图鉴和回放请在 [Poker 仓库](https://github.com/litzh/poker)进行。修改源码后请重新构建，以更新已有的 `dist/`。两个仓库位于同一父目录时，可在 LLMBench 根目录运行 `npm run poker:verify -- --engine ../poker` 核对图鉴。该参数只替换受测引擎，宿主所用的 Runner、图鉴和回放仍取自锁定包。正式回放使用 Node.js 实现，历史基线复测保留 Python 示例。

## 开发工作区包

1. 新包放入根 `workspaces` 匹配的目录，声明名称、ESM、依赖和 `exports`。添加包后更新锁文件。跨包引用使用包名与公开子路径，类型引用也遵守[依赖方向](../architecture/README.md#依赖方向)。
2. 浏览器可用代码与 Node 专属入口分开。Node 实现使用 `node.ts`、`node/`、`node-*.ts` 或 `*.node.ts`，通过包的 `./node` 子路径导出。不要在通用入口重新导出它。通用模块通过参数获取题目、规则及资源。
3. 在 `tests/` 添加离线行为测试。改动包边界时运行架构检查，移除提示失效的清单行。若同一条引用同时违反多条规则，修复其中一项后只保留其余仍存在的规则。不要批量刷新清单或样本。
4. 迁移 Worker、WASM 和运行时路径时，还要构建并运行对应宿主。检查器使用 TypeScript 语法树解析工作区源码和 Astro 文件的前置脚本，识别导入、重导出、类型引用、静态字符串拼接、部分常量模板和模块相对 URL。依赖运行时输入的路径仍需实际加载来验证。构建产物、依赖目录和测试目录不参与生产包依赖检查。
