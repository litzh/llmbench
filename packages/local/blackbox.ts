import { createHash } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { loadBlackbox } from '@llmbench/publishing/blackbox'
import {
  advance,
  count,
  decode,
  fresh,
  hiddenFor,
  needsQuery,
  testsFor,
  type Session,
} from '@llmbench/blackbox/protocol'
import { hint, puzzleScopes, question, type Puzzle } from '@llmbench/blackbox/puzzles'
import { selectionVersion } from '@llmbench/blackbox/version'
import { gradeProgram } from './blackbox-judge.ts'
import { Problem, type Context, type Project } from '@llmbench/engine/project'

const protocol = 'blackbox-agent-1'

interface State {
  versions: Record<string, string>
  trials: Record<string, Session>
  locked?: string
  scored?: boolean
}

// Never spread the private session: its issued paper includes hidden examples.
function visible(p: Puzzle, trial: Session) {
  return {
    id: p.id,
    sealed: trial.sealed,
    remaining: trial.sealed ? 0 : p.limit - trial.log.length,
    tests: trial.paper?.tests,
  }
}

function parse(data: Buffer) {
  try {
    const value = JSON.parse(data.toString())
    if (value && typeof value === 'object' && !Array.isArray(value))
      return value as Record<string, unknown>
  } catch {}
  throw new Problem('需要 JSON 对象')
}

function submissions(list: Puzzle[], data: Buffer) {
  const value = parse(data)
  if (Object.keys(value).length !== list.length || list.some((p) => !Object.hasOwn(value, p.id)))
    throw new Problem('需要用题号作为键，一次提交本会话所有题目')
  return list.map((p) => {
    try {
      return decode(p, JSON.stringify(value[p.id]))
    } catch {
      throw new Problem(p.id + ' 交卷格式无效，请检查 answers 数量、rule 和 solution')
    }
  })
}

