import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { zipSync, strToU8 } from 'fflate'
import { grade } from '@llmbench/engine/score'
import { canonical, ensure, sha } from '@llmbench/common'
import type { Bank, Dataset, Question } from '@llmbench/engine/types'
import { Problem, type Project, type Context } from '@llmbench/engine/project'

export const mrbenchInfo = {
  id: 'mrbench',
  title: 'MRBench 心理旋转',
  filename: 'answers.json',
} as const
export const authoredInfo = {
  ...mrbenchInfo,
  id: 'mrbench-hard',
  title: 'MRBench 原创进阶',
} as const
export const projectionInfo = {
  ...mrbenchInfo,
  id: 'mrbench-projection',
  title: 'MRBench 投影对照',
} as const
export const structureInfo = {
  ...mrbenchInfo,
  id: 'mrbench-structures',
  title: '空间推理 · MRBench',
} as const
export const mrbenchProjects = [structureInfo, mrbenchInfo, authoredInfo, projectionInfo]
const protocol = 'mrbench-agent-1'
const rules = `依次读取本组所有题目及随附的图片或投影坐标，观察不同视角下的积木、颜色和空间关系。根据每题的 prompt 作答，选项或 YES/NO 按题面指定格式给出，重建题用题面要求的多行文本。每个题号对应一个字符串，换行在 JSON 中写成 \\n。只能使用发给你的题目和附件，禁止查阅题库、代码、答案及其他模型的记录。

这是独立的 Agent 作答实验，复用 MRBench 的答案解析和几何评分。整个题组一次性交卷，不提供预判分，不与 Strict 或 Checkpoint 在线调用混排。`
export function mrbench(dataset: Dataset, bank: Bank, image: (q: Question) => Uint8Array): Project {
  const info = mrbenchProjects.find((p) => p.id === dataset.id) ?? mrbenchInfo
  const suites = dataset.suites.toSorted(
    (a, b) => Number(b.id === 'sample') - Number(a.id === 'sample'),
  )
  const structured = info === structureInfo
  const byId = new Map(bank.questions.map((q) => [q.id, q]))
  const displayId = (id: string) => (structured ? id.split('-')[0].toUpperCase() : id)
  const instructions = structured
    ? rules.replace(
        '每个题号对应一个字符串',
        '每个全局题号对应一个答案，综合三问直接填 JSON 对象，单项填写字符串',
      )
    : rules
  const options = structured
    ? suites.map((s) => ({
        id: s.id,
        title: s.title + ' · ' + s.ids.length + ' 题',
        structures: s.ids.map((id) => {
          const q = byId.get(id)!
          return { id: displayId(id), title: q.title!, tags: q.tags ?? [] }
        }),
      }))
    : [
        ...suites.map((s) => ({ id: s.id, title: s.title + ' · ' + s.ids.length + ' 题' })),
        ...bank.questions.map((q, i) => ({
          id: q.id,
          title:
            '单题 ' +
            (q.title || String(i + 1).padStart(2, '0')) +
            ' · ' +
            q.ability +
            ' · ' +
            (info === projectionInfo ? q.modality + ' · ' : '') +
            q.id.slice(0, 6),
        })),
      ]
  function resolveSelection(value: string) {
    const [key, scope, ...rest] = value.split('~')
    const suite = suites.find((s) => s.id === key)
    if (!suite || rest.length || scope === '') throw new Problem('无效的结构题范围')
    const requested = scope?.split(',') ?? suite.ids.map(displayId)
    const ids = suite.ids.filter((id) => requested.includes(displayId(id)))
    if (!ids.length || ids.length !== requested.length)
      throw new Problem('结构题号不存在、重复或不支持当前问题')
    return { ids, title: suite.title + ' · ' + ids.map(displayId).join('、') }
  }
  function select(ctx: Context) {
    const option = ctx.option || suites[0].id
    const ids = structured
      ? resolveSelection(option).ids
      : (suites.find((s) => s.id === option)?.ids ?? [option])
    return ids.map((id) => {
      const q = byId.get(id)
      if (
        !q ||
        !bank.keys[id] ||
        (q.modality === 'dsl' ? q.image || q.imageHash : !q.image || !q.imageHash)
      )
        throw new Problem('题库已变化，请新建会话', 409)
      return {
        id: q.id,
        type: q.type,
        prompt: q.prompt,
        ...(q.image && { image: 'images/' + q.id + '.png' }),
      }
    })
  }
  async function png(id: string) {
    const q = byId.get(id)!
    const bytes = image(q)
    if ((await sha(bytes)) !== q.imageHash) throw new Problem('题图版本校验失败', 409)
    return bytes
  }
  function parse(ctx: Context, data: Buffer) {
    let values
    try {
      values = JSON.parse(data.toString())
    } catch {
      throw new Problem('请提供有效 JSON')
    }
    const qs = select(ctx)
    if (
      !values ||
      typeof values !== 'object' ||
      Array.isArray(values) ||
      Object.keys(values).length !== qs.length
    )
      throw new Problem('须包含本组全部题号，每题一个答案')
    return qs.map((q) => {
      const answer = values[displayId(q.id)]
      const value =
        structured && q.type === 'composite' && answer && typeof answer === 'object'
          ? JSON.stringify(answer)
          : answer
      if (typeof value !== 'string' || !value.trim() || value.length > 32768)
        throw new Problem(displayId(q.id) + ' 需要 1～32768 字符的答案')
      return { id: q.id, value, type: q.type }
    })
  }
  const lock = (ctx: Context) => join(ctx.dir, 'mrbench.lock')
  return {
    ...info,
    ...(structured && {
      revisionFor(option: string) {
        let ids: string[]
        try {
          ids = resolveSelection(option).ids
        } catch {
          throw new Problem('所选结构题已变更，请新建会话。历史成绩仍可查看。', 409)
        }
        const papers = ids.map((id) => {
          const q = byId.get(id)!
          return [id, q.type, q.prompt, q.imageHash ?? null, bank.keys[id]]
        })
        return createHash('sha256')
          .update(canonical([protocol, info.id, papers]))
          .digest('hex')
      },
    }),
    // A catalog can be regenerated with new runs, or its keys edited in place.
    // Bind only the grading inputs, including the actual question/image and key hashes.
    revision: createHash('sha256')
      .update(
        canonical({
          protocol,
          id: dataset.id,
          hash: dataset.hash,
          suites: suites.map(({ id, ids, hash }) => ({ id, ids, hash })),
          bank,
        }),
      )
      .digest('hex'),
    options,
    ...(structured && { optionTitle: (option: string) => resolveSelection(option).title }),
    task: (ctx) =>
      instructions +
      '\n\n' +
      `本组 ${select(ctx).length} 题。下载 ZIP 即可取得 questions.json、随附题图和空白 answers.json。也可 GET /questions。含 image 的题目以 $BASE/ 加 image 取得图片，纯文本题的坐标已包含在 prompt 中。只需向服务交 answers.json。

\`\`\`sh
curl -fsS "$BASE/kit" -o questions.zip
unzip -n questions.zip
# 逐题阅读，按提示填写 answers.json，仅检查题号、文本和格式，不返回对错
curl -sS --data-binary @answers.json "$BASE/check"
# /test 是不可修改的整组交卷，确认完成后执行一次
curl -sS --data-binary @answers.json "$BASE/test"
\`\`\``,
    status(ctx) {
      return { protocol, count: select(ctx).length, locked: existsSync(lock(ctx)) }
    },
    async route(ctx, method, path) {
      if (method !== 'GET') return
      const list = select(ctx)
      const delivered = list.map((q) => ({ ...q, id: displayId(q.id) }))
      const empty = Object.fromEntries(delivered.map((q) => [q.id, '']))
      if (path === '/rules') return { body: instructions }
      if (path === '/questions') return { body: delivered }
      if (path === '/example') return { body: empty }
      const q = list.find((q) => q.image && '/' + q.image === path)
      if (q) return { body: await png(q.id), type: 'image/png' }
      if (path === '/kit') {
        const files: Record<string, Uint8Array> = {
          'questions.json': strToU8(JSON.stringify(delivered, null, 2)),
          'answers.json': strToU8(JSON.stringify(empty, null, 2)),
          'RULES.md': strToU8(instructions),
        }
        for (const item of list) if (item.image) files[item.image] = await png(item.id)
        return {
          body: zipSync(files, { level: 0 }),
          type: 'application/zip',
          filename: 'questions.zip',
        }
      }
    },
    async check(ctx, data) {
      const answers = parse(ctx, data)
      const malformed = answers
        .filter((a) => !grade(bank.keys[a.id], a.value).valid)
        .map((a) => displayId(a.id))
      return {
        valid: !malformed.length,
        count: answers.length,
        invalidFormat: malformed,
        formatOnly: true,
      }
    },
    async test(ctx, data) {
      const answers = parse(ctx, data)
      if (existsSync(lock(ctx))) throw new Problem('本题组已交卷，不能更换答案', 409)
      writeFileSync(lock(ctx), await sha(data), { flag: 'wx', mode: 0o600 })
      const results = answers.map(({ id, type, value }) => ({
        id: displayId(id),
        type,
        ...grade(bank.keys[id], value),
      }))
      const correct = results.filter((r) => r.correct).length
      const total = results.length
      ctx.progress(total, total)
      return {
        eligible: true,
        summary:
          '答对 ' + correct + ' / ' + total + ' 题 · ' + ((100 * correct) / total).toFixed(1) + '%',
        details: { protocol, bank: dataset.hash, correct, total, results },
        rows: results.map((r) => ({
          题号: r.id,
          题型:
            (
              {
                composite: '综合三问',
                text: '简答',
                choice: '选择',
                binary: '判断',
                reconstruct: '重建',
              } as Record<string, string>
            )[r.type] ?? r.type,
          判定: r.correct ? '正确' : r.valid ? '错误' : '格式无效',
          ...(r.parts && {
            分项: Object.values(r.parts).filter(Boolean).length + '/3',
            误选: r.difference ?? '—',
          }),
          ...(results.some((answer) => answer.type === 'reconstruct')
            ? { IoU: r.iou?.toFixed(3) ?? '—' }
            : {}),
        })),
      }
    },
  }
}
export function loadMR(root: string, id: (typeof mrbenchProjects)[number]['id'] = 'mrbench') {
  const read = (file: string) => JSON.parse(readFileSync(join(root, file), 'utf8'))
  const dataset: Dataset | undefined = read('catalog.json').benchmarks.find(
    (d: Dataset) => d.id === id,
  )
  ensure(dataset?.suites.length, '缺少 MRBench 题组')
  const bank: Bank = {
    questions: read(id + '/questions.json'),
    keys: read(id + '/scoring.json'),
  }
  const ids = new Set<string>()
  for (const q of bank.questions) {
    ensure(
      /^[a-zA-Z0-9_-]+$/.test(q.id) &&
        !ids.has(q.id) &&
        bank.keys[q.id] &&
        (q.modality === 'dsl'
          ? (id === projectionInfo.id || id === structureInfo.id) && !q.image && !q.imageHash
          : q.imageHash &&
            q.image === 'images/' + q.id + '.png' &&
            statSync(join(root, id, q.image)).isFile()),
      'MRBench 题目资料不完整',
    )
    ids.add(q.id)
  }
  for (const suite of dataset.suites)
    ensure(suite.ids.length && suite.ids.every((id) => ids.has(id)), 'MRBench 题组资料不完整')
  // 题图仅在下载时读取并核对摘要。
  return mrbench(dataset, bank, (q) => readFileSync(join(root, id, q.image!)))
}
