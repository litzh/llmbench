import { join, resolve } from 'node:path'

export interface RepositoryPaths {
  root: string
  content: string
  archive: string
  generated: string
  runs: string
  publicData: string
}

export function repositoryPaths(dir: string): RepositoryPaths {
  const root = resolve(dir)
  return {
    root,
    content: join(root, 'content'),
    archive: join(root, 'archive'),
    generated: join(root, '.generated'),
    runs: join(root, 'runs'),
    publicData: join(root, 'apps/site/public/data'),
  }
}

export const repository = repositoryPaths(resolve(import.meta.dirname, '../..'))
