// Operator only. Keep raw actions beside the frozen submission, outside the website.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { parsePoker } from '../../packages/engine/poker.ts'
import { withFormalSubmission } from '../../packages/engine/local/poker-formal.ts'
import { engineAt, engineRoot, game } from './session.mjs'

const { values, positionals: seeds } = parseArgs({
  options: { run: { type: 'string' }, engine: { type: 'string' } },
  allowPositionals: true,
})
if (!values.run || !seeds.length) throw Error('需要 --run <本地冻结实验目录> <正式种子> [更多种子]')

const root = resolve(values.run)
const read = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'))
const { games, strategy } = parsePoker(read('paired/results.json'))
const selected = seeds.map((seed) => {
  const row = games.find((g) => g.seed === seed)
  if (!row || !['win', 'loss'].includes(row.status)) throw Error('请选择正常完成的正式对局')
  return row
})

await withFormalSubmission(
  { submissionDir: join(root, 'submission'), outDir: root },
  async (player) => {
    if (player.name !== strategy) throw Error('策略名与正式成绩不一致')
    const engine = engineAt(engineRoot(values.engine))
    try {
      const dir = join(root, 'actions')
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      for (const expected of selected) {
        const path = join(dir, expected.seed + '.json')
        if (existsSync(path)) {
          console.log(expected.seed, '已有动作，保留原记录')
          continue
        }
        const { row } = await player.withPolicy((launch) => game(engine, expected.seed, launch))
        if (!isDeepStrictEqual(row, expected)) {
          console.error(expected.seed, '复跑与正式统计不符，未保存动作')
          process.exitCode = 1
          continue
        }
        const { actions } = await engine.request('export_replay')
        if (actions?.length !== row.steps) throw Error('动作数与正式成绩不符')
        writeFileSync(path, JSON.stringify(actions), { flag: 'wx', mode: 0o600 })
        console.log(expected.seed, row.steps, '步，复跑与正式统计相符')
      }
    } finally {
      engine.stop()
    }
  },
)
