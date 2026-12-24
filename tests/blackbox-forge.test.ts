import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { loadBlackbox } from '../packages/cli/blackbox.ts'
import { root as repoRoot } from '../packages/cli/build.ts'
import { forgeExampleBatch } from '../packages/engine/blackbox/forge.ts'
import { isSameAuthor } from '../packages/engine/blackbox/puzzles.ts'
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

test('BlackBox 工坊完整 5 步流水线：出题校验 → 人工初审 → 盲写复现 → 不限次自测 → 收录落盘', async () => {
  const work = mkdtempSync(join(tmpdir(), 'llmbench-forge-'))
  const fakeRepo = join(work, 'repo')
  mkdirSync(join(fakeRepo, 'content/benchmarks/blackbox/puzzles'), { recursive: true })
  symlinkSync(join(repoRoot, 'packages'), join(fakeRepo, 'packages'))

  const app = await serve(
    join(work, 'bench'),
    0,
    [blackboxAuthor, blackboxReimpl, blackboxSelftest],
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
      ['blackbox-author'],
    )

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

    const guide = await (await fetch(authorBase + '/guide')).text()
    assert.match(guide, /盲写复现/)
    const catalog = (await (await fetch(authorBase + '/catalog')).json()) as { id: string }[]
    assert.ok(catalog.length >= 24)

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
    const reimplBase = reimplSession.taskUrl.replace(/\/task$/, '')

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
    const buggyResults = (buggyReport.details as { results: { exact: boolean; counterexamples: unknown[] }[] }).results
    assert.equal(buggyResults[0].exact, false)
    assert.ok(buggyResults[0].counterexamples.length > 0)

    // Now submit exact reimpl and freeze
    const exactTest = (await (
      await fetch(reimplBase + '/test', {
        method: 'POST',
        body: JSON.stringify({ 'mirror-steps': batch[0].solve }),
      })
    ).json()) as { testId: string }
    const exactReport = await pollDone(reimplBase, exactTest.testId)
    assert.equal(exactReport.status, 'completed')
    assert.equal(exactReport.eligible, true)
    const exactResults = (exactReport.details as { results: { exact: boolean; matched: number; total: number }[] }).results
    assert.equal(exactResults[0].exact, true)
    assert.ok(exactResults[0].total >= 100)
    assert.equal(exactResults[0].matched, exactResults[0].total)
    await fetch(reimplBase + '/submit', {
      method: 'POST',
      body: JSON.stringify({ testId: exactTest.testId }),
    })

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

    const qs = (await (await fetch(selfBase + '/questions')).json()) as {
      unlimited: boolean
      puzzles: Record<string, unknown>[]
    }
    assert.equal(qs.unlimited, true)
    assert.equal('rule' in qs.puzzles[0], false)
    assert.equal('solve' in qs.puzzles[0], false)

    // Make 3 queries (including one of the default tests to verify replacement)
    for (const inp of [
      [1, 2],
      [2, 1],
      [4, 2, 5, 1],
    ]) {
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

    const admitRes = await fetch(`${app.origin}/admin/sessions/${authorSession.id}/forge/admit`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        slugs: ['mirror-steps'],
        model: 'gemini-2.5-pro',
        date: '2026-12-24',
        rebuild: false,
      }),
    })
    assert.equal(admitRes.status, 201)
    const admitted = (await admitRes.json()) as {
      admitted: { id: string; file: string; slug: string }[]
    }
    assert.equal(admitted.admitted.length, 1)
    assert.equal(admitted.admitted[0].file, '001-mirror-steps.ts')

    const generatedFile = join(fakeRepo, 'content/benchmarks/blackbox/puzzles/001-mirror-steps.ts')
    assert.equal(existsSync(generatedFile), true)
    const src = readFileSync(generatedFile, 'utf8')
    assert.match(src, /"model":"gemini-2.5-pro"/)

    // Verify loadBlackbox loads the newly generated puzzle cleanly with author & tags!
    const loaded = await loadBlackbox(join(fakeRepo, 'content/benchmarks/blackbox/puzzles'))
    assert.equal(loaded.puzzles.length, 1)
    assert.equal(loaded.puzzles[0].title, '对称步数')
    assert.equal(loaded.puzzles[0].author?.model, 'gemini-2.5-pro')
    assert.equal(loaded.puzzles[0].author?.selfTest?.queries, 3)
    assert.equal(loaded.puzzles[0].author?.selfTest?.solved, true)
    assert.deepEqual(loaded.puzzles[0].tags, ['auto-generate', 'process', 'variant'])
    // Author must NEVER leak into prompt!
    assert.equal(loaded.bank.questions[0].prompt.includes('gemini-2.5-pro'), false)
  } finally {
    await app.close()
    rmSync(work, { recursive: true, force: true })
  }
})
