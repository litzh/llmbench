import { withBuildLock } from './lock.ts'
import { repository } from './paths.ts'

export { withBuildLock }
export { modelRegistry } from './models.ts'
export {
  bankFor,
  content,
  dataDir,
  metadata,
  read,
  root,
  text,
  write,
  yaml,
  type MetricsSpec,
  type MetricsResult,
} from './compile.ts'

export function build(repoRoot = repository.root) {
  return withBuildLock(repoRoot, (rebuild) => rebuild())
}
