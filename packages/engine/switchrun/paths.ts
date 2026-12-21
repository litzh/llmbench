import { lstatSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

export const defaultRoot = 'runs/switchrun/private'
export const archiveRoot = 'archive/switchrun'
export const supplementRoot = 'runs/switchrun/supplement'
export const defaultWorkspace = 'runs/switchrun/dev'
export const repo = realpathSync(resolve(import.meta.dirname, '../../..'))

// Resolve links in the existing prefix before creating any missing directories.
export function physicalPath(path: string) {
  let base = resolve(path)
  const pending: string[] = []
  while (!lstatSync(base, { throwIfNoEntry: false })) {
    const parent = dirname(base)
    if (parent === base) throw new Error('找不到可用的上级目录')
    pending.unshift(basename(base))
    base = parent
  }
  return join(realpathSync.native(base), ...pending)
}

export function contains(dir: string, path: string) {
  // A directory that does not exist yet can still alias a reserved name on macOS.
  const key = (value: string) => (process.platform === 'darwin' ? value.toLowerCase() : value)
  const rel = relative(key(dir), key(path))
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}

export function overlaps(a: string, b: string) {
  return contains(a, b) || contains(b, a)
}

// Commands can run both from the checkout and from another working directory.
export function locations(path: string) {
  return [...new Set([resolve(path), join(repo, path)])].flatMap((p) => [p, physicalPath(p)])
}

function outsideWorkspace(path: string) {
  const error = '保密库和输出目录不能放在求解器工作区内'
  if (locations(defaultWorkspace).some((dir) => contains(dir, path))) throw new Error(error)
  // Recognize custom workspaces even if their local service has stopped.
  for (let dir = path; dir !== dirname(dir); dir = dirname(dir)) {
    const has = (name: string) => lstatSync(join(dir, name), { throwIfNoEntry: false })
    if (has('.switchrun-dev.json') || (has('TASK.md') && has('client.ts') && has('test.ts')))
      throw new Error(error)
  }
}

export function libraryRoot(path: string) {
  const root = resolve(path)
  for (const dir of [root, join(root, 'maps'), join(root, 'solvers'), join(root, '.admit')]) {
    const stat = lstatSync(dir, { throwIfNoEntry: false })
    if (stat && !stat.isDirectory()) throw new Error('保密库目录无效或为符号链接')
  }
  const library = physicalPath(root)
  outsideWorkspace(library)
  return library
}

export function checkUnlocked(root: string) {
  const stage = join(root, '.admit')
  if (lstatSync(stage, { throwIfNoEntry: false }))
    throw new Error(
      'EEXIST：保密库正在入库或上次入库中断。请确认入库进程已停止，核对 ' +
        stage +
        '/manifest.json（如有）和 maps/，备份并移走暂存目录后再重试。',
    )
}

export function outputPath(root: string, path: string) {
  const out = physicalPath(path)
  if (['maps', 'solvers', '.admit'].some((name) => overlaps(join(root, name), out)))
    throw new Error('验收目录或对抗输出目录不可与 maps/、solvers/ 或 .admit/ 重叠')
  outsideWorkspace(out)
  return out
}
