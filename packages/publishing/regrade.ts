import { readFile, stat } from 'node:fs/promises'
import { readQuestions } from './questions.ts'
import { inspectResults } from '@llmbench/catalog'
import { readResults } from '@llmbench/experiments'
import { createNodeSandbox } from '@llmbench/harness/node'
import { ensure } from '@llmbench/common'

export async function regrade(contentDir: string, path: string) {
  ensure((await stat(path)).size <= 128 * 1024 * 1024, '结果包超过 128 MiB')
  const bundle = await readResults(await readFile(path))
  const { questions } = await readQuestions(contentDir)
  const { accepted, report } = await inspectResults(
    bundle,
    { runs: [], rows: [] },
    async (id) => questions.find((q) => q.id === id),
    createNodeSandbox(),
    true,
  )
  const results = accepted.records.map(({ attempt, evaluations }) => ({
    id: attempt.id,
    question: attempt.questionId,
    status: attempt.status,
    evaluation: evaluations.find((e) => e.source === 'verified'),
  }))
  return { report, results }
}
