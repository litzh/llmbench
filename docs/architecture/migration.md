# v0.5 依赖迁移清单

基于 `8788a66` 登记。最后一列记录迁移去向，前四列由 `npm run check:architecture` 逐次匹配。迁移后删除对应行。新增引用、类型改为运行时引用、遗留无效行都会使检查失败。

规则中 `deep` 表示跳过包的公共入口，`undeclared` 表示缺少工作区依赖声明，`reverse` 表示依赖方向错误，`content` 表示通用模块读取具体内容，`exports` 表示过渡包缺少公共入口，`cycle` 按循环中的有向边登记。类型引用也参与循环检查。

| 调用方 | 引用形式 | 目标 | 违规 | 迁移去向 |
| --- | --- | --- | --- | --- |
| `@llmbench/cli` | workspace | `@llmbench/engine` | cycle | v0.5.4 解开 CLI 和应用循环 |
| `@llmbench/cli` | workspace | `@llmbench/generator` | cycle | v0.5.4 解开 CLI 和应用循环 |
| `@llmbench/engine` | workspace | `@llmbench/cli` | cycle | v0.5.4 解开 CLI 和应用循环 |
| `@llmbench/engine` | workspace | `llmbench-site` | cycle | v0.5.4 解开 CLI 和应用循环 |
| `@llmbench/generator` | workspace | `@llmbench/engine` | cycle | v0.5.4 解开 CLI 和应用循环 |
| `llmbench-site` | workspace | `@llmbench/engine` | cycle | v0.5.4 解开 CLI 和应用循环 |
| `llmbench-site` | workspace | `@llmbench/cli` | cycle | v0.5.4 解开 CLI 和应用循环 |
| `packages/cli/blackbox.ts` | import | `packages/engine/blackbox/puzzles.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `packages/cli/blackbox.ts` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `packages/cli/build.ts` | import | `packages/engine/strudel/results.ts` | deep | Engine 专项公共入口 |
| `packages/cli/build.ts` | import | `packages/engine/local/rubrics.ts` | deep | v0.5.4 共享专项服务 |
| `packages/cli/build.ts` | import | `packages/engine/poker.ts` | deep | Engine 专项公共入口 |
| `packages/cli/build.ts` | import | `packages/generator/index.ts` | deep | Generator 公共入口 |
| `packages/cli/build.ts` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `packages/cli/build.ts` | import | `packages/engine/score.ts` | deep | Engine 专项公共入口 |
| `packages/cli/credentials.ts` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `packages/cli/main.ts` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `packages/cli/main.ts` | import | `packages/engine/runner.ts` | deep | Engine 专项公共入口 |
| `packages/cli/main.ts` | import | `packages/engine/score.ts` | deep | Engine 专项公共入口 |
| `packages/cli/poker.ts` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `packages/cli/poker.ts` | import | `packages/engine/poker.ts` | deep | Engine 专项公共入口 |
| `packages/cli/publish.ts` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `packages/cli/publish.ts` | export | `packages/engine/local/poker-formal.ts` | deep | v0.5.4 共享专项服务 |
| `packages/cli/publish.ts` | import | `packages/engine/switchrun/tournament.ts` | deep | Engine 专项公共入口 |
| `packages/cli/question-results.ts` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `packages/cli/question-results.ts` | import | `packages/engine/harness/config.ts` | deep | v0.5.2 Harness |
| `packages/cli/question-results.ts` | import | `packages/engine/questions/types.ts` | deep | v0.5.3 Questions |
| `packages/cli/question-results.ts` | import | `packages/engine/experiments/attempt.ts` | deep | v0.5.3 Experiments |
| `packages/cli/question-results.ts` | type | `packages/engine/experiments/types.ts` | deep | v0.5.3 Experiments |
| `packages/cli/questions.ts` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `packages/cli/questions.ts` | import | `packages/engine/harness/config.ts` | deep | v0.5.2 Harness |
| `packages/cli/questions.ts` | import | `packages/engine/harness/node-sandbox.ts` | deep | v0.5.2 Harness/node |
| `packages/cli/questions.ts` | import | `packages/engine/harness/runner.ts` | deep | v0.5.2 Harness |
| `packages/cli/questions.ts` | import | `packages/engine/questions/index.ts` | deep | v0.5.3 Questions |
| `packages/cli/questions.ts` | import | `packages/engine/questions/static.ts` | deep | v0.5.3 Questions |
| `packages/cli/questions.ts` | import | `packages/engine/questions/blackbox.ts` | deep | v0.5.3 Questions |
| `packages/cli/regrade.ts` | import | `packages/engine/experiments/archive.ts` | deep | v0.5.3 Experiments |
| `packages/cli/regrade.ts` | import | `packages/engine/harness/node-sandbox.ts` | deep | v0.5.2 Harness/node |
| `packages/cli/regrade.ts` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `packages/cli/run.ts` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `packages/cli/run.ts` | import | `packages/engine/poker.ts` | deep | Engine 专项公共入口 |
| `packages/cli/strudel-ear.ts` | import | `packages/engine/strudel/dsl.ts` | deep | Engine 专项公共入口 |
| `packages/cli/strudel-ear.ts` | import | `packages/engine/strudel/pattern.ts` | deep | Engine 专项公共入口 |
| `packages/cli/strudel-ear.ts` | import | `packages/engine/strudel/tracks.ts` | deep | Engine 专项公共入口 |
| `packages/cli/strudel-ear.ts` | import | `packages/engine/strudel/score.ts` | deep | Engine 专项公共入口 |
| `packages/cli/strudel-ear.ts` | import | `packages/engine/strudel/results.ts` | deep | Engine 专项公共入口 |
| `packages/cli/strudel-ear.ts` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `packages/cli/strudel-ear.ts` | dynamic | `packages/engine/local/strudel-renderer.ts` | deep | v0.5.4 共享专项服务 |
| `packages/cli/switchrun-archive.ts` | import | `packages/engine/switchrun/kit/client.ts` | deep | Engine 专项公共入口 |
| `packages/cli/switchrun-archive.ts` | import | `packages/engine/switchrun/paths.ts` | deep | Engine 专项公共入口 |
| `packages/cli/switchrun-archive.ts` | import | `packages/engine/switchrun/tournament.ts` | deep | Engine 专项公共入口 |
| `packages/cli/switchrun.ts` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `packages/cli/switchrun.ts` | import | `packages/engine/switchrun/game.ts` | deep | Engine 专项公共入口 |
| `packages/cli/switchrun.ts` | import | `packages/engine/switchrun/kit.ts` | deep | Engine 专项公共入口 |
| `packages/cli/switchrun.ts` | import | `packages/engine/switchrun/designer-kit.ts` | deep | Engine 专项公共入口 |
| `packages/cli/switchrun.ts` | import | `packages/engine/switchrun/development.ts` | deep | Engine 专项公共入口 |
| `packages/cli/switchrun.ts` | import | `packages/engine/switchrun/arena.ts` | deep | Engine 专项公共入口 |
| `packages/cli/switchrun.ts` | import | `packages/engine/switchrun/league.ts` | deep | Engine 专项公共入口 |
| `packages/cli/switchrun.ts` | import | `packages/engine/switchrun/publish.ts` | deep | Engine 专项公共入口 |
| `packages/cli/switchrun.ts` | type | `packages/engine/switchrun/judge.ts` | deep | Engine 专项公共入口 |
| `packages/engine/chat.ts` | type | `packages/engine/harness/types.ts` | reverse | v0.5.2 Model 消息类型 |
| `packages/engine/local/admission.ts` | import | `packages/cli/build.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `packages/engine/local/admission.ts` | import | `packages/cli/questions.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `packages/engine/local/admission.ts` | import | `packages/cli/question-results.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `packages/engine/local/blackbox-forge.ts` | import | `packages/cli/blackbox.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `packages/engine/local/blackbox-forge.ts` | import | `packages/cli/build.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `packages/engine/local/blackbox.ts` | import | `packages/cli/blackbox.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `packages/engine/local/connections.ts` | import | `packages/cli/publish.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `packages/engine/local/evaluation.ts` | import | `packages/cli/publish.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `packages/engine/local/evidence.ts` | import | `packages/cli/publish.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `packages/engine/local/html.ts` | url | `site/package.json` | deep, undeclared, reverse | v0.5.4 控制台注入资源 |
| `packages/engine/local/main.ts` | import | `packages/cli/build.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `packages/engine/local/poker.ts` | import | `packages/cli/poker.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `packages/engine/local/server.ts` | import | `packages/cli/publish.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `packages/engine/local/server.ts` | url | `site/bench-console/dist` | deep, undeclared, reverse | v0.5.4 控制台注入资源 |
| `packages/engine/local/session-publish.ts` | import | `packages/cli/publish.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `packages/engine/local/session-publish.ts` | type | `packages/cli/run.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `packages/engine/local/store.ts` | import | `packages/cli/build.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `packages/engine/local/store.ts` | import | `packages/cli/run.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `packages/engine/local/workshop.ts` | import | `packages/cli/build.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `packages/engine/local/workshop.ts` | import | `packages/cli/questions.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `packages/engine/local/workspace.ts` | import | `packages/cli/questions.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `packages/engine/package.json` | manifest | `@llmbench/engine` | exports | Engine 专项公共入口 |
| `packages/engine/questions/blackbox-program.ts` | type | `packages/engine/blackbox/puzzles.ts` | reverse | v0.5.3 BlackBox 领域接口 |
| `packages/engine/questions/blackbox.ts` | import | `content/benchmarks/blackbox/puzzles/001-holes.ts` | content | v0.5.3 宿主注入规则 |
| `packages/engine/questions/blackbox.ts` | import | `content/benchmarks/blackbox/puzzles/002-histogram.ts` | content | v0.5.3 宿主注入规则 |
| `packages/engine/questions/blackbox.ts` | import | `packages/engine/blackbox/protocol.ts` | reverse | v0.5.3 BlackBox 领域接口 |
| `packages/engine/questions/blackbox.ts` | import | `packages/engine/blackbox/puzzles.ts` | reverse | v0.5.3 BlackBox 领域接口 |
| `packages/engine/questions/custom-rule.ts` | type | `packages/engine/blackbox/puzzles.ts` | reverse | v0.5.3 BlackBox 领域接口 |
| `packages/engine/switchrun/cli.ts` | import | `packages/cli/switchrun.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `packages/engine/switchrun/cli.ts` | import | `packages/cli/switchrun-archive.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `packages/generator/index.ts` | import | `packages/engine/geometry.ts` | deep | Engine 专项公共入口 |
| `packages/generator/index.ts` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `packages/generator/package.json` | manifest | `@llmbench/generator` | exports | Generator 公共入口 |
| `packages/generator/render.ts` | type | `packages/engine/geometry.ts` | deep | Engine 专项公共入口 |
| `site/bench-console/AdmissionPanel.tsx` | type | `packages/engine/local/admission.ts` | deep | v0.5.4 Local |
| `site/bench-console/BlackBoxForgePanel.tsx` | type | `packages/engine/local/store.ts` | deep | v0.5.4 Local |
| `site/bench-console/BlackBoxForgePanel.tsx` | import | `packages/engine/blackbox/selftest.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `site/bench-console/BlackBoxForgePanel.tsx` | type | `packages/engine/local/blackbox-forge.ts` | deep | v0.5.4 Local |
| `site/bench-console/ConnectionPanel.tsx` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `site/bench-console/ConnectionPanel.tsx` | type | `packages/engine/local/connections.ts` | deep | v0.5.4 Local |
| `site/bench-console/main.tsx` | type | `packages/engine/local/store.ts` | deep | v0.5.4 Local |
| `site/bench-console/main.tsx` | import | `packages/engine/strudel/results.ts` | deep | Engine 专项公共入口 |
| `site/bench-console/main.tsx` | import | `packages/engine/blackbox/selftest.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `site/bench-console/main.tsx` | import | `packages/engine/switchrun/duel/maps.ts` | deep | Engine 专项公共入口 |
| `site/bench-console/MatrixPanel.tsx` | import | `packages/engine/harness/types.ts` | deep | v0.5.2 Harness |
| `site/bench-console/MatrixPanel.tsx` | import | `packages/engine/harness/config.ts` | deep | v0.5.2 Harness |
| `site/bench-console/MatrixPanel.tsx` | type | `packages/engine/questions/types.ts` | deep | v0.5.3 Questions |
| `site/bench-console/MatrixPanel.tsx` | type | `packages/engine/local/connections.ts` | deep | v0.5.4 Local |
| `site/bench-console/MatrixPanel.tsx` | type | `packages/engine/local/matrix-plan.ts` | deep | v0.5.4 Local |
| `site/bench-console/Workbench.tsx` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `site/bench-console/Workbench.tsx` | type | `packages/engine/experiments/types.ts` | deep | v0.5.3 Experiments |
| `site/bench-console/Workbench.tsx` | import | `packages/engine/experiments/results.ts` | deep | v0.5.3 Experiments |
| `site/bench-console/Workbench.tsx` | import | `packages/engine/questions/index.ts` | deep | v0.5.3 Questions |
| `site/bench-console/Workbench.tsx` | type | `packages/engine/harness/types.ts` | deep | v0.5.2 Harness |
| `site/bench-console/Workbench.tsx` | type | `packages/engine/local/workbench.ts` | deep | v0.5.4 Local |
| `site/bench-console/WorkshopPanel.tsx` | type | `packages/engine/local/workshop.ts` | deep | v0.5.4 Local |
| `site/bench-console/WorkshopPanel.tsx` | import | `packages/engine/questions/types.ts` | deep | v0.5.3 Questions |
| `site/bench-console/WorkshopPanel.tsx` | type | `packages/engine/harness/types.ts` | deep | v0.5.2 Harness |
| `site/bench-console/workspaceApi.ts` | type | `packages/engine/local/workbench.ts` | deep | v0.5.4 Local |
| `site/bench-console/workspaceApi.ts` | type | `packages/engine/harness/types.ts` | deep | v0.5.2 Harness |
| `site/src/components/arena/Arena.tsx` | import | `packages/engine/switchrun/game.ts` | deep | Engine 专项公共入口 |
| `site/src/components/arena/Arena.tsx` | import | `packages/engine/switchrun/duel/maps.ts` | deep | Engine 专项公共入口 |
| `site/src/components/arena/Arena.tsx` | import | `packages/engine/switchrun/duel/battle.ts` | deep | Engine 专项公共入口 |
| `site/src/components/arena/model.ts` | import | `packages/engine/switchrun/duel/battle.ts` | deep | Engine 专项公共入口 |
| `site/src/components/arena/model.ts` | import | `packages/engine/switchrun/duel/maps.ts` | deep | Engine 专项公共入口 |
| `site/src/components/arena/model.ts` | import | `packages/engine/switchrun/game.ts` | deep | Engine 专项公共入口 |
| `site/src/components/arena/Stage.tsx` | import | `packages/engine/switchrun/game.ts` | deep | Engine 专项公共入口 |
| `site/src/components/arena/Stage.tsx` | import | `packages/engine/switchrun/duel/battle.ts` | deep | Engine 专项公共入口 |
| `site/src/components/blackbox/BlackBox.tsx` | import | `packages/engine/blackbox/puzzles.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `site/src/components/blackbox/BlackBox.tsx` | import | `packages/engine/blackbox/record.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `site/src/components/blackbox/BlackBox.tsx` | import | `packages/engine/blackbox/version.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `site/src/components/blackbox/BlackBox.tsx` | import | `packages/engine/blackbox/protocol.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `site/src/components/blackbox/Board.tsx` | type | `packages/engine/blackbox/puzzles.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `site/src/components/blackbox/judge.ts` | type | `packages/engine/blackbox/puzzles.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `site/src/components/blackbox/judge.ts` | import | `packages/engine/blackbox/protocol.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `site/src/components/blackbox/judge.worker.ts` | type | `packages/engine/blackbox/puzzles.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `site/src/components/blackbox/Practice.tsx` | import | `packages/engine/blackbox/protocol.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `site/src/components/blackbox/Practice.tsx` | import | `packages/engine/blackbox/record.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `site/src/components/blackbox/Practice.tsx` | type | `packages/engine/blackbox/puzzles.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `site/src/components/blackbox/record.ts` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `site/src/components/blackbox/record.ts` | import | `packages/engine/blackbox/protocol.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `site/src/components/blackbox/record.ts` | import | `packages/engine/blackbox/version.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `site/src/components/blackbox/record.ts` | import | `packages/engine/blackbox/record.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `site/src/components/blackbox/registry.ts` | import | `packages/engine/blackbox/puzzles.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `site/src/components/Experiments.tsx` | import | `packages/engine/poker.ts` | deep | Engine 专项公共入口 |
| `site/src/components/Experiments.tsx` | import | `packages/engine/blackbox/version.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `site/src/components/harness/BackupPanel.tsx` | import | `packages/engine/harness/index.ts` | deep | v0.5.2 Harness |
| `site/src/components/harness/browserSandbox.ts` | import | `packages/engine/harness/sandbox.ts` | deep | v0.5.2 Harness |
| `site/src/components/harness/browserSandbox.ts` | type | `packages/engine/harness/types.ts` | deep | v0.5.2 Harness |
| `site/src/components/harness/ChatSettings.tsx` | import | `packages/engine/harness/index.ts` | deep | v0.5.2 Harness |
| `site/src/components/harness/ChatSettings.tsx` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `site/src/components/harness/ChatThread.tsx` | type | `packages/engine/harness/index.ts` | deep | v0.5.2 Harness |
| `site/src/components/harness/ExperimentControls.tsx` | type | `packages/engine/harness/types.ts` | deep | v0.5.2 Harness |
| `site/src/components/harness/ExperimentDesk.tsx` | import | `packages/engine/harness/config.ts` | deep | v0.5.2 Harness |
| `site/src/components/harness/ExperimentResults.tsx` | import | `packages/engine/experiments/results.ts` | deep | v0.5.3 Experiments |
| `site/src/components/harness/ExperimentResults.tsx` | import | `packages/engine/harness/config.ts` | deep | v0.5.2 Harness |
| `site/src/components/harness/HarnessConfigPanel.tsx` | import | `packages/engine/harness/index.ts` | deep | v0.5.2 Harness |
| `site/src/components/harness/HarnessConnection.tsx` | import | `packages/engine/chat.ts` | deep | v0.5.2 Model |
| `site/src/components/harness/HarnessConnection.tsx` | type | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `site/src/components/harness/HarnessPresets.tsx` | import | `packages/engine/harness/index.ts` | deep | v0.5.2 Harness |
| `site/src/components/harness/HarnessPresets.tsx` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `site/src/components/harness/ManualDriver.tsx` | type | `packages/engine/chat.ts` | deep | v0.5.2 Model |
| `site/src/components/harness/ManualDriver.tsx` | type | `packages/engine/harness/index.ts` | deep | v0.5.2 Harness |
| `site/src/components/harness/QuestionBank.tsx` | type | `packages/engine/harness/types.ts` | deep | v0.5.2 Harness |
| `site/src/components/harness/RunComparison.tsx` | type | `packages/engine/harness/index.ts` | deep | v0.5.2 Harness |
| `site/src/components/harness/RunComparison.tsx` | import | `packages/engine/harness/index.ts` | deep | v0.5.2 Harness |
| `site/src/components/harness/sandbox.worker.ts` | import | `packages/engine/harness/sandbox.ts` | deep | v0.5.2 Harness |
| `site/src/components/harness/sandbox.worker.ts` | type | `packages/engine/harness/types.ts` | deep | v0.5.2 Harness |
| `site/src/components/harness/SessionSidebar.tsx` | import | `packages/engine/harness/index.ts` | deep | v0.5.2 Harness |
| `site/src/components/harness/TraceViewer.tsx` | import | `packages/engine/harness/context.ts` | deep | v0.5.2 Harness |
| `site/src/components/harness/TraceViewer.tsx` | import | `packages/engine/harness/trace/index.ts` | deep | v0.5.2 Harness |
| `site/src/components/harness/TraceViewer.tsx` | type | `packages/engine/harness/types.ts` | deep | v0.5.2 Harness |
| `site/src/components/harness/WebHarness.tsx` | import | `packages/engine/harness/index.ts` | deep | v0.5.2 Harness |
| `site/src/components/Live.tsx` | import | `packages/engine/runner.ts` | deep | Engine 专项公共入口 |
| `site/src/components/Live.tsx` | import | `packages/engine/score.ts` | deep | Engine 专项公共入口 |
| `site/src/components/ModelTest.tsx` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `site/src/components/ModelTest.tsx` | import | `packages/engine/blackbox/puzzles.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `site/src/components/ModelTest.tsx` | import | `packages/engine/chat.ts` | deep | v0.5.2 Model |
| `site/src/components/Poker.tsx` | import | `packages/engine/poker.ts` | deep | Engine 专项公共入口 |
| `site/src/components/PokerCards.tsx` | type | `packages/engine/poker.ts` | deep | Engine 专项公共入口 |
| `site/src/components/PokerReplay.tsx` | type | `packages/engine/poker.ts` | deep | Engine 专项公共入口 |
| `site/src/components/RunDetails.tsx` | import | `packages/engine/poker.ts` | deep | Engine 专项公共入口 |
| `site/src/components/strudel/boards.ts` | type | `packages/cli/strudel-ear.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `site/src/components/strudel/boards.ts` | import | `packages/engine/strudel/results.ts` | deep | Engine 专项公共入口 |
| `site/src/components/strudel/boards.ts` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `site/src/components/strudel/StrudelEar.tsx` | type | `packages/cli/strudel-ear.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `site/src/components/strudel/StrudelEar.tsx` | import | `packages/engine/strudel/dsl.ts` | deep | Engine 专项公共入口 |
| `site/src/components/strudel/StrudelEar.tsx` | import | `packages/engine/strudel/score.ts` | deep | Engine 专项公共入口 |
| `site/src/components/strudel/StrudelEar.tsx` | dynamic | `packages/engine/strudel/browser-engine.ts` | deep | Engine 专项公共入口 |
| `site/src/components/strudel/StrudelEar.tsx` | dynamic | `packages/engine/strudel/browser-engine.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/Benchmark.tsx` | import | `packages/engine/switchrun/league.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/Benchmark.tsx` | type | `packages/engine/switchrun/game.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/Benchmark.tsx` | type | `packages/engine/switchrun/judge.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/Board.tsx` | type | `packages/engine/switchrun/game.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/browserSolver.ts` | import | `packages/engine/switchrun/arena.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/browserSolver.ts` | import | `packages/engine/switchrun/game.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/browserSolver.ts` | import | `packages/engine/switchrun/judge.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/Designer.tsx` | import | `packages/engine/switchrun/game.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/Designer.tsx` | import | `packages/engine/switchrun/league.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/Editor.tsx` | import | `packages/engine/switchrun/game.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/Instructions.tsx` | import | `packages/engine/switchrun/league.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/Instructions.tsx` | import | `packages/engine/switchrun/arena.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/Matrix.tsx` | import | `packages/engine/switchrun/arena.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/Matrix.tsx` | import | `packages/engine/switchrun/league.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/paint.ts` | import | `packages/engine/switchrun/game.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/PlaybackInfo.tsx` | import | `packages/engine/switchrun/game.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/PlaybackInfo.tsx` | import | `packages/engine/switchrun/judge.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/ReplayViewer.tsx` | import | `packages/engine/switchrun/arena.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/ReplayViewer.tsx` | import | `packages/engine/switchrun/game.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/ReplayViewer.tsx` | import | `packages/engine/switchrun/judge.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/solver.worker.ts` | import | `packages/engine/switchrun/arena.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/solver.worker.ts` | import | `packages/engine/switchrun/benchmarks/sprint.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/solver.worker.ts` | import | `packages/engine/switchrun/benchmarks/beam.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/solver.worker.ts` | import | `packages/engine/switchrun/benchmarks/explore.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/solver.worker.ts` | type | `packages/engine/switchrun/game.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/SolverPanel.tsx` | import | `packages/engine/switchrun/arena.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/SolverPanel.tsx` | import | `packages/engine/switchrun/game.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/Submission.tsx` | import | `packages/engine/switchrun/league.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/SwitchRun.tsx` | import | `packages/engine/switchrun/game.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/SwitchRun.tsx` | import | `packages/engine/switchrun/levels.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/SwitchRun.tsx` | import | `packages/engine/switchrun/judge.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/SwitchRun.tsx` | import | `packages/engine/switchrun/publish.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/SwitchRun.tsx` | import | `packages/engine/switchrun/map-package.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/SwitchRun.tsx` | import | `packages/engine/switchrun/solutions.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/Trace.tsx` | import | `packages/engine/switchrun/game.ts` | deep | Engine 专项公共入口 |
| `site/src/components/switchrun/Trace.tsx` | import | `packages/engine/switchrun/judge.ts` | deep | Engine 专项公共入口 |
| `site/src/lib/chatSetup.ts` | import | `packages/engine/harness/index.ts` | deep | v0.5.2 Harness |
| `site/src/lib/connections.ts` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `site/src/lib/data.ts` | type | `packages/cli/run.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `site/src/lib/data.ts` | type | `packages/cli/build.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `site/src/lib/data.ts` | type | `packages/cli/switchrun.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `site/src/lib/data.ts` | type | `packages/cli/strudel-ear.ts` | deep, undeclared, reverse | v0.5.4 Publishing |
| `site/src/lib/data.ts` | type | `packages/engine/score.ts` | deep | Engine 专项公共入口 |
| `site/src/lib/data.ts` | type | `packages/engine/poker.ts` | deep | Engine 专项公共入口 |
| `site/src/lib/data.ts` | type | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `site/src/lib/experiment.worker.ts` | import | `packages/engine/runner.ts` | deep | Engine 专项公共入口 |
| `site/src/lib/experiment.worker.ts` | type | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `site/src/lib/experiments.ts` | import | `packages/engine/questions/types.ts` | deep | v0.5.3 Questions |
| `site/src/lib/experiments.ts` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `site/src/lib/experiments.ts` | import | `packages/engine/harness/config.ts` | deep | v0.5.2 Harness |
| `site/src/lib/experiments.ts` | type | `packages/engine/harness/context.ts` | deep | v0.5.2 Harness |
| `site/src/lib/experiments.ts` | type | `packages/engine/harness/types.ts` | deep | v0.5.2 Harness |
| `site/src/lib/experiments.ts` | import | `packages/engine/questions/index.ts` | deep | v0.5.3 Questions |
| `site/src/lib/experiments.ts` | import | `packages/engine/experiments/attempt.ts` | deep | v0.5.3 Experiments |
| `site/src/lib/experiments.ts` | import | `packages/engine/experiments/queue.ts` | deep | v0.5.3 Experiments |
| `site/src/lib/experiments.ts` | import | `packages/engine/experiments/archive.ts` | deep | v0.5.3 Experiments |
| `site/src/lib/experiments.ts` | import | `packages/engine/experiments/results.ts` | deep | v0.5.3 Experiments |
| `site/src/lib/experiments.ts` | type | `packages/engine/experiments/types.ts` | deep | v0.5.3 Experiments |
| `site/src/lib/experiments.ts` | type | `packages/engine/experiments/types.ts` | deep | v0.5.3 Experiments |
| `site/src/lib/experimentStore.ts` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `site/src/lib/experimentStore.ts` | import | `packages/engine/experiments/artifacts.ts` | deep | v0.5.3 Experiments |
| `site/src/lib/experimentStore.ts` | import | `packages/engine/experiments/results.ts` | deep | v0.5.3 Experiments |
| `site/src/lib/experimentStore.ts` | type | `packages/engine/experiments/queue.ts` | deep | v0.5.3 Experiments |
| `site/src/lib/experimentStore.ts` | type | `packages/engine/experiments/types.ts` | deep | v0.5.3 Experiments |
| `site/src/lib/experimentStore.ts` | type | `packages/engine/questions/types.ts` | deep | v0.5.3 Questions |
| `site/src/lib/experimentTypes.ts` | type | `packages/engine/harness/types.ts` | deep | v0.5.2 Harness |
| `site/src/lib/experimentTypes.ts` | type | `packages/engine/questions/types.ts` | deep | v0.5.3 Questions |
| `site/src/lib/experimentTypes.ts` | type | `packages/engine/experiments/types.ts` | deep | v0.5.3 Experiments |
| `site/src/lib/experimentTypes.ts` | type | `packages/engine/harness/types.ts` | deep | v0.5.2 Harness |
| `site/src/lib/harnessPresets.ts` | import | `packages/engine/harness/index.ts` | deep | v0.5.2 Harness |
| `site/src/lib/harnessStore.ts` | type | `packages/engine/harness/types.ts` | deep | v0.5.2 Harness |
| `site/src/lib/harnessStore.ts` | import | `packages/engine/harness/summary.ts` | deep | v0.5.2 Harness |
| `site/src/lib/live.ts` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `site/src/lib/live.ts` | import | `packages/engine/score.ts` | deep | Engine 专项公共入口 |
| `site/src/lib/live.ts` | import | `packages/engine/poker.ts` | deep | Engine 专项公共入口 |
| `site/src/lib/local.ts` | type | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `site/src/lib/local.ts` | type | `packages/engine/poker.ts` | deep | Engine 专项公共入口 |
| `site/src/lib/local.ts` | type | `packages/engine/blackbox/record.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `site/src/lib/model.ts` | import | `packages/engine/blackbox/puzzles.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `site/src/lib/probe.ts` | import | `packages/engine/chat.ts` | deep | v0.5.2 Model |
| `site/src/lib/probe.ts` | import | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `site/src/lib/probe.ts` | import | `packages/engine/blackbox/protocol.ts` | deep | v0.5.3 BlackBox 领域接口 |
| `site/src/lib/workbenchHost.ts` | type | `packages/engine/types.ts` | deep | v0.5.2 Common、Model 与旧协议 |
| `site/src/lib/workbenchHost.ts` | type | `packages/engine/harness/types.ts` | deep | v0.5.2 Harness |
| `site/src/pages/arena.astro` | type | `packages/engine/switchrun/duel/battle.ts` | deep | Engine 专项公共入口 |
