import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { designerKitFiles } from '@llmbench/switchrun/designer-kit'
import { decodeMapPackage } from 'switch/run/map-package'
import { card, validId } from '@llmbench/switchrun/designer/folders'
import {
  baselineIds,
  baselines,
  challengeTarget,
  layoutKey,
  TIME_LIMIT,
} from '@llmbench/switchrun/arena'
import { solverExecutor } from '@llmbench/switchrun/runner'
import { baselineSource, gameSource } from 'switch/run/resources'
import { runBatch } from 'switch/run/runner'
import { MapBuilder, Action, Game, UNIT, compress, verify, validate } from 'switch/run/sdk'
import { Problem, type Project } from '@llmbench/engine/project'

const files = designerKitFiles()
const layouts = new Map<string, string>(JSON.parse(files['public-layouts.json']))
const kit = zipSync(
  Object.fromEntries(Object.entries(files).map(([name, src]) => [name, strToU8(src)])),
)
const baselineGame = gameSource()
const programs = baselineIds.map((id) => ({ id, source: baselineSource(id), baselineGame }))
function example() {
  const map = new MapBuilder(20, 10, '越过尖刺')
    .fill(0, 9, 20, 1, '#')
    .setSpawn(1, 8)
    .setGoal(18, 8)
    .set(9, 8, '^')
    .export()
  const game = new Game(map),
    keys: number[] = []
  while (!game.isFinished() && !game.isDead()) {
    const input = Action.RIGHT | Action.RUN | (game.getState().x >= 6 * UNIT ? Action.JUMP : 0)
    keys.push(input)
    game.step(input)
  }
  return { id: 'first-jump', map, solution: game.replay(compress(keys)) }
}
const sample = example()
function inspect(data: Buffer, query: URLSearchParams) {
  try {
    const input =
      data[0] === 80 && data[1] === 75
        ? { ...decodeMapPackage(data), id: query.get('id') }
        : JSON.parse(data.toString())
    const batch: unknown[] = Array.isArray(input) ? input : [input]
    if (!batch.length || batch.length > 12) throw Error('每批可提交 1～12 张地图')
    const usedIds = new Set(layouts.keys())
    const usedLayouts = new Map([...layouts].map(([id, key]) => [key, id]))
    return batch.map((raw) => {
      if (
        !raw ||
        typeof raw !== 'object' ||
        !('id' in raw) ||
        typeof raw.id !== 'string' ||
        !('map' in raw) ||
        !('solution' in raw)
      )
        throw Error('需要 id、map 和 solution，单图 ZIP 需附加 ?id=地图编号')
      const id = validId(raw.id)
      if (usedIds.has(id)) throw Error(id + ' 编号重复')
      if ([raw.map, raw.solution].some((x) => Buffer.byteLength(JSON.stringify(x)) > 128 * 1024))
        throw Error('地图与证明分别不得超过 128 KiB')
      const c = card(id, raw.map, raw.solution)
      const key = layoutKey(c.map)
      if (usedLayouts.has(key)) throw Error(id + ' 布局与 ' + usedLayouts.get(key) + ' 重复')
      usedIds.add(id)
      usedLayouts.set(key, id)
      const { frames, warnings } = verify(c.map, c.author)
      return { ...c, info: { id, frames, warnings, cost: validate(c.map).cost } }
    })
  } catch (e) {
    throw new Problem(
      e instanceof SyntaxError ? '提交内容应为地图 JSON 或单图 ZIP' : (e as Error).message,
      422,
    )
  }
}
export const designer: Project = {
  id: 'switchrun-designer',
  title: 'Switch · Run · 地图设计',
  filename: 'maps.json',
  uploadName: (data) => (data[0] === 80 && data[1] === 75 ? 'map.zip' : 'maps.json'),
  task: () => `请设计原创 Switch · Run 地图，并为每张图提供恰好在通关帧结束的作者证明。通常设计 3 张，难点要有差异，建议每张至少让两种内置求解器未解或超时。请尽量缩短作者路线。只有制图者能在本项目取得完整官方模拟器和基准程序。请勿把这些材料提供给求解者。

\`\`\`sh
curl -fsS "$BASE/kit" -o designer.zip
unzip -n designer.zip -d designer
curl -fsS "$BASE/rules" -o RULES.md
curl -fsS "$BASE/guide" -o SDK.md
curl -fsS "$BASE/example" -o example.json
curl -sS --data-binary @example.json "$BASE/check"
# 阅读 designer/TASK.md、SDK.md。用 Node 24 和 designer/sdk.ts 编写并验证自己的地图。
# 将每张图的目录名、map.json、solution.json 合并成对象，多个对象组成一个数组。
node --input-type=module -e 'import {readFileSync,readdirSync} from "node:fs";const d="designer/submission/";const read=f=>JSON.parse(readFileSync(f));console.log(JSON.stringify(readdirSync(d).filter(id=>!id.startsWith(".")).map(id=>({id,map:read(d+id+"/map.json"),solution:read(d+id+"/solution.json")}))))' > maps.json
curl -sS --data-binary @maps.json "$BASE/check"
curl -sS --data-binary @maps.json "$BASE/test"
\`\`\`

服务接收单个 {id,map,solution} 或 1～12 个对象组成的数组。也可将编辑器导出的单图 ZIP 原样上传到 /check?id=my-map 及 /test?id=my-map。检查会验算通关证明，检测同批与公开图的重复编号、重复布局。测试另外运行三个内置求解器，每个程序每图限 30 秒。未解或超时才计入目标。提交会冻结这一整批候选，保密库查重、验收和入库由组织者另行处理。`,
  async route(_ctx, method, path) {
    if (method !== 'GET') return
    if (path === '/rules') return { body: files['RULES.md'] }
    if (path === '/guide') return { body: files['SDK.md'] }
    if (path === '/example') return { body: sample }
    if (path === '/kit') return { body: kit, type: 'application/zip', filename: 'designer.zip' }
  },
  async check(_ctx, data, q) {
    return { valid: true, maps: inspect(data, q).map((m) => m.info) }
  },
  async test(ctx, data, q) {
    const batch = inspect(data, q)
    const rows: Record<string, string | number>[] = []
    const artifacts: string[] = []
    ctx.progress(0, batch.length * programs.length)
    const results = await runBatch({
      maps: batch.map(({ map }, index) => ({
        ...map,
        name: 'map-' + String(index + 1).padStart(3, '0'),
      })),
      solvers: programs,
      timeoutMs: TIME_LIMIT,
      concurrency: 1,
      stagingRoot: ctx.dir,
      executor: solverExecutor(ctx.mode),
      signal: ctx.signal,
      onProgress(done, total, { mapIndex, solverIndex }) {
        ctx.progress(done, total, batch[mapIndex].id + ' · ' + baselines[programs[solverIndex].id])
      },
    })
    const maps = batch.map(({ id, map, author, info }, index) => {
      const games = programs.map(({ id: solver }, solverIndex) => {
        const { status, elapsedMs, frames, error } = results[index * programs.length + solverIndex]
        rows.push({
          编号: id,
          作者帧数: info.frames,
          求解器: baselines[solver],
          结果: {
            ok: '通关',
            unsolved: '未解',
            timeout: '超时',
            invalid: '操作无效',
            error: '程序异常',
          }[status],
          帧数: frames ?? '—',
          '耗时 (ms)': elapsedMs,
        })
        return { solver, status, elapsedMs, frames, error }
      })
      mkdirSync(join(ctx.work, 'submission', id), { recursive: true, mode: 0o700 })
      for (const [name, content] of [
        ['map', map],
        ['solution', author],
      ] as const) {
        const file = 'submission/' + id + '/' + name + '.json'
        writeFileSync(join(ctx.work, file), JSON.stringify(content, null, 2) + '\n', {
          mode: 0o600,
        })
        artifacts.push(file)
      }
      return { ...info, games, ...challengeTarget(games) }
    })
    const met = maps.filter((m) => m.targetMet).length
    return {
      eligible: true,
      summary: maps.length + ' 张已验解 · ' + met + ' 张达到难度目标',
      rows,
      details: { maps },
      artifacts,
    }
  },
}
