# Model 兼容层

[ModelKit](https://github.com/litzh/modelkit/tree/f97f23a0ac20a4780bf9b7c3561ddb7815c6f146) 提供模型 SDK 和独立调试工作台。这里通过 `@llmbench/model` 转出 SDK 的公共入口，并提供 LLMBench 的 `optionsSchema` 和 `Options`。并发、限速、重试、计价和 Strict / Checkpoint 保留在主仓。模型配置与传输、消息和四种协议适配器在 ModelKit 维护。

运行 `npm run test:model` 检查历史配置顺序、模型指纹与 Harness 请求，运行 `npm run test:modelkit` 检查锁定的独立包。调试原始 JSON、探针和本地转发见 [ModelKit 文档](https://github.com/litzh/modelkit/tree/f97f23a0ac20a4780bf9b7c3561ddb7815c6f146/docs)。

## 单次请求

在工作区内运行以下示例，无需网络或 API Key。接入真实模型时省略 `send`，提供服务的 `baseUrl` 和 `apiKey`。凭据只交给客户端，勿写入消息、配置文件或归档。

```ts
import { createModelClient, modelConfigSchema } from '@llmbench/model'

const client = createModelClient({
  baseUrl: 'https://example.invalid/v1',
  send: async () => Response.json({
    choices: [{ finish_reason: 'stop', message: { content: '42' } }],
    usage: { prompt_tokens: 8, completion_tokens: 1 },
  }),
})
const config = modelConfigSchema.parse({ api: 'openai-chat', model: 'mock', stream: false })
const { reply, usage } = await client.generate({
  config,
  messages: [{ role: 'user', content: '21 × 2 = ?' }],
})
if (reply.status === 'ok') console.log(reply.response, usage)
```

`api` 也可取 `openai-responses`、`anthropic` 或 `gemini`。生成参数和传输参数由 `modelConfigSchema` 校验。`timeout` 以秒计，默认 600 秒。旧版连接使用 `optionsSchema` 读取并保存调度、计价和传统答题字段，生成请求时只使用模型字段。`modelFingerprint` 保持既有端点摘要与生成、传输参数的指纹算法。

## 续聊与工具

- `messages` 可从一条 `system` 消息开始。每轮以 `user` 开始，用户内容可以是字符串或按顺序排列的文本、图片、JSON 数组。图片提供 `mimeType` 和纯 Base64 `data`。
- 在 `tools` 声明工具名、描述和参数结构。收到 `tool_calls` 后，由宿主验证参数并执行工具，按返回顺序将每个 `call` 与 `result` 配对。把 `{ role: 'tool', turn: { ...reply, calls: pairs } }` 追加到消息，再请求下一步。保留整轮的推理、厂商原始字段和调用标识，以便与工具结果配对。
- 收到最终答案后追加 `{ role: 'assistant', content: reply.response }`，再开始下一轮。已结束的轮次只回传公开对话、工具调用与结果。跨轮重复的调用标识会在历史副本中成对改名。Gemini 和 Anthropic 需要 JSON 对象参数，切换协议时会跳过不兼容的历史工具批次并保留问答。当前轮次的参数不兼容时直接报错。需要自动调度工具、执行脚本和跟踪预算时，使用 [Harness](../harness/README.md#独立使用)。

## 流式输出和错误

`generate` 的第二个参数可传 `signal`、`onTextDelta` 和单轮工具调用上限 `maxCalls`。设为 0 可关闭本轮工具调用。注入的 `send` 应遵守 Fetch 的取消语义。流式片段用于即时展示，只有最终 `reply.status` 能决定本次请求是否成功。`usage.input` 与 `usage.output` 未知时为 `null`。

| 结果 | 含义 |
| --- | --- |
| `ok`、`tool_calls` | 最终文本或待执行的工具调用 |
| `empty_response`、`truncated` | 空响应或输出被截断 |
| `tool_call`、`invalid_response` | 调用被拒绝或响应不符合协议 |
| `RequestError` | HTTP 错误。读取 `code`、`kind` 和以秒计的 `delay` |
| `NetworkError` | 传输失败，隐藏原始错误中可能包含的凭据 |
| `AbortError`、`TimeoutError` | 默认取消原因或超时。调用方指定取消原因时原样传播 |

需要先估算上下文、再按预算发送请求的宿主可组合 `buildModelRequest` 和 `requestModelTurn`。传统单工具协议使用 `buildTurnRequest` 和 `requestTurn`，暂存答案与剩余时间由 [Engine](../engine/chat.ts) 管理。
