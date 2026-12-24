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

    // 4. Step 4: Unlimited-query new-context self-test child session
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
      maxQueries: number
      puzzles: Record<string, unknown>[]
    }
    assert.equal(qs.unlimited, false)
    assert.equal(qs.maxQueries, 60)
    assert.equal('rule' in qs.puzzles[0], false)
    assert.equal('solve' in qs.puzzles[0], false)

    // Include an official test, a hidden test and a reserve to check both pools.
    for (const inp of [spec.hidden[0].input, spec.reserve[0].input, [4, 2, 5, 1]]) {
      const qRes = await fetch(selfBase + '/query', {
        method: 'POST',
        body: JSON.stringify({ id: 'mirror-steps', input: inp }),
      })
      assert.equal(qRes.status, 200)
    }

    const paperRes = await fetch(selfBase + '/paper', {
      method: 'POST',
      body: JSON.stringify({ id: 'mirror-steps' }),
    })
    assert.equal(paperRes.status, 200)
    const paper = (await paperRes.json()) as { used: number; tests: number[][] }
    assert.equal(paper.used, 3)
    assert.equal(paper.tests.length, 4)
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
        selftest: { solved: boolean; queries: number; codePassed: number } | null
      }[]
    }
    assert.equal(dash2.puzzles[0].reimpl?.exact, true)
    assert.equal(dash2.puzzles[0].selftest?.solved, true)
    assert.equal(dash2.puzzles[0].selftest?.queries, 3)
    assert.equal(dash2.puzzles[0].selftest?.codePassed, 64)

    const preview = async () => {
      const res = await forge('preview', selection)
      assert.equal(res.status, 200)
      const [item] = await res.json()
      return item
    }
    const edit = (patch: object) => forge('review', { items: [{ slug, ...patch }] })
    const prior = await preview()
    assert.equal(prior.file, basename(generatedFile))
    assert.equal(await exported(), prior.source)
    assert.match(prior.source, /"selfTest":\{"solved":true,"queries":3,"passed":64\}/)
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
    await fetch(revisedBase + '/paper', { method: 'POST', body: JSON.stringify({ id: slug }) })
    await freeze(revisedBase, {
      [slug]: { answers: [0, 0, 0, 0], rule: '未解出', solution: 'function solve(){return 0}' },
    })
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
    assert.equal(created.author?.selfTest?.queries, 0)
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
