import { mkdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { root as repo } from '../../cli/build.ts'
import { join } from 'node:path'
import { serve } from './server.ts'
import { arenaProject } from './arena.ts'
import { blackbox } from './blackbox.ts'
import { blackboxAuthor, blackboxReimpl, blackboxSelftest } from './blackbox-forge.ts'
import { closeStrudelRenderer, strudelEarProject } from './strudel.ts'
import { solo } from './solo.ts'
import { poker } from './poker.ts'
import { designer } from './designer.ts'
import { loadMR } from './mrbench.ts'
import { htmlProject } from './html.ts'
import { judgeProject } from './judge.ts'

const { values } = parseArgs({
  options: { port: { type: 'string', default: '6101' }, local: { type: 'boolean' } },
})
const port = Number(values.port)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('无效的端口')
const mode = values.local ? 'local' : 'docker'
if (mode === 'docker') {
  try {
    execFileSync('docker', ['image', 'inspect', 'node:24-slim'], {
      timeout: 15000,
      stdio: 'ignore',
    })
  } catch {
    throw Error('请先启动 Docker 并执行 docker pull node:24-slim。服务不会自动切换到宿主机执行。')
  }
}
const root = join(
  repo,
  'runs',
  'bench' + (port === 6101 ? '' : '-' + port) + (values.local ? '-local' : ''),
)
mkdirSync(root, { recursive: true, mode: 0o700 })
const projects = [
  solo,
  designer,
  arenaProject,
  poker,
  blackbox,
  blackboxAuthor,
  blackboxReimpl,
  blackboxSelftest,
  strudelEarProject,
  loadMR(join(repo, 'site/public/data')),
  htmlProject,
  judgeProject,
]
const app = await serve(root, port, projects, mode, repo)
const entry = join(root, 'console.html')
writeFileSync(
  entry,
  '<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>LLMBench</title><script>location.replace("' +
    app.origin +
    '/#key=' +
    app.db.admin +
    '")</script>',
  { mode: 0o600 },
)
console.log(
  'LLMBench 本地控制台',
  app.origin,
  '·',
  mode,
  '\n本机登录入口',
  entry,
  '\n仅将会话任务链接交给参测者。',
)
if (values.local) console.warn('受信任示例模式，不适用于不受信任的提交。')
const shutdown = () => {
  void closeStrudelRenderer()
  void app.close()
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
