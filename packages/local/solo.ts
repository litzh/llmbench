import { isUtf8 } from 'node:buffer'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pace, TIME_LIMIT } from '@llmbench/engine/switchrun/arena'
import { developmentDeck } from '@llmbench/engine/switchrun/development'
import { compile, VERSION, type Level, type Move } from '@llmbench/engine/switchrun/game'
import { judge, mapId } from '@llmbench/engine/switchrun/judge'
import { runSolver } from '@llmbench/engine/switchrun/runner'
import { Problem, type Context, type Project } from '@llmbench/engine/project'

// Only public cards from the development deck. Neither the solver nor the HTTP
// map response receives any author inputs or reference time.
const cards = developmentDeck().map(({ id, map, author }) => ({
  id,
  map,
  reference: author.moves.reduce((n, [frames]) => n + frames, 0),
}))
const maps = cards.map(({ id, map }) => ({ id, map }))
const read = (filename: string) =>
  readFileSync(new URL(filename, new URL('./kit/', import.meta.resolve('@llmbench/engine/switchrun/game'))), 'utf8')
const api = read('API.md')
  .split('## 开发命令')[0]
  .replace('submission/solver.ts', 'solver.ts')
  .replace('examples/solver.ts', 'solver.ts')
  .replace('从 `submission/` 的上一级目录', '从当前目录')
const rules = read('RULES.md')
const example = read('examples/solver.ts')
const types = read('types.ts')
const sample: Level = {
  version: VERSION,
  name: '接口检查',
  rows: [
    ...Array(7).fill('................'),
    '.S............G.',
    '################',
    '################',
  ],
}

function task() {
  return `# SwitchRun 单人 · 通用求解器

独立编写一个 TypeScript ES 模块 solver.ts。命名导出 solve(map, budget)，自行模拟物理规则，返回按时间排列的 [持续帧数, 按键位掩码] 数组，支持 Promise。最后一帧必须刚好通关，未找到解时返回空数组。每图使用新进程，限时 ${TIME_LIMIT / 1000} 秒，包括加载和返回结果。

目标是解决尽可能多的陌生地图。所有地图共用同一套逻辑，禁止根据地图名称、编号、指纹、坐标或特定布局选择专用解法或预设按键。只可使用单文件内自己编写的代码和 JavaScript 标准内置对象。禁止运行时导入、读写外部数据、联网、启动其他进程或跨图缓存。开发期间请在独立工作区内操作，不要获取引擎、其他求解器、参考答案或保密图。

\`\`\`sh
curl -fsS "$BASE/rules" -o RULES.md
curl -fsS "$BASE/api" -o API.md
curl -fsS "$BASE/types" -o types.ts
curl -fsS "$BASE/maps" -o public-maps.json
# 空模板恒返回 []，仅首次使用时下载，避免覆盖已有代码
test -e solver.ts || curl -fsS "$BASE/example" -o solver.ts
curl -sS --data-binary @solver.ts "$BASE/check"
curl -sS --data-binary @solver.ts "$BASE/test?map=practice-1"
# 等本轮测试结束后上传最终代码，全量试跑
curl -sS --data-binary @solver.ts "$BASE/test"
\`\`\`

/maps 返回 ${maps.length} 张公开地图的 {id, map} 数组。/check 只检查模块、调用和返回格式。试跑不限次数。每图合法按键保存为 trace-地图编号.json，含 moves、mapId、status 和逐帧 history，可从 /results/TEST_ID/files/文件名 下载并导入网页「公开地图」。

只有全量试跑完成且至少一张图返回了合规格式（包括空数组）才可提交。未解、非法、异常或超时的地图得零分。正式成绩由组织者使用冻结源码独立复测，公开图、保密图分别先比通关数，再比全组平均速度分。请总结通用策略、实测结果、失败原因和泛化风险，附可核实的耗时与资源用量。`
}

function source(data: Buffer) {
  if (data.length > 512 * 1024) throw new Problem('solver.ts 超过 512 KiB', 413)
  if (!isUtf8(data) || !data.toString().trim())
    throw new Problem('请上传非空 UTF-8 格式的 solver.ts')
  return data.toString()
}

async function trial(ctx: Context, code: string, map: Level) {
  let moves: Move[] | undefined
  const result = await runSolver(code, map, {
    sandbox: ctx.mode,
    timeoutMs: TIME_LIMIT,
    signal: ctx.signal,
    // Colima can mount this session's staging directory even when the OS
    // temporary directory is outside its shared filesystem.
    stagingRoot: ctx.dir,
    onMoves: (answer) => {
      moves = answer
    },
  })
  return { result, moves }
}

const labels = { ok: '通关', unsolved: '未解', invalid: '无效', timeout: '超时', error: '异常' }

export const solo: Project = {
  id: 'switchrun',
  title: 'SwitchRun · 单人求解器',
  filename: 'solver.ts',
  task,
  status: () => ({ maps: maps.map(({ id }) => id), timeMs: TIME_LIMIT }),
  async route(_ctx, method, path) {
    if (method !== 'GET') return
    switch (path) {
      case '/rules':
        return { body: rules }
      case '/api':
        return { body: api }
      case '/types':
        return { body: types }
      case '/example':
        return { body: example }
      case '/maps':
        return { body: maps }
    }
  },
  async check(ctx, data) {
    const { moves, result } = await trial(ctx, source(data), sample)
    if (!moves) throw new Problem(result.error ?? '求解器接口检查失败', 422)
    return {
      valid: true,
      elapsedMs: result.elapsedMs,
      message: '接口及返回格式有效，请试跑公开地图验证通关。',
    }
  },
  async test(ctx, data, query) {
    const code = source(data)
    const selected = query.size ? cards.filter((c) => c.id === query.get('map')) : cards
    if (!selected.length || query.size > 1)
      throw new Problem('全量试跑时省略参数，单图试跑时请用 map 指定 /maps 中的公开地图编号')
    const results = []
    const artifacts: string[] = []
    ctx.progress(0, selected.length)
    for (const { id, map, reference } of selected) {
      ctx.signal.throwIfAborted()
      const { moves, result } = await trial(ctx, code, map)
      const { status, elapsedMs, error } = result
      let trace: string | undefined, frames: number | undefined
      if (moves) {
        const world = compile(map)
        const report = judge(world, moves)
        frames = report.frames
        trace = 'trace-' + id + '.json'
        writeFileSync(
          join(ctx.work, trace),
          JSON.stringify({ id, mapId: mapId(world), moves, status, history: report.history }),
          { mode: 0o600, flag: 'wx' },
        )
        artifacts.push(trace)
      }
      const score = status === 'ok' && frames ? pace(reference, frames) : 0
      results.push({ id, name: map.name, status, elapsedMs, frames, score, error, trace })
      ctx.progress(results.length, selected.length, id + ' · ' + labels[status])
    }
    const total = results.length
    const passed = results.filter((r) => r.status === 'ok').length
    const average = results.reduce((sum, r) => sum + r.score, 0) / total
    return {
      summary: `通关 ${passed}/${total} · 平均速度分 ${average.toFixed(2)}`,
      eligible: total === cards.length && artifacts.length > 0,
      details: { passed, total, average, results },
      rows: results.map((r) => ({
        地图: r.name,
        编号: r.id,
        结果: labels[r.status],
        帧数: r.frames ?? '—',
        速度分: r.score.toFixed(2),
        '耗时 (ms)': r.elapsedMs,
        说明: r.error ?? '—',
      })),
      artifacts,
    }
  },
}
