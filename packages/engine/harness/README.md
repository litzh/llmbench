# Web Harness 独立评测底座

`packages/engine/harness/` 为浏览器与 Node.js 双端共享的多轮工具评测底座，用于在干净、可复现的受限沙箱中执行模型推理、工具调用、结构化记忆、精确计算与虚拟文件系统任务。

## 能力分级（L0 ~ L4）

| 级别 | 能力清单 | 内置工具 | 定位 |
| --- | --- | --- | --- |
| **L0** | 裸考 | 无 | 单轮直出，不提供任何工具 |
| **L1** | `control` | `harness_status`、`checkpoint`、`submit` + 领域工具 | 计时/配额控制、暂存与显式提交 |
| **L2** | + `memory` | `memo_set`、`memo_get`、`memo_delete`、`memo_list`、`facts_list` | 精确键值记忆（KV）+ 只读事实账本 |
| **L3** | + `sandbox` | `run_js` | 无状态 QuickJS 沙箱，脚本内只读访问 `FACTS`/`FILES`，可通过 `memo.get/set/delete/keys/all` 读写 L2 键值实现跨轮状态 |
| **L4** | + `workspace` | `fs_list`、`fs_read`、`fs_write`、`fs_patch`、`fs_delete` | 内存虚拟文件系统（只读素材区 + 可写工作区） |

底层通过 `CapabilityManifest` 组合开关控制，并将能力档位、并发工具数与全部预算参数计入 `harnessFingerprint`，保证不同能力配置不串榜、不误合并。

## 并发调用与多协议支持

- 通过 `budgets.maxToolCallsPerTurn`（默认 4，可设为 1～16）控制单轮最大并发工具调用数。
- 复用 `packages/engine/chat.ts` 中的 `buildHarnessRequest` 与 `requestHarnessTurn`，支持 OpenAI Chat Completions、OpenAI Responses、Google Gemini 与 Anthropic Messages 四种协议的流式与非流式多工具调用。

## 本地持久化、导出与合并

- 浏览器端（`site/src/lib/harnessStore.ts`）使用独立的 Dexie 数据库 `llmbench-harness`，拆分轻量摘要表 `runs` 与完整轨迹表 `payloads`，每完成一轮即增量落盘。
- `archive.ts` 提供基于 `fflate` 的整库 `.zip` 脱敏导出（同时支持打包 Harness 与「我的实验」记录）、跨浏览器去重合并与同指纹拼卷合并。
