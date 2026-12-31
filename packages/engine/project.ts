export const structureInputs = {
  original: '双视图',
  png: '投影线稿 PNG',
  dsl: '投影坐标 DSL',
  both: '线稿 + 坐标',
}

// Shared by the public setup guide and the local console. HTML capture is
// optional, whereas Strudel cannot render a submission without a browser.
export function projectRequirements(id: string) {
  const data =
    id === 'mrbench-structures' ||
    id === 'mrbench' ||
    id === 'mrbench-hard' ||
    id === 'mrbench-projection'
  const chromium = id === 'strudel-ear' ? 'required' : id === 'html' ? 'optional' : undefined
  const container = data || chromium ? undefined : id === 'poker-rogue' ? 'poker' : 'default'
  return { data, chromium, container }
}

export type Mode = 'docker' | 'local'
export type Context = {
  repo?: string // repository containing the task catalog for this service
  dir: string // private session folder, never exposed
  base: string // session URL, credentials: only include in task
  mode: Mode
  option: string // selected case id, suite or '' for default
  signal: AbortSignal
}
export type Job = Context & {
  work: string // current test subdirectory. write artifacts here.
  progress: (done: number, total: number, message?: string) => void
}
export type Payload = { body: string | Uint8Array | object; type?: string; filename?: string }
export type Outcome = {
  summary: string
  eligible: boolean
  details?: unknown
  rows?: Record<string, string | number>[]
  artifacts?: string[] // relative filenames in work (available to AI, included in archive)
}
export type Project = {
  id: string
  title: string
  revision?: string // Bind sessions to the task and grading data in effect at creation.
  revisionFor?: (option: string) => string // Allow an explicit selection to survive unrelated additions.
  filename: string // name used to archive submitted request body
  uploadName?: (data: Buffer) => string
  options?: {
    id: string
    title: string
    structures?: { id: string; title: string; tags: string[] }[]
  }[]
  optionTitle?: (option: string) => string // Validate and name a custom combination.
  task: (ctx: Context) => string
  route?: (
    ctx: Context,
    method: 'GET' | 'POST',
    path: string,
    query: URLSearchParams,
    data: Buffer,
  ) => Promise<Payload | undefined>
  check?: (ctx: Context, data: Buffer, query: URLSearchParams) => Promise<unknown>
  test: (ctx: Job, data: Buffer, query: URLSearchParams) => Promise<Outcome>
  status?: (ctx: Context) => unknown
}
export class Problem extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}
