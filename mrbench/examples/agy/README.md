# AGY 限时评测

`mrbench agy serve` 供无法直接调用模型 API 的宿主使用。它在 macOS 或 Linux 上运行，每题一个进程，通过 UTF-8 JSONL 交换消息。宿主负责把题目交给模型、转发工具调用和提交最终文本。适配器不连接 AGY，不读取模型配置，不调用模型，也不向模型提供评分。

## 先试一题

在 mrbench 项目目录执行。预选脚本复用诊断题库的筛选逻辑，默认取 Quick PNG 的 48 个题号。脚本需要读取完整题库，只能由可信宿主运行，模型只能看到分配给本题的公开内容。

```bash
mkdir -p runs/agy-demo
uv run examples/agy/select_ids.py datasets/diagnostic-v1 > runs/agy-demo/ids.txt
item_id=$(head -n 1 runs/agy-demo/ids.txt)
uv run mrbench agy serve datasets/diagnostic-v1/public/diagnostic.jsonl "$item_id" \
  --timeout 600 -o runs/agy-demo/predictions.jsonl
```

收到首行 `ready` 后，可依次在终端输入以下三行，每行回车。示例答案仅用于演示。手工演示请使用单独目录，避免影响实测。

```jsonl
{"answer":"B"}
{}
{"final":"ANSWER: C"}
```

进程发出 `done` 后，可以在本地复核这一题。

```bash
uv run mrbench score datasets/diagnostic-v1 --task diagnostic --suite quick --modality png \
  --limit 1 -p runs/agy-demo/predictions.jsonl -o runs/agy-demo/summary.json
uv run mrbench report runs/agy-demo
```

## 在宿主中接入

1. 逐题启动 `agy serve`，每个进程单独连接 stdin、stdout。启动后持续读取 stdout，直到 `done`。宿主应分离 stderr，避免将诊断信息当成协议消息。允许多个题号并行追加同一个预测文件。
2. 每道题创建独立上下文。将 `ready.prompt` 原样发送给模型，按 `ready.images` 附图。图片路径相对于公开 JSONL 所在目录，空列表代表纯文本输入。仅开放 `ready.tools` 中的 `checkpoint`，关闭搜索、文件访问、代码执行及其他工具。
3. 模型发起一次 `checkpoint` 时，将其参数对象原样写一行到 stdin 并刷新。只接受 `{}`、`{"answer":null}` 或 `{"answer":"完整候选答案"}`。答案可用选项字母、YES/NO、逗号分隔的多选项或完整 VoxLang 程序。多行字符串用 JSON 转义。前两种调用只查时间，保留最近暂存。
4. 把 `checkpoint` 事件除 `event` 外的字段作为工具返回值。只允许宿主在模型完成最终回答时写入 `{"final":"模型的完整最终文本"}`。不要让模型直接访问 stdin，也不要把任意模型输出解释成宿主指令。
5. 当收到 `done`，结束本题并停止转发。限时内未提交最终文本，适配器会记录超时。外部模型是否停止计算取决于宿主，可在收到 `done` 时调用宿主自身的取消接口。

| stdout 事件 | 宿主处理 |
| --- | --- |
| `ready` | 读取题面、工具定义、总时限和剩余秒数。续接时用 `checkpoints` 恢复已发生的同题调用 |
| `checkpoint` | 对应一次工具调用，包含已用时间、剩余时间、最近候选答案、状态和提示。无正确性反馈 |
| `timer` | 独立的时间通知，无需回复。只在宿主支持中断或注入提醒时转发其时间与提示 |
| `done` | 预测已经落盘，包含题号和请求状态。恢复已超时的进程时可直接收到此事件 |

## 计时与复核

整题计时从首次启动本题、载入公开题面后开始，使用单调时钟，默认 600 秒。时间达到 50%、80%、95% 时主动通知宿主，分别对应 300、480、570 秒。支持中断的宿主可在 `urgent` 时主动催交最终答案。无法注入提醒的宿主仍可使用主动检查点和超时恢复。建议在实验记录中注明是否转发了主动提醒，避免混淆不同运行条件。

每题最多 8 次调用，查时间也计次。收到 `urgent` 后应立即提交最终文本。未知参数、重复字段、非法工具调用或超过上限记为 `tool_call`。只接收在截止前完整到达的 JSON 行。超时后保留原始 `status=timeout`、空 `response` 和已记录的检查点，由离线评分器选择最后一个格式有效的候选答案。正常提交优先，即使它答错了，也不会改选更早的候选答案。

预测文件旁的隐藏目录 `.predictions.jsonl.agy/` 保存本题的开始时间和已落盘检查点。进程意外中断后，在同一台机器、同一次系统启动中，用原命令续接即可。关掉输入不会暂停计时，重启进程不会重置预算，已完成题号不能重复提交。请为新的实验使用独立输出目录。不要把状态目录或整份预测文件提供给模型。

正式运行 Quick PNG 时，对预选清单里的每个题号使用同一时限和新的输出文件，例如 `runs/agy-quick/predictions.jsonl`。全部完成后去掉 `--limit 1`，按原筛选条件评分。缺少的题目计零分。

```bash
uv run mrbench score datasets/diagnostic-v1 --task diagnostic --suite quick --modality png \
  -p runs/agy-quick/predictions.jsonl -o runs/agy-quick/summary.json
uv run mrbench report runs/agy-quick
uv run mrbench compare runs/agy-quick -o runs/agy-quick/profile.html
```
