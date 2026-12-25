import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { loadBlackbox } from '../packages/cli/blackbox.ts'
import { readQuestions } from '../packages/cli/questions.ts'
import { advance, fresh } from '../packages/engine/blackbox/protocol.ts'
import { selectionVersion } from '../packages/engine/blackbox/version.ts'
import { makeProfile } from '../packages/engine/experiments/attempt.ts'
import { computeHarnessFingerprint, presetForTier } from '../packages/engine/harness/index.ts'
import { modelFingerprint } from '../packages/engine/harness/records.ts'
import { previewPaper } from '../packages/engine/questions/blackbox.ts'
import { evaluateQuestion } from '../packages/engine/questions/index.ts'
import { optionsSchema, sha } from '../packages/engine/types.ts'

const baseline = JSON.parse(
  readFileSync(join(import.meta.dirname, 'fixtures/v0.5/config-questions.json'), 'utf8'),
)

test('v0.5 · 模型、Harness 默认值与跨协议配置身份', async () => {
  const defaults = optionsSchema.parse({ model: '  offline  ' })
  const config = presetForTier('L4')
  config.limits.toolLimits = { query: 3 }
  const identities = []
  for (const api of ['openai-chat', 'openai-responses', 'anthropic', 'gemini'] as const) {
    const options = optionsSchema.parse({ ...defaults, api, effort: ' high ', temperature: 0.2 })
    // 只构造参测身份，不请求模型。
    const profile = await makeProfile(config, {
      mode: 'live',
      baseUrl: ' https://example.invalid/v1/ ',
      systemPrompt: '  离线样本  ',
      options,
    })
    assert.ok(profile.endpointHash)
    identities.push({
      api,
      modelFingerprint: await modelFingerprint(profile.endpointHash, options),
      profileId: profile.id,
    })
  }
  const harnessFingerprint = await computeHarnessFingerprint(config)
  assert.deepEqual({ defaults, config, harnessFingerprint, identities }, baseline.configuration)
})

test('v0.5 · 题目与评分摘要、旧版和通用 BlackBox 的发卷与评分', async () => {
  const { questions } = await readQuestions(join(import.meta.dirname, '../content'))
  const { puzzles, puzzleHashes } = await loadBlackbox()
  // 只固定 v0.5 已有的题号，允许后续新增题目。
  const ids = Array.from({ length: 24 }, (_, i) => String(i + 1).padStart(2, '0'))
  const legacy = await selectionVersion(ids, puzzleHashes)
  const versions = questions
    .filter((q) => ['Q0001', 'Q0002', 'Q0003', 'Q0004', 'Q0005', 'Q0006'].includes(q.id))
    .map(({ id, version, contentHash, gradingHash }) => ({ id, version, contentHash, gradingHash }))
  const papers = []
  // 查询覆盖正式题及隐藏用例，固定冲突替换顺序，并以部分正确的答案复判。
  for (const sample of [
    { id: 'Q0005', puzzle: '01', queries: [10086, 1], answers: [0, 4, 0, 2] },
    {
      id: 'Q0006',
      puzzle: '02',
      queries: [[3, 3, 1], [9]],
      answers: [[0], [5, 4, 2, 2, 1], [4], [5, 1, 1, 1, 1, 1, 1]],
    },
  ]) {
    const q = questions.find((item) => item.id === sample.id)
    const puzzle = puzzles.find((item) => item.id === sample.puzzle)
    assert.ok(q?.type === 'blackbox' && puzzle)
    const { state } = previewPaper(q, sample.queries)
    let session = fresh()
    for (const input of sample.queries) session = advance(puzzle, session, { name: 'query', input })
    session = advance(puzzle, session, { name: 'get_tests' })
    assert.deepEqual(session.log, state.log)
    assert.deepEqual(session.paper, state.paper)
    assert.ok(state.paper)
    const grade = await evaluateQuestion(
      q,
      { evidence: state, answer: { answers: sample.answers } },
      async () => assert.fail('无程序提交不应运行沙箱'),
    )
    papers.push({
      id: q.id,
      log: state.log,
      tests: state.paper.tests,
      hiddenHash: await sha(state.paper.hidden),
      score: grade.score,
      maxScore: grade.maxScore,
      metrics: grade.metrics,
    })
  }
  assert.deepEqual({ legacyHash: legacy.hash, versions, papers }, baseline.questions)
})
