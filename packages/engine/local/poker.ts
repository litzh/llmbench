import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { pokerKit, pokerCatalogCounts } from '../../cli/poker.ts'
import {
  pokerSeeds,
  POKER_COUNT,
  POKER_ENGINE,
  POKER_SUITE,
  summarizePoker,
  type PokerGame,
} from '../poker.ts'
import { image, withSubmission, type Submission } from './poker-runner.ts'
import { Problem, type Context, type Job, type Project } from './types.ts'

const tools = new URL('../../../tools/poker-rogue/', import.meta.url)
const tool = (name: string) => import(new URL(name, tools).href)
const { openQuota } = await tool('quota.mjs')
const { engineAt, engineRoot, game } = await tool('session.mjs')
const seeds = pokerSeeds(true)
const kit = unzipSync(pokerKit())
const catalog = Object.keys(pokerCatalogCounts).flatMap(
  (group) => JSON.parse(strFromU8(kit['catalog/' + group + '.json'])) as { id: string }[],
)
const zip = (files: Record<string, Uint8Array>) =>
  zipSync(files, { mtime: new Date(2000, 0, 1), level: 6 })
const demo = zip({ 'agent.json': kit['examples/agent.json'], 'main.mjs': kit['examples/main.mjs'] })

export function withCheckedPlayer<T>(
  ctx: Pick<Context, 'dir' | 'mode' | 'signal'>,
  bytes: Buffer,
  run: (submission: Submission) => Promise<T>,
) {
  return withSubmission(ctx, bytes, demo, async (submission) => {
    await submission.check(kit)
    return run(submission)
  })
}

// Both delivery methods share the objective and quota guidance, but use different clients.
const standalone = strFromU8(kit['prompt.md'])
const start = standalone.indexOf('\n### 开始前')
if (start < 0) throw Error('Poker 任务包缺少「开始前」章节')
const instructions = `${standalone.slice(0, start).trimEnd()}

先读 RULES.md 和 GUIDE.md。每局启动一个独立的常驻策略进程，通过标准输入输出逐行收发 JSON。每局限 10,000 步、60 秒，首步含启动 5 秒，后续每步含预览 1 秒。每步最多 4 批预览，每批最多 1,000 手。

策略禁止联网、访问其他对局或裁判、模拟或回滚游戏。提交 ZIP 根目录须有 agent.json 和可离线运行的完整源码及依赖。附上测试、README.md 和 strategy.md，说明运行环境、策略与局限。仅打包自己的提交目录，排除隐藏文件、凭据和开发报告。最多 256 个条目，压缩后 4 MiB，解压后 12 MiB。

GET /rules 和 /guide 返回玩家手册与接口指南。GET /kit 下载全套公开材料，GET /catalog 返回全部 335 条图鉴，可用 ?id=c_sun 查询单条。GET /example 下载可直接检查的示例 ZIP。

\`\`\`sh
curl -fsS "$BASE/kit" -o kit.zip
unzip -n kit.zip
curl -fsS "$BASE/status"
curl -fsS "$BASE/example" -o demo.zip
curl -sS --data-binary @demo.zip "$BASE/check"
# 首次从 examples 复制到独立 submission 目录，修改自己的策略
test -d submission || cp -R examples submission
# 每次打包选用新文件名，避免旧 ZIP 残留已删除的条目
(cd submission && zip -qr ../v1.zip . -x '.*' '*/.*')
curl -sS --data-binary @v1.zip "$BASE/check"
curl -sS --data-binary @v1.zip "$BASE/test?games=3"
\`\`\`

检查仅用两组固定局面，不计额度。试跑默认 3 局，可用 games 选择 1 至 1,000 局。每个会话共 1,000 局，批次开始时扣除全部请求局数，中断、超时和错误不返还。GET /status 查看余额。通过 /results/TEST_ID/files/report.json 取回逐局结果，trace.jsonl 记录策略看到的局面和选择，最多保留前 4 MiB。

选择至少正常完成一局的测试批次冻结。不同开发批次使用不同对局，正式评测另用独立的 1,000 局对照组。交付时请说明试跑局数、通关率、平均最高底注、异常情况和验证范围。`

// Keep all original public rules and protocol examples, replacing only the
// legacy client workflow. No TCP configuration or session URL enters the ZIP.
kit['prompt.md'] = strToU8(instructions)
kit['GUIDE.md'] = strToU8(
  strFromU8(kit['GUIDE.md']).replace(
    /## 用开发服务试跑真实对局[\s\S]*?(?=## 每一步如何通信)/,
    '## 接口试跑\n\n试跑和提交请按 [任务说明](prompt.md) 使用会话接口，运行时以组织者提供的环境为准。\n\n',
  ),
)
delete kit['test.mjs']
const manual = zip(kit)

type Quota = { limit: number; used: number; remaining: number }
function quota(ctx: Context, games?: number): { offset: number; quota: Quota } {
  const ledger = openQuota(ctx.dir, 'session')
  try {
    if (games === undefined) return { offset: 0, quota: ledger.status() }
    return ledger.reserve(games)
  } catch (e) {
    if ((e as Error).message.startsWith('开发额度')) throw new Problem((e as Error).message, 409)
    throw e
  } finally {
    ledger.close()
  }
}