export function createBlackboxProject(catalog: Awaited<ReturnType<typeof loadBlackbox>>): Project {
  const { puzzleHashes } = catalog
  if (!catalog.puzzles.length) throw new Problem('黑盒题库为空', 503)
  const scopes = puzzleScopes(catalog.puzzles)
  function open(ctx: Context) {
    const scope = scopes.find((s) => s.id === (ctx.option || 'all'))
    if (!scope) throw new Problem('未知黑盒题号')
    const current = scope.puzzles
    const path = join(ctx.dir, 'blackbox.json')
    const state: State = existsSync(path)
      ? JSON.parse(readFileSync(path, 'utf8'))
      : {
          versions: Object.fromEntries(current.map((p) => [p.id, puzzleHashes[p.id]])),
          trials: Object.fromEntries(current.map((p) => [p.id, fresh()])),
        }
    // A newly admitted puzzle must not change a test already in progress.
    const list = current.filter((p) => Object.hasOwn(state.versions, p.id))
    if (
      Object.keys(state.versions).length !== list.length ||
      list.some((p) => state.versions[p.id] !== puzzleHashes[p.id])
    )
      throw new Problem('黑盒题目版本已变化，请新建会话', 409)
    function save() {
      writeFileSync(path + '.tmp', JSON.stringify(state), { mode: 0o600 })
      renameSync(path + '.tmp', path)
    }
    // Pin the puzzle definitions the first time a prompt or question is fetched.
    if (!existsSync(path)) save()
    return { list, state, save }
  }

  const blackbox: Project = {
    id: 'blackbox',
    title: 'BlackBox 黑盒解谜',
    filename: 'answers.json',
    options: scopes.map(({ id, title }) => ({ id, title })),
    task(ctx) {
      const { list } = open(ctx)
      const first = list[0]
      const tool = list.find((p) => p.group === 'tool')
      return `# BlackBox 黑盒解谜 · 自主答题

本会话包含 ${list.map((p) => p.id).join('、')}。协议 ${protocol}，与网页在线模型实验分开记录。每题独立探索一个确定性函数 F。${hint}
${tool ? tool.id + ' 是工具测试题，至少调用一次 /query 后才能领卷。批量测试时该题单独计分。\n' : ''}
1. 读取 /questions 获取所选题目的说明、免费样例、输入格式、查询记录和剩余额度。
2. 每次向 /query 提交一个题号和一个合法输入。下方查询仅作示例，实际执行会扣除一次额度，重复查询同样计次。
3. 准备作答时向 /paper 提交题号，永久关闭该题查询并领取 4 个新输入。额度用完会自动领卷。可重新读取 /questions 查看已领取的试卷。试卷和程序复测排除样例及已查询输入。
4. 所有题都领卷后，把每题的 4 个预测按试卷顺序放入 answers，保持 JSON 类型。rule 写简短的规律说明。solution 填写同步 JavaScript 函数 function solve(input) { ... }，返回单个输出。程序在 QuickJS 中另测 64 个输入，每题 8 MiB、1 秒，无网络或外部库。

\`\`\`sh
curl -fsS "$BASE/questions"
test -e answers.json || curl -fsS "$BASE/example" -o answers.json
# 查询示例，每次扣除 1 次额度
# curl -sS -d '${JSON.stringify({ id: first.id, input: first.initial })}' "$BASE/query"
# 确认该题无需再查询后，单独执行领卷命令
# curl -sS -d '{"id":"${first.id}"}' "$BASE/paper"
\`\`\`

answers.json 按题号组织。以下只展示第一题的结构，请替换示例值并补齐所选题目。

\`\`\`json
{"${first.id}":{"answers":[null,null,null,null],"rule":"规律说明","solution":"function solve(input){return null}"}}
\`\`\`

/check 仅检查文件格式，允许反复调用。/test 是一次性判卷，格式正确且已全部领卷后立即锁定整份答案。失败重试仅限基础设施异常且原文完全一致。请先核对文件，再判卷并冻结该次结果。

\`\`\`sh
curl -sS --data-binary @answers.json "$BASE/check"
curl -sS --data-binary @answers.json "$BASE/test"
\`\`\`\n`
    },
    status(ctx) {
      const { list, state } = open(ctx)
      return {
        protocol,
        locked: !!state.locked,
        scored: !!state.scored,
        questions: list.map((p) => visible(p, state.trials[p.id])),
      }
    },
    async route(ctx, method, path, _query, data) {
      if (method === 'GET' && path === '/rules') return { body: blackbox.task(ctx) }
      const { list, state, save } = open(ctx)
      if (method === 'GET' && path === '/example') {
        const template = Object.fromEntries(
          list.map((p) => [p.id, { answers: p.tests.map(() => null), rule: '', solution: '' }]),
        )
        return { body: template }
      }
      if (method === 'GET' && path === '/questions') {
        return {
          body: list.map((p) => ({
            ...visible(p, state.trials[p.id]),
            title: p.title,
            prompt: question(p),
            parameters: p.parameters,
            limit: p.limit,
            log: state.trials[p.id].log,
          })),
        }
      }
      if (method !== 'POST' || (path !== '/query' && path !== '/paper')) return
      if (state.locked) throw new Problem('已经交卷，不能再查询或领卷', 409)
      if (data.length > 4096) throw new Problem('查询请求过大', 413)
      const args = parse(data)
      const p = list.find((p) => p.id === args.id)
      if (!p) throw new Problem('题号不在本会话内')
      const query = path === '/query'
      if (Object.keys(args).length !== (query ? 2 : 1) || Object.hasOwn(args, 'input') !== query)
        throw new Problem(query ? '需要 id、input 两个字段' : '仅需 id 字段')
      if (state.trials[p.id].sealed) throw new Problem('本题已领卷，请查看 /questions', 409)
      if (!query && needsQuery(p, state.trials[p.id]))
        throw new Problem('工具测试题请先调用一次 /query 再领卷')
      let trial: Session
      try {
        trial = advance(
          p,
          state.trials[p.id],
          query ? { name: 'query', input: args.input } : { name: 'get_tests' },
        )
      } catch {
        throw new Problem('输入无效。' + p.description)
      }
      state.trials[p.id] = trial
      save()
      return {
        body: { ...visible(p, trial), ...(query ? { output: trial.log.at(-1)!.output } : {}) },
      }
    },
    async check(ctx, data) {
      const { list, state } = open(ctx)
      submissions(list, data)
      return {
        ok: true,
        formatOnly: true,
        locked: !!state.locked,
        unsealed: list.filter((p) => !state.trials[p.id].sealed).map((p) => p.id),
      }
    },
    async test(ctx, data) {
      const { list, state, save } = open(ctx)
      const fingerprint = createHash('sha256').update(data).digest('hex')
      if (state.scored || (state.locked && state.locked !== fingerprint))
        throw new Problem('试卷已锁定，不可重复作答', 409)
      if (list.some((p) => !state.trials[p.id].sealed))
        throw new Problem('请先领取本次所有题目的试卷', 409)
      const answers = submissions(list, data)
      // Persist the commitment before evaluating any submitted code. On worker
      // failure, only the identical file can be retried, including after restart.
      state.locked = fingerprint
      save()
      const rows = []
      const scored = list.filter((p) => list.length === 1 || p.group !== 'tool')
      let predictions = 0,
        programs = 0
      ctx.progress(0, list.length)
      for (const [i, p] of list.entries()) {
        ctx.signal.throwIfAborted()
        const trial = state.trials[p.id]
        const tests = testsFor(p, trial)
        const hidden = hiddenFor(p, trial)
        const solved = count(tests, answers[i].answers)
        const code = await gradeProgram(ctx, answers[i].solution, hidden)
        if (scored.includes(p)) {
          if (solved === tests.length) predictions++
          if (code.passed === hidden.length) programs++
        }
        rows.push({
          题号: p.id,
          题目: p.group === 'tool' ? p.title + '（工具测试）' : p.title,
          查询: trial.log.length,
          预测: solved + '/' + tests.length,
          复测: code.passed + '/' + hidden.length,
          说明: code.error ?? '',
        })
        ctx.progress(i + 1, list.length)
      }
      const version = await selectionVersion(
        list.map((p) => p.id),
        puzzleHashes,
      )
      const details = { protocol, ...version, predictions, programs, scored: scored.length }
      const trials = list.map((p) => ({
        ...visible(p, state.trials[p.id]),
        log: state.trials[p.id].log,
      }))
      writeFileSync(
        join(ctx.work, 'record.json'),
        JSON.stringify({ ...details, rows, trials }, null, 2) + '\n',
        { mode: 0o600 },
      )
      state.scored = true
      save()
      return {
        summary:
          '预测全对 ' +
          predictions +
          '/' +
          scored.length +
          ' 题 · 程序全过 ' +
          programs +
          '/' +
          scored.length +
          ' 题' +
          (scored.length < list.length ? ' · 工具测试单独计分' : ''),
        eligible: true,
        details,
        rows,
        artifacts: ['record.json'],
      }
    },
  }
  return blackbox
}
