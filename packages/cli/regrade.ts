import { readFile, stat } from 'node:fs/promises'
import { content } from './build.ts'
import { readQuestions } from './questions.ts'
import { inspectResults } from '@llmbench/catalog'
import { readResults } from '@llmbench/experiments'
import { createNodeSandbox } from '@llmbench/harness/node'
import { ensure } from '@llmbench/common'

export async function regrade(path: string) {
  ensure((await stat(path)).size <= 128 * 1024 * 1024, '结果包超过 128 MiB')
  const bundle = await readResults(await readFile(path))
  const { questions } = await readQuestions(content)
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
  console.log(JSON.stringify({ report, results }, null, 2))
  if (report.mismatch || report.incompatible) process.exitCode = 1
}
