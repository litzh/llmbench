import assert from 'node:assert/strict'
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import test from 'node:test'
import { unzipSync } from 'fflate'
import { loadBlackbox } from '../packages/cli/blackbox.ts'
import { root as repoRoot, withBuildLock } from '../packages/cli/build.ts'
import { forgeExampleBatch } from '../packages/engine/blackbox/forge.ts'
import { isSameAuthor, puzzleScopes } from '../packages/engine/blackbox/puzzles.ts'
import { runPuzzle } from '../packages/engine/blackbox/protocol.ts'
import { optionsSchema } from '../packages/engine/types.ts'
import { blackbox, updateBlackboxCatalog } from '../packages/engine/local/blackbox.ts'
import {
  blackboxAuthor,
  blackboxReimpl,
  blackboxSelftest,
} from '../packages/engine/local/blackbox-forge.ts'
import { serve } from '../packages/engine/local/server.ts'

async function pollDone(base: string, testId: string) {
  for (let i = 0; i < 120; i++) {
    const res = await fetch(`${base}/results/${testId}`)
    assert.equal(res.status, 200)
    const report = (await res.json()) as {
      status: string
      eligible: boolean
      error?: string
      summary?: string
      details?: Record<string, unknown>
    }
    if (report.status === 'completed' || report.status === 'failed') return report
    await new Promise((r) => setTimeout(r, 80))
  }
  throw Error('轮询测试结果超时')
}

test('isSameAuthor 忽略厂商前缀与大小写差异', () => {
  assert.equal(isSameAuthor('gemini-2.5-pro', 'google/Gemini-2.5-Pro'), true)
  assert.equal(isSameAuthor('claude-sonnet-4', 'anthropic/claude_sonnet_4'), true)
  assert.equal(isSameAuthor('gemini-2.5-pro', 'gpt-5'), false)
  assert.equal(isSameAuthor(undefined, 'gpt-5'), false)
})

test('自测按内容去重，最后的额度足以补齐最低查询数', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'llmbench-selftest-inputs-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const ctx = {
    dir,
    base: '',
    mode: 'local' as const,
    option: '',
    signal: new AbortController().signal,
  }
  const sample = { input: { a: 1, b: 2 }, output: 3 }
  const spec = {
    slug: 'pair',
    title: '一对数字',
    kind: 'json',
    examples: [sample],
    validate: 'function validate(x) { return Number.isInteger(x.a) && Number.isInteger(x.b) }',
    solve: 'function solve(x) { return x.a + x.b }',
    tests: [4, 5, 6, 7].map((a) => ({ input: { a, b: 1 }, output: a + 1 })),
    hidden: [],
    reserve: [],
  }
  writeFileSync(join(dir, 'selftest-spec.json'), JSON.stringify([spec]))
  const log = Array(57).fill(sample)
  writeFileSync(
    join(dir, 'selftest-state.json'),
    JSON.stringify({ trials: { pair: { log, sealed: false } } }),
  )
  const call = (input?: object) =>
    blackboxSelftest.route!(
      ctx,
      'POST',
      input ? '/query' : '/paper',
      new URLSearchParams(),
      Buffer.from(JSON.stringify({ id: 'pair', input })),
    )
  await assert.rejects(call({ b: 2, a: 1 }), /剩余额度/)
  await assert.rejects(call({ a: 3 }), /输入/)
  await call({ a: 3, b: 1 })
  await assert.rejects(call({ b: 1, a: 3 }), /剩余额度/)
  await call({ a: 2, b: 1 })
  await assert.rejects(call(), /还需 1 个/)
  await call({ a: 1, b: 1 })
  await assert.rejects(call({ a: 0, b: 1 }), /上限/)
  const paper = (await call())!.body
  assert.deepEqual(paper, { id: 'pair', used: 60, tests: spec.tests.map((t) => t.input) })
  assert.deepEqual((await call())!.body, paper)
})

