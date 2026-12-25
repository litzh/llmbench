import { parseArgs } from 'node:util'
import { closeStrudelRenderer } from '@llmbench/local/strudel'
import { startConsole } from './startup.ts'

const { values } = parseArgs({
  options: { port: { type: 'string', default: '6101' }, local: { type: 'boolean' } },
})
const port = Number(values.port)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('无效的端口')
const mode = values.local ? 'local' : 'docker'
const app = await startConsole({ port, mode })
console.log(
  'LLMBench 本地控制台',
  app.origin,
  '·',
  mode,
  '\n本机登录入口',
  app.entry,
  '\n仅将会话任务链接交给参测者。',
)
for (const reason of new Set(Object.values(app.work.capabilities.reasons ?? {})))
  console.warn(reason)
if (values.local) console.warn('受信任示例模式，不适用于不受信任的提交。')
const shutdown = () => {
  void closeStrudelRenderer()
  void app.close()
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
