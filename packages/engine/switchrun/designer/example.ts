import { mkdirSync } from 'node:fs'
import { save } from '../check.ts'
import { Action, Game, MapBuilder, UNIT, compress, verify } from '../sdk.ts'

// 这个示例独立保存在 example/，不会进入待提交目录。
const map = new MapBuilder(20, 10, '越过尖刺')
  .fill(0, 9, 20, 1, '#')
  .setSpawn(1, 8)
  .setGoal(18, 8)
  .set(9, 8, '^')
  .export()

const game = new Game(map)
const inputs: number[] = []
while (!game.isFinished() && !game.isDead()) {
  const jump = game.getState().x >= 6 * UNIT ? Action.JUMP : Action.NONE
  const input = Action.RIGHT | Action.RUN | jump
  inputs.push(input)
  game.step(input)
}
const solution = game.replay(compress(inputs))
const report = verify(map, solution)
if (!report.valid) throw new Error(report.error)

mkdirSync('example', { recursive: true })
save('example/map.json', map)
save('example/solution.json', solution)
console.log(
  '已写入 example/，通关用时 ' + report.frames + ' 帧。运行 node calibrate.ts example 校准。',
)
