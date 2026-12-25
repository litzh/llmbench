import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { repositoryPaths } from './paths.ts'

// Keep standalone generation and publication from observing each other's partial writes.
export async function withBuildLock<T>(
  repoRoot: string,
  operation: (rebuild: () => ReturnType<typeof import('./compile.ts').buildData>) => Promise<T>,
) {
  const dir = repositoryPaths(repoRoot).generated
  mkdirSync(dir, { recursive: true })
  const lock = join(dir, 'content.lock')
  try {
    writeFileSync(lock, String(process.pid), { flag: 'wx' })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST')
      throw Error('已有构建或收录正在进行，请稍后重试。若进程已中断，请核实后清理 ' + lock)
    throw e
  }
  try {
    return await operation(async () => (await import('./compile.ts')).buildData(repoRoot))
  } finally {
    rmSync(lock, { force: true })
  }
}
