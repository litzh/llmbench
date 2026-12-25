import { createHash } from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { unzipSync, zipSync } from 'fflate'
import { listRegisteredModels } from '@llmbench/publishing/models'
import { parsePoker, summarizePoker } from '@llmbench/engine/poker'
import { parseResults } from '@llmbench/engine/switchrun/league'
import { frozenPayload, replayFiles, verifiedEvaluation } from './evaluation.ts'
import { rubricFor, rubricMarkdown } from '@llmbench/publishing/rubrics'
import type { Session, Store } from './store.ts'
import { Problem } from '@llmbench/engine/project'

type EvidenceFile = { name: string; kind: string; content: Buffer | string }
type Manifest = {
  targetProject: string
  targetBenchmark: string
  blind: true
  rubricVersion: string
  summary: string
  files: { name: string; kind: string; bytes: number }[]
}
export function identityOf(s: Session) {
  return JSON.stringify([s.meta.model, s.meta.tool, s.meta.effort])
}

export type JudgeBinding = {
  identity: string
  submissionSha256: string
  evaluationId: string
  evidenceSha256: string
  rubricVersion: string
}

export function sanitizeText(text: string, tokens: string[]) {
  let result = text
  for (const token of [...new Set(tokens.map((t) => t.trim()).filter(Boolean))].sort(
    (a, b) => b.length - a.length,
  )) {
    // Model names and tools also appear in lower-case filenames with different separators.
    const parts = token.split(/[\s._/|·-]+/u).filter(Boolean)
    if (!parts.length) continue
    const escaped = parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s._/|·-]+')
    const pattern = token.length <= 3 ? '(?<![a-z0-9])' + escaped + '(?![a-z0-9])' : escaped
    result = result.replace(new RegExp(pattern, 'giu'), 'Candidate')
  }
  return result
    .replace(/\/s\/[a-f0-9]{64}\b/gi, '/s/[redacted]')
    .replace(/\/(?:Users|home)\/[^/\s"']+\//g, '/[redacted]/')
}

function pokerSources(bytes: Buffer, redact: string[]) {
  const entries = unzipSync(bytes)
  const manifest = JSON.parse(Buffer.from(entries['agent.json']).toString())
  redact.push(manifest.name)
  const chunks: string[] = []
  let total = 0
  for (const [name, data] of Object.entries(entries).sort(([a], [b]) => a.localeCompare(b))) {
    if (name.includes('node_modules/') || name.startsWith('catalog/')) continue
    if (!/\.(?:json|mjs|cjs|js|ts|py|md|txt|rs|go|c|cpp|h|yaml|yml|toml)$/i.test(name)) continue
    if (!isUtf8(data)) continue
    if (total + data.length > 1024 * 1024) {
      chunks.push('（源码节选，超出 1 MiB 的文件已省略）')
      break
    }
    total += data.length
    const body =
      name === 'agent.json'
        ? JSON.stringify({ ...manifest, name: 'Candidate' })
        : Buffer.from(data).toString()
    chunks.push('===== FILE: ' + name + ' =====\n' + body)
  }
  return chunks.join('\n\n')
}

// Keep the judge packet self-contained, with the public rules but no player scripts.
function pokerRules() {
  const kit = new URL('../../tools/poker-rogue/kit/', import.meta.url)
  const read = (name: string) => readFileSync(new URL(name, kit), 'utf8')
  const overview = read('RULES.md').split('## 八份公开图鉴')[0]
  const sections = readdirSync(new URL('rules/', kit))
    .filter((f) => f.endsWith('.md'))
    .sort()
  return Buffer.from(
    [overview, ...sections.map((name) => read('rules/' + name))]
      .join('\n\n')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'),
  )
}

function evidenceDigest(entries: Record<string, Uint8Array>) {
  const hash = createHash('sha256')
  for (const name of Object.keys(entries).sort())
    hash.update(name).update(createHash('sha256').update(entries[name]).digest())
  return hash.digest('hex')
}

export function prepareEvidence(db: Store, s: Session, benchmark: string) {
  const submitted = frozenPayload(db, s)
  const evaluation = verifiedEvaluation(s)
  const project = s.meta.project
  const rubricVersion = rubricFor(project).version
  const model = listRegisteredModels(db.repo).find(
    (m) => m.id === s.meta.model || m.name === s.meta.model,
  )
  const aliases = [s.meta.model, model?.name, model?.id].filter((a): a is string => !!a)
  const redact = [
    ...aliases.map((a) => [a, s.meta.effort, s.meta.tool].filter(Boolean).join('-')),
    s.meta.id,
    s.meta.token,
    s.meta.model ?? '',
    s.meta.tool ?? '',
    model?.id ?? '',
    model?.name ?? '',
    ...s.meta.name.split(/[·/|]+/).filter((t) => t.trim() !== s.meta.effort),
  ]
  const files: EvidenceFile[] = []
  const json = (name: string, value: unknown, kind = 'metrics') =>
    files.push({ name, kind, content: Buffer.from(JSON.stringify(value, null, 2) + '\n') })
  const load = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
  let summary = '已冻结提交'
  if (project === 'switchrun') {
    const ev = evaluation!
    // Use only the public projection, never the organizer report or private proofs.
    const results = parseResults(load(ev.resultsPath!))
    if (results.solvers.length !== 1) throw new Problem('正式复测结果应只包含一份参赛提交')
    json('metrics.json', { ...results, solvers: [{ pool: 'public', id: 'Candidate' }] })
    files.push({ name: 'solver.ts', kind: 'source', content: submitted.bytes.toString() })
    const kit = new URL('./kit/', import.meta.resolve('@llmbench/engine/switchrun/game'))
    files.push({ name: 'RULES.md', kind: 'rules', content: readFileSync(new URL('RULES.md', kit)) })
    const api = readFileSync(new URL('API.md', kit), 'utf8').split('## 开发命令')[0]
    files.push({ name: 'API.md', kind: 'rules', content: Buffer.from(api) })
    if (ev.replaysPath) {
      const publicIds = new Set(results.maps.filter((m) => m.pool === 'public').map((m) => m.id))
      const replays = Object.entries(load(ev.replaysPath)).filter(([id]) => publicIds.has(id))
      json('replays.json', Object.fromEntries(replays), 'replays')
    }
    summary = '正式复测 · ' + ev.mapSet + ' · 仅提供公开图回放'
  } else if (project === 'poker-rogue') {
    const ev = evaluation!
    const stats = (p: string) => summarizePoker(parsePoker(load(p)))
    const baseline = (name: string) =>
      stats(join(db.repo, 'content/benchmarks/poker-rogue/baselines', name + '.json'))
    json('metrics.json', {
      candidate: stats(ev.resultsPath!),
      greedyBaseline: baseline('greedy'),
      randomBaseline: baseline('random'),
      developmentGames: ev.developmentGames,
      highlightSeeds: ev.seeds,
    })
    files.push({ name: 'RULES.md', kind: 'rules', content: pokerRules() })
    files.push({
      name: 'sources.txt',
      kind: 'source',
      content: pokerSources(submitted.bytes, redact),
    })
    for (const path of replayFiles(ev)) {
      const data = load(path)
      for (const trace of data.traces) if (trace.strategy !== 'greedy') trace.strategy = 'Candidate'
      json('replay-' + basename(path), data, 'replay')
    }
    summary = '正式复测 · 1,000 局'
  } else if (project === 'html') {
    const dir = join(db.repo, 'content/benchmarks', benchmark)
    files.push({ name: 'artifact.html', kind: 'source', content: submitted.bytes.toString() })
    files.push({
      name: 'prompt.md',
      kind: 'prompt',
      content: readFileSync(join(dir, 'prompt.md'), 'utf8'),
    })
    const images = join(dir, 'images')
    if (existsSync(images))
      for (const name of readdirSync(images)
        .filter((f) => /^[a-z0-9-]+\.png$/.test(f))
        .sort())
        files.push({
          name: 'ref-' + name,
          kind: 'reference-image',
          content: readFileSync(join(images, name)),
        })
    summary = '仅静态评审，缺少运行态证据，不得声称已验证运行效果'
    if (evaluation?.runtimeReport?.captured) {
      const report = evaluation.runtimeReport
      json(
        'runtime-report.json',
        {
          ...report,
          consoleErrors: report.consoleErrors.map((t) => sanitizeText(t, redact)),
          pageErrors: report.pageErrors.map((t) => sanitizeText(t, redact)),
        },
        'runtime-report',
      )
      for (const name of report.screenshots)
        files.push({ name, kind: 'screenshot', content: readFileSync(join(evaluation.dir, name)) })
      summary = '含浏览器截图和运行报告'
    }
  } else {
    const report = db.report(s, s.final!.testId)
    if (isUtf8(submitted.bytes))
      files.push({ name: submitted.filename, kind: 'source', content: submitted.bytes.toString() })
    files.push({
      name: 'metrics.json',
      kind: 'metrics',
      content: JSON.stringify(report.details ?? report.rows ?? {}, null, 2),
    })
  }
  const entries: Record<string, Buffer> = { 'rubric.md': Buffer.from(rubricMarkdown(project)) }
  const manifest: Manifest = {
    targetProject: project,
    targetBenchmark: benchmark,
    blind: true,
    rubricVersion,
    summary,
    files: [],
  }
  for (const file of files) {
    if (!/^[\w-][\w.-]*$/.test(file.name) || Object.hasOwn(entries, file.name))
      throw new Problem('无效的证据文件名')
    const buf =
      typeof file.content === 'string'
        ? Buffer.from(sanitizeText(file.content, redact))
        : file.content
    entries[file.name] = buf
    manifest.files.push({ name: file.name, kind: file.kind, bytes: buf.length })
  }
  entries['manifest.json'] = Buffer.from(JSON.stringify(manifest, null, 2) + '\n')
  const binding: JudgeBinding = {
    identity: identityOf(s),
    submissionSha256: submitted.sha256,
    evaluationId: s.meta.evaluation?.id ?? 'static',
    evidenceSha256: evidenceDigest(entries),
    rubricVersion,
  }
  return {
    binding,
    write(dir: string) {
      const folder = join(dir, 'evidence')
      mkdirSync(folder, { mode: 0o700 })
      for (const [name, bytes] of Object.entries(entries))
        writeFileSync(join(folder, name), bytes, { mode: 0o600 })
    },
  }
}

export function readManifest(dir: string): Manifest {
  const path = join(dir, 'evidence/manifest.json')
  if (!existsSync(path)) throw new Problem('该裁判会话缺少证据包', 404)
  return JSON.parse(readFileSync(path, 'utf8'))
}

export function evidenceEntries(dir: string, expected?: string) {
  const manifest = readManifest(dir)
  const names = ['manifest.json', 'rubric.md', ...manifest.files.map((f) => f.name)]
  const entries: Record<string, Buffer> = {}
  for (const name of names) {
    if (!/^[\w-][\w.-]*$/.test(name)) throw new Problem('无效的证据文件名')
    entries[name] = readFileSync(join(dir, 'evidence', name))
  }
  if (expected && evidenceDigest(entries) !== expected)
    throw new Problem('盲评证据包已改变，请重新创建盲评', 409)
  return entries
}

export function evidenceZip(dir: string, expected?: string) {
  return zipSync(evidenceEntries(dir, expected), { level: 1 })
}
