import { withBuildLock } from './lock.ts'
import { repository } from './paths.ts'

export { withBuildLock }
export { modelRegistry } from './models.ts'
export { bankFor, content, dataDir, metadata, root } from './compile.ts'
export { read, text, write, yaml } from './files.ts'
export type { MetricsSpec, MetricsResult } from './benchmark-spec.ts'

export function build(repoRoot = repository.root) {
  return withBuildLock(repoRoot, (rebuild) => rebuild())
}
