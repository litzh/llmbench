import { dirs, mirror, parseVox, plus, rotations, shape, type Vec } from '@llmbench/engine/geometry'
import { ensure, sha } from '@llmbench/common'
import type { Bank, Key } from '@llmbench/engine/types'
import { render, visible, type Figure } from './render.ts'

const directions = Object.values(dirs)
const same = (a: Vec, b: Vec) => a.every((x, i) => x === b[i])
const near = (a: Vec, b: Vec) => a.reduce((d, x, i) => d + Math.abs(x - b[i]), 0) === 1
const axis = (a: Vec, b: Vec) => a.findIndex((v, i) => v !== b[i])
const neighbors = (ps: Vec[], i: number) => ps.flatMap((q, j) => (near(q, ps[i]) ? [j] : []))
function additions(ps: Vec[]) {
  return ps
    .flatMap((p) => directions.map((d) => plus(p, d)))
    .filter((q) => !ps.some((p) => same(p, q)) && ps.filter((p) => near(p, q)).length === 1)
}
function encode(ps: Vec[]) {
  const lines = ['START']
  function visit(i: number, parent: number) {
    const next = neighbors(ps, i).filter((j) => j !== parent)
    if (next.length > 1) lines.push('MARK v' + i)
    next.forEach((j, k) => {
      if (k) lines.push('GOTO v' + i)
      lines.push(Object.keys(dirs).find((d) => same(plus(ps[i], dirs[d]), ps[j])) + ' 1')
      visit(j, i)
    })
  }
  visit(0, -1)
  const result = lines.join('\n'),
    parsed = parseVox(result)
  ensure(Array.isArray(parsed) && shape(parsed) === shape(ps), '重建答案自检失败')
  return result
}
const grammar =
  '用 VoxLang 重建所有方块，允许整体平移、旋转，不允许镜像。只输出一个完整程序。\n首行 START 在原点放置一块。右手坐标系，R/L 表示右/左（±X），U/D 表示上/下（±Y），F/B 表示前/后（±Z，前朝向观察者）。每行一条指令。方向后写空格和正整数，逐步放置指定数量的新方块，不能重叠。MARK p1 标记当前位置，GOTO p1 回到该位置，不增加方块。'
