import { mkdirSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { serve } from '../../../local/server.ts'

const { values } = parseArgs({ options: { port: { type: 'string', default: '6100' } } })
const port = Number(values.port)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('无效的端口')
const root = fileURLToPath(
  new URL(
    '../../../../../runs/switchrun-arena' + (port === 6100 ? '' : '-' + port) + '/',
    import.meta.url,
  ),
)
mkdirSync(root, { recursive: true, mode: 0o700 })
const app = await serve(root, port)
const entry = join(root, 'console.html')
// Keep the organizer credential out of HTTP logs and the participant's task URL.
writeFileSync(
  entry,
  '<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>Arena</title><script>location.replace("' +
    app.origin +
    '/#key=' +
    app.db.admin +
    '")</script>',
  { mode: 0o600 },
)
console.log(
  'Arena 管理台',
  app.origin,
  '\n本机登录入口',
  entry,
  '\n仅把单个会话的任务链接发给对应的参测者。',
)
process.once('SIGINT', app.close)
process.once('SIGTERM', app.close)
