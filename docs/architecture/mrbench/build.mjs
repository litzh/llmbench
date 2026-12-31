// Run from a LLMBench checkout with its pinned dependencies installed.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseDSL, project, toSVG } from 'rotation/projection'
import { shape, validateFigure } from 'rotation/geometry'
import assert from 'node:assert/strict'

const [rotationRoot, output] = process.argv.slice(2)
if (!rotationRoot || !output)
  throw Error('用法：node build.mjs <rotation 源码目录> <输出 HTML 文件>')
const { compileFamily, apply } = await import(
  pathToFileURL(resolve(rotationRoot, 'kit/design/family.mjs'))
)
const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
const examples = JSON.parse(read('examples.json'))
const svg = (views) => views.map((d) => toSVG(parseDSL(d))).join('')
const aligned = (points, index, color) =>
  examples.cameras
    .map((camera) =>
      toSVG(
        project(
          {
            points,
            marks: index < 0 ? {} : { [index]: color },
          },
          camera,
          256,
        ),
      ),
    )
    .join('')
const cards = examples.structures.map((source, i) => {
  const { card, review } = compileFamily(source, examples.cameras, i)
  const base = Object.values(source.blocks)
  const choice = card.questions.find((q) => q.kind === 'discrimination')
  const trace = review.find((q) => q.id === choice.id).trace
  const options = choice.options.map(({ label, views }, j) => {
    const t = trace[j],
      edit = t.edits[0]
    const model = apply(source.blocks, t.edits)
    validateFigure({ points: model })
    assert.equal(shape(model) === shape(base), t.correct)
    const index = Object.keys(source.blocks).indexOf(edit?.block)
    const title = !edit
      ? '只旋转了物体'
      : edit.op === 'mirror'
        ? '整体镜像'
        : edit.op === 'move'
          ? '移动一个方块'
          : '删除一个方块'
    const detail = !edit
      ? '所有方块的位置关系都相同。'
      : edit.op === 'mirror'
        ? '沿 X 轴取反，无法仅靠旋转重合。'
        : '方块 ' +
          edit.block +
          ' 从 (' +
          base[index].join(', ') +
          ') ' +
          (edit.op === 'move' ? '移至 (' + edit.to.join(', ') + ')。' : '被移除。')
    return {
      label,
      views: svg(views),
      title,
      detail,
      before: aligned(base, index, 1),
      after: aligned(model, edit?.op === 'move' ? index : -1, 3),
    }
  })
  return { id: card.id, target: svg(card.target), answers: review.map((r) => r.answer), options }
})
writeFileSync(
  output,
  read('template.html').replace('/*DEMO_DATA*/', () =>
    JSON.stringify(cards).replaceAll('<', '\\u003c'),
  ),
)