export async function generate(
  seed: number,
  groups: number,
  save: (name: string, bytes: Uint8Array) => void,
) {
  // Stable 32-bit PRNG. Draws, including rejected families, are part of this bank version.
  let state = seed >>> 0
  function random(n: number) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return Math.floor((state / 4294967296) * n)
  }
  const pick = <T>(a: T[]) => a[random(a.length)]
  function shuffle<T>(a: T[]) {
    a = a.slice()
    for (let i = a.length - 1; i > 0; i--) {
      const j = random(i + 1)
      ;[a[i], a[j]] = [a[j], a[i]]
    }
    return a
  }
  const bank: Bank = { questions: [], keys: {} }
  const seen = new Set<string>()
  const order = shuffle([0, 1, 2, 3])
  for (let group = 0; group < groups; group++) {
    const level = group % 4,
      difficulty = ['easy', 'medium', 'hard', 'expert'][level],
      count = [7, 10, 13, 17][level] + random(2)
    let ps: Vec[] = [],
      alternatives: Vec[][] = [],
      edges: number[][] = []
    let accepted = false
    for (let attempt = 0; attempt < 200; attempt++) {
      ps = [[0, 0, 0]]
      while (ps.length < count) ps.push(pick(additions(ps)))
      const key = shape(ps),
        reflected = shape(mirror(ps))
      if (key === reflected || seen.has(key) || seen.has(reflected)) continue
      edges = ps.flatMap((p, i) => ps.flatMap((q, j) => (i < j && near(p, q) ? [[i, j]] : [])))
      const parallel = edges.some(([a, b]) =>
        edges.some(
          ([c, d]) => new Set([a, b, c, d]).size === 4 && axis(ps[a], ps[b]) === axis(ps[c], ps[d]),
        ),
      )
      if (!parallel || !visible(ps)) continue
      const leaf = pick(ps.filter((_, i) => neighbors(ps, i).length === 1))
      const rest = ps.filter((p) => p !== leaf)
      alternatives = []
      const used = new Set([key, reflected])
      for (const p of shuffle(additions(rest))) {
        const alt = [...rest, p],
          v = shape(alt)
        if (used.has(v)) continue
        alternatives.push(alt)
        used.add(v)
        used.add(shape(mirror(alt)))
        if (alternatives.length === 2) break
      }
      if (alternatives.length === 2) {
        seen.add(key)
        seen.add(reflected)
        accepted = true
        break
      }
    }
    ensure(accepted, '未找到合适的手性结构')
    const base = { points: ps }
    const posed = (points: Vec[]) => {
      for (const rot of shuffle(rotations.slice(1))) {
        const moved = points.map(rot)
        if (visible(moved)) return { points: moved }
      }
      throw new Error('没有充分可见的姿态')
    }
    async function add(ability: string, text: string, key: Key, figures: Figure[], variant = 'base') {
      const type = key.points ? 'reconstruct' : key.labels?.length === 2 ? 'binary' : 'choice'
      const prompt =
        text +
        (type === 'reconstruct'
          ? ''
          : type === 'binary'
            ? '\n最后一行只写 ANSWER: YES 或 ANSWER: NO。'
            : '\n最后一行只写 ANSWER: X，X 为一个选项字母。') +
        '\n每行的 1、2 是同一物体的两个正交投影视图，第二个相机在第一个右侧 90°，俯角相同。不要重复计数。'
      const bytes = render(figures),
        imageHash = await sha(bytes)
      const id = (await sha({ imageHash, prompt })).slice(0, 20)
      ensure(!bank.keys[id], '题目重复')
      const image = 'images/' + id + '.png'
      save(image, bytes)
      bank.questions.push({
        id,
        type,
        ability,
        difficulty,
        variant,
        prompt,
        image,
        imageHash,
        modality: 'png',
      })
      bank.keys[id] = key
    }
    const binary = (ability: string, text: string, yes: boolean, figures: Figure[]) =>
      add(ability, text, { answer: yes ? 'YES' : 'NO', labels: ['YES', 'NO'] }, figures)
    const labels = ['A', 'B', 'C', 'D']
    function choice(
      ability: string,
      text: string,
      options: (number | string)[],
      answer: string | number,
      fig: Figure,
    ) {
      const list = shuffle(options)
      return add(
        ability,
        text + '\n' + list.map((v, i) => labels[i] + '. ' + v).join('    '),
        { answer: labels[list.indexOf(answer)], labels },
        [fig],
      )
    }
    function numeric(ability: string, text: string, n: number, fig: Figure = base) {
      const start = Math.max(0, n - random(4))
      return choice(ability, text, [start, start + 1, start + 2, start + 3], n, fig)
    }
    const colors = ['红', '蓝', '绿', '黄'],
      color = random(4)
    await choice('color', '唯一着色的方块是什么颜色？', colors, colors[color], {
      points: ps,
      marks: { [random(count)]: color + 1 },
    })
    await numeric('count', '共有多少个单位方块？', count)
    const bends = ps.filter((p, i) => {
      const ns = neighbors(ps, i)
      return ns.length === 2 && axis(p, ps[ns[0]]) !== axis(p, ps[ns[1]])
    })
    await numeric('topology', '有几个直角拐点？仅计恰有两个面邻居且两方向垂直的方块。', bends.length)
    const from = random(count),
      dist = ps.map(() => -1),
      queue = [from]
    dist[from] = 0
    for (const u of queue)
      for (const j of neighbors(ps, u))
        if (dist[j] === -1) {
          dist[j] = dist[u] + 1
          queue.push(j)
        }
    const far = pick(queue.filter((j) => dist[j] >= 2))
    await numeric('distance', '从红块到蓝块仅沿共面的相邻方块移动，最少要走几步？', dist[far], {
      points: ps,
      marks: { [from]: 1, [far]: 2 },
    })
    const yes = order[level] < 2
    await binary('adjacency', '红块与蓝块是否共用一个完整的面？', yes, [
      { points: ps, marks: { [from]: 1, [yes ? pick(neighbors(ps, from)) : far]: 2 } },
    ])
    const parallel = order[level] % 2 === 0
    const [a, b, c, d] = pick(
      edges.flatMap(([i, j]) =>
        edges.flatMap(([k, l]) =>
          new Set([i, j, k, l]).size === 4 && (axis(ps[i], ps[j]) === axis(ps[k], ps[l])) === parallel
            ? [[i, j, k, l]]
            : [],
        ),
      ),
    )
    await binary('direction', '从红到蓝的方向与从绿到黄的方向是否平行？反向也算平行。', parallel, [
      { points: ps, marks: { [a]: 1, [b]: 2, [c]: 3, [d]: 4 } },
    ])
    await binary(
      'rotation',
      'A 和 B 仅通过三维旋转和平移能完全重合吗？可能移动了一块积木。',
      !parallel,
      [base, posed(!parallel ? ps : alternatives[0])],
    )
    await binary('chirality', 'A 和 B 仅通过三维旋转和平移能完全重合吗？镜像不等价。', !yes, [
      base,
      posed(!yes ? ps : mirror(ps)),
    ])
    await add('reconstruct', grammar, { answer: encode(ps), points: ps }, [base])
    const candidates = [posed(ps), posed(mirror(ps)), ...alternatives.map(posed)]
    ensure(new Set(candidates.map((f) => shape(f.points))).size === 4, '选项存在旋转等价')
    for (const [i, variant] of ['base', 'permute1', 'mirror'].entries()) {
      const answer = (order[level] + i) % 4
      const opts = shuffle(candidates.slice(1))
      opts.splice(answer, 0, candidates[0])
      const figs = [base, ...opts].map((f) => (i === 2 ? posed(mirror(f.points)) : f))
      await add(
        'discrimination',
        '在 A、B、C、D 中选择与 TARGET 仅通过三维旋转和平移就能完全重合的唯一物体。镜像不等价。',
        { labels, answer: labels[answer] },
        figs,
        variant,
      )
    }
  }
  return bank
}