test('BlackBox 工坊完整 5 步流水线：出题校验 → 人工初审 → 盲写复现 → 新上下文自测 → 收录落盘', async () => {
  const work = mkdtempSync(join(tmpdir(), 'llmbench-forge-'))
  const fakeRepo = join(work, 'repo')
  const folder = join(fakeRepo, 'content/benchmarks/blackbox/puzzles')
  for (const name of ['content/benchmarks/blackbox', 'content/topics']) {
    cpSync(join(repoRoot, name), join(fakeRepo, name), { recursive: true })
  }
  symlinkSync(join(repoRoot, 'packages'), join(fakeRepo, 'packages'))
  const before = await loadBlackbox(folder)

  const app = await serve(
    join(work, 'bench'),
    0,
    [blackboxAuthor, blackboxReimpl, blackboxSelftest, blackbox],
    'local',
    fakeRepo,
  )
  const adminHeaders = {
    Authorization: 'Bearer ' + app.db.admin,
    'Content-Type': 'application/json',
  }

  try {
    // 1. Create Step 1 authoring session & check /admin/projects hides internal child projects
    const projRes = await fetch(app.origin + '/admin/projects', { headers: adminHeaders })
    const projData = (await projRes.json()) as { projects: { id: string }[] }
    assert.deepEqual(
      projData.projects.map((p) => p.id),
      ['blackbox-author', 'blackbox'],
    )
    const liveQuestions = (id: string) => {
      const session = app.db.sessions.find((s) => s.meta.id === id)!
      const status = blackbox.status!(app.db.context(session)) as { questions: { id: string }[] }
      return status.questions
    }
    const priorSession = app.db.create('收录前', 'blackbox', 'all')
    assert.equal(liveQuestions(priorSession.meta.id).length, before.puzzles.length)

    const createRes = await fetch(app.origin + '/admin/sessions', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: 'Gemini 出题批次',
        project: 'blackbox-author',
        option: 'batch-10',
        model: 'gemini-2.5-pro',
        effort: 'high',
      }),
    })
    assert.equal(createRes.status, 201)
    const authorSession = (await createRes.json()) as { id: string; taskUrl: string }
    const authorBase = authorSession.taskUrl.replace(/\/task$/, '')
    const forge = (action: string, payload: object) =>
      fetch(`${app.origin}/admin/sessions/${authorSession.id}/forge/${action}`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify(payload),
      })
    const slug = 'mirror-steps'
    const selection = { slugs: [slug], model: 'gemini-2.5-pro', date: '2026-12-24' }
    const nextId = Number(before.puzzles.at(-1)!.id) + 1
    const generatedFile = join(folder, String(nextId).padStart(3, '0') + '-' + slug + '.ts')
    const reviewFile = join(app.db.root, authorSession.id, 'forge-review.json')
    const exported = async () => {
      const res = await forge('export', selection)
      assert.equal(res.status, 200)
      assert.equal(res.headers.get('content-type'), 'application/zip')
      assert.equal(
        res.headers.get('content-disposition'),
        'attachment; filename="blackbox-puzzles-' + authorSession.id + '.zip"',
      )
      const files = unzipSync(new Uint8Array(await res.arrayBuffer()))
      assert.deepEqual(Object.keys(files), [basename(generatedFile)])
      return Buffer.from(files[basename(generatedFile)]).toString()
    }

    const guide = await (await fetch(authorBase + '/guide')).text()
    assert.match(guide, /盲写复现/)
    const catalog = (await (await fetch(authorBase + '/catalog')).json()) as { id: string }[]
    assert.equal(catalog.length, before.puzzles.length)

    // Reject unsafe source (Math.random)
    const badBatch = forgeExampleBatch()
    badBatch[0].generate = 'function generate() { return [Math.floor(Math.random() * 9) + 1, 1] }'
    const badCheck = await fetch(authorBase + '/check', {
      method: 'POST',
      body: JSON.stringify(badBatch),
    })
    assert.equal(badCheck.status, 422)

    // Valid example batch passes /check, /test (QuickJS), and /submit
    const batch = forgeExampleBatch()
    batch[0].kind = 'json'
    const okCheck = await fetch(authorBase + '/check', {
      method: 'POST',
      body: JSON.stringify(batch),
    })
    assert.equal(okCheck.status, 200)

    const testRes = await fetch(authorBase + '/test', {
      method: 'POST',
      body: JSON.stringify(batch),
    })
    assert.equal(testRes.status, 202)
    const queued = (await testRes.json()) as { testId: string }
    const report = await pollDone(authorBase, queued.testId)
    assert.equal(report.status, 'completed', report.error)
    assert.equal(report.eligible, true)

    const freezeRes = await fetch(authorBase + '/submit', {
      method: 'POST',
      body: JSON.stringify({ testId: queued.testId }),
    })
    assert.equal(freezeRes.status, 201)

    // 2. Step 2: Human review in dashboard
    const dash1 = (await (
      await fetch(`${app.origin}/admin/sessions/${authorSession.id}/forge`, {
        headers: adminHeaders,
      })
    ).json()) as {
      puzzles: { slug: string; review: { decision: string }; metrics: { uniqueOutputs: number } }[]
    }
    assert.equal(dash1.puzzles.length, 1)
    assert.equal(dash1.puzzles[0].slug, 'mirror-steps')
    assert.equal(dash1.puzzles[0].review.decision, 'pending')
    assert.ok(dash1.puzzles[0].metrics.uniqueOutputs >= 3)
    const unauthorized = await fetch(
      app.origin + '/admin/sessions/' + authorSession.id + '/forge/export',
      {
        method: 'POST',
        body: JSON.stringify(selection),
      },
    )
    assert.equal(unauthorized.status, 401)
    assert.equal((await forge('export', selection)).status, 409)
    assert.equal(existsSync(reviewFile), false)
    assert.equal((await forge('reimpl', selection)).status, 409)
    assert.equal((await forge('selftest', selection)).status, 409)

    const revRes = await fetch(`${app.origin}/admin/sessions/${authorSession.id}/forge/review`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        items: [
          {
            slug: 'mirror-steps',
            decision: 'approved',
            limit: 11,
            tags: ['process', 'variant'],
          },
        ],
      }),
    })
    assert.equal(revRes.status, 200)
    assert.equal((await forge('export', selection)).status, 409)
    assert.equal((await forge('selftest', selection)).status, 409)
    assert.equal((await forge('admit', selection)).status, 409)
    assert.equal((await forge('reimpl', { slugs: [slug, slug] })).status, 400)

    // 3. Step 3: Blind re-implementation child session
    const reimplCreate = await fetch(
      `${app.origin}/admin/sessions/${authorSession.id}/forge/reimpl`,
      {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ model: 'gemini-2.5-pro' }),
      },
    )
    assert.equal(reimplCreate.status, 201)
    const reimplSession = (await reimplCreate.json()) as { id: string; taskUrl: string }
    let reimplBase = reimplSession.taskUrl.replace(/\/task$/, '')

    // /specs must NOT expose original code or hidden tests
    const specs = (await (await fetch(reimplBase + '/specs')).json()) as Record<string, unknown>[]
    assert.equal(specs.length, 1)
    assert.equal(specs[0].slug, 'mirror-steps')
    assert.equal('solve' in specs[0], false)
    assert.equal('validate' in specs[0], false)
    assert.equal('verifyCases' in specs[0], false)

    // First test a buggy reimpl -> catches counterexamples
    const buggyTest = (await (
      await fetch(reimplBase + '/test', {
        method: 'POST',
        body: JSON.stringify({ 'mirror-steps': 'function solve(x) { return x.map(() => 0) }' }),
      })
    ).json()) as { testId: string }
    const buggyReport = await pollDone(reimplBase, buggyTest.testId)
    assert.equal(buggyReport.status, 'completed')
    const buggyResults = (
      buggyReport.details as { results: { exact: boolean; counterexamples: unknown[] }[] }
    ).results
    assert.equal(buggyResults[0].exact, false)
    assert.ok(buggyResults[0].counterexamples.length > 0)
    await fetch(reimplBase + '/submit', {
      method: 'POST',
      body: JSON.stringify({ testId: buggyTest.testId }),
    })
    assert.equal((await forge('export', selection)).status, 409)
    assert.equal((await forge('selftest', selection)).status, 409)
    assert.equal((await forge('preview', selection)).status, 409)

    // Now submit exact reimpl and freeze
    const retry = await (await forge('reimpl', selection)).json()
    reimplBase = retry.taskUrl.replace(/\/task$/, '')
    const exactTest = (await (
      await fetch(reimplBase + '/test', {
        method: 'POST',
        body: JSON.stringify({ 'mirror-steps': batch[0].solve }),
      })
    ).json()) as { testId: string }
    const exactReport = await pollDone(reimplBase, exactTest.testId)
    assert.equal(exactReport.status, 'completed')
    assert.equal(exactReport.eligible, true)
    const exactResults = (
      exactReport.details as { results: { exact: boolean; matched: number; total: number }[] }
    ).results
    assert.equal(exactResults[0].exact, true)
    assert.ok(exactResults[0].total >= 100)
    assert.equal(exactResults[0].matched, exactResults[0].total)
    assert.equal((await forge('export', selection)).status, 409)
    assert.equal((await forge('selftest', selection)).status, 409)
    await fetch(reimplBase + '/submit', {
      method: 'POST',
      body: JSON.stringify({ testId: exactTest.testId }),
    })

    // A frozen match allows a read-only draft, never a shortcut to admission.
    const reviewBefore = readFileSync(reviewFile)
    const draft = await exported()
    assert.ok(draft.includes('盲写复现 ' + exactResults[0].total + '/' + exactResults[0].total))
    assert.match(draft, /待自测/)
    assert.doesNotMatch(draft, /selfTest/)
    assert.match(draft, /"model":"gemini-2.5-pro"/)
    assert.match(draft, /limit: 11,/)
    assert.match(draft, /tags: \["auto-generate","process","variant"\]/)
    assert.equal((await forge('export', { slugs: [] })).status, 400)
    assert.equal((await forge('export', { slugs: [slug, slug] })).status, 400)
    assert.equal((await forge('export', { ...selection, tool: 'x'.repeat(81) })).status, 400)
    assert.equal((await forge('preview', selection)).status, 409)
    assert.equal((await forge('admit', selection)).status, 409)
    assert.deepEqual(readFileSync(reviewFile), reviewBefore)
    assert.equal(existsSync(generatedFile), false)
    // Simulate copying the trusted example into the puzzle directory by hand.
    writeFileSync(generatedFile, draft, { flag: 'wx' })
    const manual = (await loadBlackbox(folder)).puzzles.at(-1)!
    assert.equal(manual.file, basename(generatedFile))
    assert.equal(manual.title, batch[0].title)
    assert.equal(manual.limit, 11)
    assert.equal(manual.author?.model, selection.model)
    assert.equal(manual.author?.selfTest, undefined)
    assert.equal((await forge('export', selection)).status, 409)
    assert.equal(readFileSync(generatedFile, 'utf8'), draft)
    rmSync(generatedFile)

    // 4. Each independent self-test needs at least three new inputs per puzzle.
    const post = (base: string, path: string, payload: object) =>
      fetch(base + path, { method: 'POST', body: JSON.stringify(payload) })
    const query = (base: string, input: unknown, prediction?: unknown) =>
      post(base, '/query', { id: slug, input, prediction })
    const getPaper = (base: string) => post(base, '/paper', { id: slug })
    const selfCreate = await fetch(
      `${app.origin}/admin/sessions/${authorSession.id}/forge/selftest`,
      {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ model: 'gemini-2.5-pro' }),
      },
    )
    assert.equal(selfCreate.status, 201)
    const selfSession = (await selfCreate.json()) as { id: string; taskUrl: string }
    const selfBase = selfSession.taskUrl.replace(/\/task$/, '')
    const selfDir = join(app.db.root, selfSession.id)
    const [spec] = JSON.parse(readFileSync(join(selfDir, 'selftest-spec.json'), 'utf8'))
    assert.equal(spec.reimplSessionId, retry.id)
    assert.equal((await forge('admit', selection)).status, 409)

    const qs = (await (await fetch(selfBase + '/questions')).json()) as {
      unlimited: boolean
      minDistinctInputs: number
      maxQueries: number
      puzzles: Record<string, unknown>[]
    }
    assert.equal(qs.unlimited, false)
    assert.equal(qs.minDistinctInputs, 3)
    assert.equal(qs.maxQueries, 60)
    assert.equal('rule' in qs.puzzles[0], false)
    assert.equal('solve' in qs.puzzles[0], false)

    const task = await (await fetch(selfSession.taskUrl)).text()
    for (const prompt of [task, String(qs.puzzles[0].prompt)]) {
      assert.match(prompt, /至少查询 3 个/)
      assert.match(prompt, /不影响得分/)
      assert.match(prompt, /一次性判卷/)
      assert.match(prompt, /prediction/)
      assert.doesNotMatch(prompt, /尽量少查|最少的|再发起下一次/)
    }
    assert.equal((await getPaper(selfBase)).status, 409)
    assert.equal((await query(selfBase, 'invalid')).status, 400)
    // Include an official test, a hidden test and a reserve to check both pools.
    const explore = await (await query(selfBase, spec.hidden[0].input)).json()
    assert.equal(explore.fresh, true)
    assert.equal(explore.matched, undefined)
    const miss = await (await query(selfBase, spec.reserve[0].input, [])).json()
    assert.equal(miss.matched, false)
    assert.equal((await getPaper(selfBase)).status, 409)
    const hit = await (await query(selfBase, spec.tests[0].input, spec.tests[0].output)).json()
    assert.equal(hit.matched, true)
    const stats = { distinct: 3, exploration: 1, verification: 2, matched: 1 }
    assert.deepEqual(hit.stats, stats)
    for (const path of ['/status', '/questions']) {
      const view = await (await fetch(selfBase + path)).json()
      assert.deepEqual(view.puzzles[0].stats, stats)
      assert.equal(view.puzzles[0].sealed, false)
    }

    const paperRes = await fetch(selfBase + '/paper', {
      method: 'POST',
      body: JSON.stringify({ id: 'mirror-steps' }),
    })
    assert.equal(paperRes.status, 200)
    const paper = (await paperRes.json()) as { used: number; tests: number[][] }
    assert.equal(paper.used, 3)
    assert.equal(paper.tests.length, 4)
    assert.equal((await query(selfBase, [1, 2])).status, 409)
    const state = JSON.parse(readFileSync(join(selfDir, 'selftest-state.json'), 'utf8'))
    const issued = state.trials[slug].paper
    const inputs = new Set([...issued.tests, ...issued.hidden].map((e) => JSON.stringify(e.input)))
    assert.equal(inputs.size, 68)
    for (const { input } of state.trials[slug].log) assert.ok(!inputs.has(JSON.stringify(input)))
    // Queried input [4,2,5,1] should have been replaced!
    assert.equal(
      paper.tests.some((t) => JSON.stringify(t) === '[4,2,5,1]'),
      false,
    )

    // Compute exact answers for the issued paper
    const solveLocal = (x: number[]) =>
      x.map((v, i) => {
        let l = 0,
          r = 0
        for (let j = 0; j < i; j++) if (x[j] > v) l++
        for (let j = i + 1; j < x.length; j++) if (x[j] < v) r++
        return l + r
      })
    const answersPayload = {
      'mirror-steps': {
        answers: paper.tests.map(solveLocal),
        rule: batch[0].rule,
        solution: batch[0].solve,
      },
    }
    const selfTestQueued = (await (
      await fetch(selfBase + '/test', {
        method: 'POST',
        body: JSON.stringify(answersPayload),
      })
    ).json()) as { testId: string }
    const selfReport = await pollDone(selfBase, selfTestQueued.testId)
    assert.equal(selfReport.status, 'completed', selfReport.error)
    assert.equal(selfReport.eligible, true)
    const wrong = {
      [slug]: { answers: [0, 0, 0, 0], rule: '未解出', solution: 'function solve(){return 0}' },
    }
    const rejected = await (await post(selfBase, '/test', wrong)).json()
    assert.match((await pollDone(selfBase, rejected.testId)).error!, /不能更换答案/)
    const edit = (patch: object) => forge('review', { items: [{ slug, ...patch }] })
    assert.equal((await edit({ applyLimitFrom: selfSession.id })).status, 409)
    assert.equal(await exported(), draft)
    assert.equal((await forge('preview', selection)).status, 409)
    await fetch(selfBase + '/submit', {
      method: 'POST',
      body: JSON.stringify({ testId: selfTestQueued.testId }),
    })

    // 5. Step 5: Verify aggregated dashboard & admit puzzle into BlackBox puzzles folder
    const dash2 = (await (
      await fetch(`${app.origin}/admin/sessions/${authorSession.id}/forge`, {
        headers: adminHeaders,
      })
    ).json()) as {
      puzzles: {
        slug: string
        reimpl: { exact: boolean } | null
        selftest: {
          solved: boolean
          queries: number
          codePassed: number
          stats: typeof stats
          suggestedLimit: number
          limitReason: string
        } | null
      }[]
    }
    assert.equal(dash2.puzzles[0].reimpl?.exact, true)
    assert.equal(dash2.puzzles[0].selftest?.solved, true)
    assert.equal(dash2.puzzles[0].selftest?.queries, 3)
    assert.equal(dash2.puzzles[0].selftest?.codePassed, 64)
    assert.deepEqual(dash2.puzzles[0].selftest?.stats, stats)
    assert.equal(dash2.puzzles[0].selftest?.suggestedLimit, 10)
    assert.match(dash2.puzzles[0].selftest!.limitReason, /3 次 × 1.5/)

    const preview = async () => {
      const res = await forge('preview', selection)
      assert.equal(res.status, 200)
      const [item] = await res.json()
      return item
    }
    const prior = await preview()
    assert.equal(prior.file, basename(generatedFile))
    assert.equal(await exported(), prior.source)
    assert.match(prior.source, /"selfTest":\{"solved":true,"queries":3,"passed":64\}/)
    assert.match(prior.source, /limit: 11,/)
    assert.equal((await edit({ applyLimitFrom: selfSession.id })).status, 200)
    assert.match(await exported(), /limit: 10,/)

    // Two independent retests, frozen in reverse order. An unfinished retest
    // cannot mask a frozen score, and the last freeze wins even if unsolved.
    const startRetest = async () => {
      const res = await forge('selftest', selection)
      assert.equal(res.status, 201)
      const child = await res.json()
      return { base: child.taskUrl.replace(/\/task$/, ''), id: child.id }
    }
    const earlier = await startRetest()
    const later = await startRetest()
    const retest = async (base: string, solve: boolean) => {
      assert.equal((await getPaper(base)).status, 409)
      const sample = await (await query(base, spec.examples[0].input)).json()
      assert.equal(sample.fresh, false)
      const first = spec.hidden[0].input
      await query(base, first)
      const duplicate = await (await query(base, first)).json()
      assert.equal(duplicate.fresh, false)
      assert.equal(duplicate.used, 3)
      assert.equal(duplicate.stats.distinct, 1)
      assert.equal((await getPaper(base)).status, 409)
      await query(base, spec.hidden[1].input)
      await query(base, spec.hidden[2].input)
      const retestPaper = await (await getPaper(base)).json()
      const input = solve
        ? { [slug]: { ...answersPayload[slug], answers: retestPaper.tests.map(solveLocal) } }
        : wrong
      const { testId } = await (await post(base, '/test', input)).json()
      assert.equal((await pollDone(base, testId)).status, 'completed')
      return testId
    }
    const laterId = await retest(later.base, true)
    assert.equal((await preview()).selftestSessionId, selfSession.id)
    assert.equal((await post(later.base, '/submit', { testId: laterId })).status, 201)
    assert.equal((await preview()).selftestSessionId, later.id)
    assert.equal((await edit({ applyLimitFrom: selfSession.id })).status, 409)
    const earlierId = await retest(earlier.base, false)
    assert.equal((await preview()).selftestSessionId, later.id)
    assert.equal((await post(earlier.base, '/submit', { testId: earlierId })).status, 201)
    assert.equal((await preview()).selftestSessionId, earlier.id)
    const dashboard = app.db.forgeDashboard(
      app.db.sessions.find((s) => s.meta.id === authorSession.id)!,
      app.origin,
    )
    assert.equal(dashboard.selftestSessions.length, 3)
    assert.deepEqual(dashboard.selftestSessions.find((s) => s.id === earlier.id)?.currentTitles, [
      batch[0].title,
    ])
    const latest = dashboard.puzzles[0].selftest!
    assert.equal(latest.solved, false)
    assert.equal(latest.suggestedLimit, undefined)
    assert.match(latest.limitReason!, /人工复核/)
    assert.equal((await edit({ applyLimitFrom: earlier.id })).status, 409)
    assert.match(await exported(), /limit: 10,/)
    // Editing the rule after both freezes invalidates all three earlier approvals.
    const newRule = batch[0].rule + '相等元素不计入。'
    const revised = (await (await edit({ rule: newRule })).json()).puzzles[0]
    assert.equal(revised.review.decision, 'pending')
    assert.equal(revised.reimpl, null)
    assert.equal(revised.selftest, null)
    assert.equal((await edit({ decision: 'approved' })).status, 200)
    assert.equal((await forge('export', selection)).status, 409)
    assert.equal((await forge('selftest', selection)).status, 409)
    assert.equal((await forge('preview', selection)).status, 409)
    const freeze = async (base: string, payload: object) => {
      const { testId } = await (
        await fetch(base + '/test', { method: 'POST', body: JSON.stringify(payload) })
      ).json()
      assert.equal((await pollDone(base, testId)).status, 'completed')
      const res = await fetch(base + '/submit', {
        method: 'POST',
        body: JSON.stringify({ testId }),
      })
      assert.equal(res.status, 201)
    }
    const revisedReimpl = await (await forge('reimpl', selection)).json()
    await freeze(revisedReimpl.taskUrl.replace(/\/task$/, ''), { [slug]: batch[0].solve })
    assert.doesNotMatch(await exported(), /selfTest/)
    assert.equal((await forge('preview', selection)).status, 409)
    // An unsolved self-test can still be frozen. Publish that actual result.
    const revisedTest = await (await forge('selftest', selection)).json()
    const revisedBase = revisedTest.taskUrl.replace(/\/task$/, '')
    for (const { input } of spec.hidden.slice(0, 3))
      assert.equal((await query(revisedBase, input)).status, 200)
    assert.equal((await getPaper(revisedBase)).status, 200)
    await freeze(revisedBase, wrong)
    const first = await preview()
    assert.equal(await exported(), first.source)
    assert.match(first.source, /function solve/)
    assert.match(first.source, /"solved":false/)
    assert.equal(
      (await forge('admit', { ...selection, reviewedSources: { [slug]: prior.sourceSha256 } }))
        .status,
      409,
    )
    assert.equal((await forge('admit', selection)).status, 409)
    const request = { ...selection, reviewedSources: { [slug]: first.sourceSha256 } }
    assert.equal((await forge('admit', { ...request, model: 'changed' })).status, 409)
    assert.equal(existsSync(generatedFile), false)

    await withBuildLock(fakeRepo, async () => {
      assert.equal((await forge('admit', request)).status, 422)
      assert.equal(existsSync(generatedFile), false)
    })
    // Force the build to fail after importing the new module, then retry the same path.
    const topic = 'content/topics/induction.yaml'
    writeFileSync(join(fakeRepo, topic), 'name: ""')
    assert.equal((await forge('admit', request)).status, 422)
    assert.equal(existsSync(generatedFile), false)
    cpSync(join(repoRoot, topic), join(fakeRepo, topic))
    assert.equal((await edit({ tags: ['Invalid'] })).status, 400)
    assert.equal((await edit({ limit: 12 })).status, 200)
    assert.equal((await forge('admit', request)).status, 409)
    const source = await preview()
    assert.equal(await exported(), source.source)
    assert.notEqual(first.sourceSha256, source.sourceSha256)
    assert.equal(existsSync(generatedFile), false)
    const parent = app.db.sessions.find((s) => s.meta.id === authorSession.id)!
    const admit = app.db.admitForgePuzzles(parent, {
      ...selection,
      reviewedSources: { [slug]: source.sourceSha256 },
    })
    assert.throws(() => app.db.saveForgeReview(parent, { items: [{ slug, limit: 5 }] }), /收录期间/)
    const { admitted } = await admit
    assert.equal(admitted.length, 1)
    assert.equal(admitted[0].sourceSha256, source.sourceSha256)
    assert.equal(admitted[0].selftestSessionId, revisedTest.id)
    assert.equal(admitted[0].reimplSessionId, revisedReimpl.id)
    assert.equal(readFileSync(generatedFile, 'utf8'), source.source)
    assert.equal((await forge('export', selection)).status, 409)
    assert.equal((await edit({ limit: 5 })).status, 409)

    // The real catalog plus the admitted puzzle must agree with the browser build.
    const loaded = await loadBlackbox(folder)
    assert.equal(loaded.puzzles.length, before.puzzles.length + 1)
    const created = loaded.puzzles.at(-1)!
    const newSession = app.db.create('收录后', 'blackbox', created.id)
    assert.equal(liveQuestions(newSession.meta.id)[0].id, created.id)
    assert.equal(liveQuestions(priorSession.meta.id).length, before.puzzles.length)
    assert.equal(created.limit, 12)
    assert.equal(created.title, '对称步数')
    assert.equal(created.author?.model, 'gemini-2.5-pro')
    assert.equal(created.rule, newRule)
    assert.equal(created.author?.selfTest?.queries, 3)
    assert.equal(created.author?.selfTest?.solved, false)
    assert.deepEqual(created.tags, ['auto-generate', 'process', 'variant'])
    for (const tag of created.tags) {
      const group = puzzleScopes(loaded.puzzles).find((s) => s.id === 'tag:' + tag)!
      assert.equal(
        group.puzzles.length,
        before.puzzles.filter((p) => p.tags.includes(tag)).length + 1,
      )
      assert.ok(group.puzzles.includes(created))
    }
    const dataPath = join(fakeRepo, 'site/public/data')
    const built = JSON.parse(readFileSync(join(dataPath, 'blackbox/questions.json'), 'utf8'))
    assert.deepEqual(built.at(-1), loaded.bank.questions.at(-1))
    assert.equal(built.at(-1).prompt.includes('gemini-2.5-pro'), false)
    const catalogData = JSON.parse(readFileSync(join(dataPath, 'catalog.json'), 'utf8'))
    assert.deepEqual(catalogData.benchmarks[0].puzzleHashes, loaded.puzzleHashes)
    let schema: any
    await runPuzzle(
      created,
      optionsSchema.parse({ model: 'local' }),
      'http://localhost',
      '',
      new AbortController().signal,
      () => {},
      async (_, init) => {
        schema = JSON.parse(String(init?.body)).tools[0].function.parameters
        return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '' } }] })
      },
    )
    const refs = Array.from(JSON.stringify(schema).matchAll(/"\$ref":"#\/([^"]+)"/g))
    assert.ok(refs.length > 0)
    for (const [, ref] of refs)
      assert.ok(
        ref.split('/').reduce((node, segment) => node?.[segment], schema),
        ref,
      )
  } finally {
    updateBlackboxCatalog(before)
    await app.close()
    rmSync(work, { recursive: true, force: true })
  }
})