type Result = Omit<PokerGame, 'seed'> & {
  attempt: number
  finalScore: number
  targetScore: number
  bossId?: string
  error?: string
}
const labels: Record<PokerGame['status'], string> = {
  win: '通关',
  loss: '未通关',
  timeout: '超时',
  step_limit: '步数超限',
  invalid_action: '非法动作',
  protocol_error: '协议错误',
  agent_error: '策略异常',
  engine_error: '引擎异常',
  client_error: '客户端异常',
}
async function batch(ctx: Job, submission: Submission, count: number) {
  const root = engineRoot()
  const games: Result[] = []
  const scored: PokerGame[] = []
  const { signal } = ctx
  const trace: string[] = []
  let bytes = 0
  let engine: { stop: () => void } | undefined
  const stop = () => {
    engine?.stop()
    engine = undefined
  }
  signal.throwIfAborted()
  signal.addEventListener('abort', stop, { once: true })
  try {
    const { offset, quota: remaining } = quota(ctx, count)
    ctx.progress(0, count)
    for (let i = 0; i < count; i++) {
      signal.throwIfAborted()
      const index = offset + i
      const attempt = index + 1
      engine ??= engineAt(root)
      const result = await submission.withPolicy<Result>(async (launch) => {
        const { row, feedback, diagnostic } = await game(engine, seeds[index], () => {
          const policy = launch()
          const exchange = policy.exchange
          let current: unknown
          policy.exchange = async (request, deadline) => {
            const reply = await exchange(request, deadline)
            if (bytes < 4 * 1024 * 1024) {
              // game() forwards only the redacted player view to the policy.
              if (request.type === 'decide') current = request.observation
              if (reply?.action) {
                const line =
                  JSON.stringify({ attempt, state: current, action: reply.action }) + '\n'
                bytes += Buffer.byteLength(line)
                if (bytes <= 4 * 1024 * 1024) trace.push(line)
              }
            }
            return reply
          }
          return policy
        })
        scored.push(row)
        const { seed, ...stats } = row
        return { attempt, ...stats, ...feedback, error: diagnostic?.error }
      })
      games.push(result)
      ctx.progress(i + 1, count, '第 ' + attempt + ' 局 · ' + labels[result.status])
      if (result.status === 'timeout') stop()
      if (['client_error', 'engine_error'].includes(result.status))
        throw new Problem('引擎或开发服务异常，本批已停止', 503)
    }
    const stats = summarizePoker({
      version: 1,
      suite: POKER_SUITE,
      engine: POKER_ENGINE,
      strategy: submission.name,
      games: scored,
    })
    const { completed, wins, meanAnte } = stats
    const distribution: Record<string, number> = {}
    const bossLosses: Record<string, number> = {}
    for (const { status, bossId } of games) {
      distribution[status] = (distribution[status] ?? 0) + 1
      if (status === 'loss' && bossId) bossLosses[bossId] = (bossLosses[bossId] ?? 0) + 1
    }
    const report = {
      strategy: submission.name,
      quota: remaining,
      summary: {
        ...stats,
        winRate: wins / count,
        reachRates: stats.reached.slice(0, 8).map((n) => n / count),
      },
      distribution,
      bossLosses,
      traceTruncated: bytes > 4 * 1024 * 1024,
    }
    writeFileSync(join(ctx.work, 'report.json'), JSON.stringify({ ...report, games }, null, 2), {
      mode: 0o600,
    })
    writeFileSync(join(ctx.work, 'trace.jsonl'), trace.join(''), { mode: 0o600 })
    return {
      eligible: completed > 0,
      summary: `通关 ${wins}/${count} · 平均底注 ${meanAnte?.toFixed(2) ?? '—'} · 异常 ${count - completed} 局`,
      details: report,
      rows: games.map((g) => ({
        局次: g.attempt,
        赛果: labels[g.status],
        底注: g.peakAnte,
        步数: g.steps,
        末轮得分: g.finalScore,
        目标: g.targetScore,
        首领: g.bossId ?? '—',
        说明: g.error ?? '—',
      })),
      artifacts: ['report.json', 'trace.jsonl'],
    }
  } finally {
    signal.removeEventListener('abort', stop)
    stop()
  }
}

export const poker: Project = {
  id: 'poker-rogue',
  title: 'Poker Rogue 自动玩家',
  filename: 'submission.zip',
  task: (ctx) =>
    instructions +
    '\n\n' +
    (ctx.mode === 'docker'
      ? '当前隔离镜像为 ' + image + '。工作目录只读。请使用镜像已安装的运行时。'
      : '当前为可信示例模式，只接受 /example 的原始 ZIP。自定义策略请联系组织者启用 Docker。'),
  status: (ctx) => ({ quota: quota(ctx).quota }),
  async route(_ctx, method, path, query) {
    if (method !== 'GET') return
    if (path === '/example')
      return { body: demo, type: 'application/zip', filename: 'submission.zip' }
    if (path === '/kit') return { body: manual, type: 'application/zip', filename: 'poker-kit.zip' }
    if (path === '/rules' || path === '/guide')
      return {
        body: strFromU8(kit[path === '/guide' ? 'GUIDE.md' : 'RULES.md']),
        type: 'text/markdown',
      }
    if (path === '/catalog') {
      const id = query.get('id')
      if (id === null) return { body: catalog }
      const entry = catalog.find((c) => c.id === id)
      if (!entry) throw new Problem('未知图鉴 ID', 404)
      return { body: entry }
    }
  },
  async check(ctx, bytes) {
    return withSubmission(ctx, bytes, demo, async ({ name, check }) => {
      const checks = await check(kit)
      return { ok: true, strategy: name, checks, quota: quota(ctx).quota }
    })
  },
  async test(ctx, bytes, query) {
    const games = query.get('games') ?? '3'
    if (
      !/^[1-9]\d*$/.test(games) ||
      Number(games) > POKER_COUNT ||
      Array.from(query.keys()).some((k) => k !== 'games') ||
      query.getAll('games').length > 1
    )
      throw new Problem('只接受一个 games 参数，范围 1 至 1,000')
    return withSubmission(ctx, bytes, demo, (submission) => batch(ctx, submission, Number(games)))
  },
}
