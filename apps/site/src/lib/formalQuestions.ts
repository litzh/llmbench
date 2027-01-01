import type { QuestionCatalog } from '@llmbench/questions'
import { base, load, type Benchmark } from './data'
import { loadBank } from './live'
import { formalQuestionRows } from './formalQuestionMap'

export { globalMazeId, resolveFormalQuestion, type FormalQuestion } from './formalQuestionMap'

export async function loadFormalQuestions(b: Benchmark) {
  const [bank, catalog] = await Promise.all([
    loadBank(b),
    load<QuestionCatalog>(base + 'data/questions/catalog.json'),
  ])
  return formalQuestionRows(b.id, bank, catalog)
}
