import { base } from './data'

// The MRBench landing page also handles archived links. Only its current
// structure bank participates, under the same ID as its individual questions.
export const formalProjects = [
  { id: 'switchmaze', name: 'Switch Maze' },
  { id: 'blackbox', name: 'BlackBox' },
  { id: 'mrbench-structures', name: 'MRBench' },
] as const
export type FormalProject = (typeof formalProjects)[number]['id']

export function isFormalProject(id: string | null | undefined): id is FormalProject {
  return formalProjects.some((p) => p.id === id)
}

export function formalProjectUrl(id: string) {
  return base + 'tests/' + (id === 'mrbench-structures' ? 'mrbench' : id) + '/'
}
