import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { once } from 'node:events'
import { htmlOptions, readBenchmarkDirectory } from '@llmbench/publishing/benchmark-spec'
import { repository, repositoryPaths } from '@llmbench/publishing/paths'
import { loadMR, structureInfo } from '@llmbench/local/mrbench'
import {
  listRegisteredModels,
  registerModel,
  scaffoldBenchmark,
} from '@llmbench/publishing/publish'
import { evidenceZip } from '@llmbench/local/evidence'
import { Workbench, type Capabilities } from '@llmbench/local/workbench'
import { Workspace } from '@llmbench/local/workspace'
import { Store, type Session } from '@llmbench/local/store'
import { Problem, type Payload, type Project, type Mode } from '@llmbench/engine/project'

export const consoleUI = join(repository.root, 'apps/console/dist')
interface ConsoleSetup {
  adminUI?: string
  register: () => Promise<{ projects: Project[]; capabilities: Capabilities }>
}

function requireProject(capabilities: Capabilities, id: string) {
  if (capabilities.disabled.includes(id))
    throw new Problem(capabilities.reasons?.[id] ?? '专项运行环境不可用', 503)
}
function archivedProject(db: Store, capabilities: Capabilities, id: string) {
  return (
    ['mrbench', 'mrbench-hard', 'mrbench-projection'].includes(id) &&
    db.projects.some((p) => p.id === structureInfo.id) &&
    !capabilities.disabled.includes(structureInfo.id)
  )
}

function json(res: ServerResponse, value: unknown, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(value))
}
function send(res: ServerResponse, { body, type, filename }: Payload) {
  if (filename)
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="' + filename.replace(/[^a-zA-Z0-9._-]/g, '_') + '"',
    )
  if (typeof body !== 'string' && !(body instanceof Uint8Array)) return json(res, body)
  res.writeHead(200, {
    'Content-Type':
      type ?? (typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/octet-stream'),
  })
  res.end(body)
}
async function body(req: IncomingMessage, maxBytes = 4 * 1024 * 1024) {
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of req) {
    length += chunk.length
    if (length > maxBytes) throw new Problem('请求超过 ' + maxBytes + ' 字节', 413)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
async function object(req: IncomingMessage, maxBytes = 256 * 1024) {
  const value = await body(req, maxBytes)
  if (!value.length) return {}
  try {
    const parsed = JSON.parse(value.toString())
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error()
    return parsed
  } catch {
    throw new Problem('需要 JSON 对象')
  }
}
const missing = () => new Problem('找不到该资源', 404)
const unauthorized = () => new Problem('凭据无效或已关闭', 401)
function guide(db: Store, s: Session, p: Project, origin: string) {
  const ctx = db.context(s, origin + '/s/' + s.meta.token)
  if (p.id === 'arena') return p.task(ctx)
  const submissionGuide =
    p.id === 'blackbox-selftest'
      ? '先用 /check 核对格式。确认所有题已领卷、答案无误后再调用 /test 一次。轮询到 completed 且 eligible 为 true 就用该 testId 冻结，即使有题未解出也请保留真实成绩。判卷后不能改答，基础设施故障仅可重试完全相同的文件。'
      : '每次测试后先轮询至 completed 或 failed，再发起下一次。/check 用于检查格式或协议，不会冻结提交。选定状态为 completed 且 eligible 为 true 的版本后，用它的 testId 提交一次。'
  return `# LLMBench · ${p.title}

请独立完成本会话的任务。专用链接含凭据，勿分享、写入代码或发往外部。无需项目仓库。请在空目录操作，先设置以下变量。

\`\`\`sh
BASE='${ctx.base}'
\`\`\`

${p.task(ctx)}

## 获取结果与最终提交

POST /test 接受文件原文，成功入队返回 202 和 testId。${submissionGuide}提交后会话只读。以下命令中的 TEST_ID 和 FILE 替换为实际值。

\`\`\`sh
curl -fsS "$BASE/status"
curl -fsS "$BASE/results"
curl -fsS "$BASE/results/TEST_ID"
curl -fsS "$BASE/results/TEST_ID/source" -o saved-${p.filename}
# 仅当结果的 artifacts 列表中有该文件时下载
curl -fsS "$BASE/results/TEST_ID/files/FILE" -o FILE
curl -sS -d '{"testId":"TEST_ID"}' "$BASE/submit"
curl -fsS "$BASE/submission"
\`\`\`

完成后报告测试编号、摘要和已知局限，勿透露任务链接。也可去掉 /s/凭据 前缀，改用 Authorization: Bearer 凭据。
`
}
const directory = (repo: string) => readBenchmarkDirectory(join(repo, 'content/benchmarks'))
async function route(
  req: IncomingMessage,
  res: ServerResponse,
  db: Store,
  origin: string,
  work: Workbench,
  adminUI: string,
) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  )
  const url = new URL(req.url ?? '/', origin)
  if (
    req.headers.host !== url.host ||
    url.origin !== origin ||
    (req.headers.origin && req.headers.origin !== origin) ||
    (url.pathname !== '/' && req.headers['sec-fetch-site'] === 'cross-site')
  )
    throw new Problem('只接受同源本机请求', 403)
  const get = req.method === 'GET',
    post = req.method === 'POST'
  if (!get && !post) throw new Problem('仅支持 GET 和 POST', 405)
  let path = url.pathname
  if (get && (path === '/' || /^\/assets\/[a-zA-Z0-9_-]+\.(js|css)$/.test(path))) {
    const file = join(adminUI, path === '/' ? 'index.html' : path.slice(1))
    if (!existsSync(file)) throw missing()
    return send(res, {
      body: readFileSync(file),
      type:
        (path === '/' ? 'text/html' : path.endsWith('.css') ? 'text/css' : 'text/javascript') +
        '; charset=utf-8',
    })
  }
  if (get && path === '/favicon.ico') {
    res.writeHead(204)
    res.end()
    return
  }
  const bearer = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1]
  const admin = path.startsWith('/admin/')
  let s: Session | undefined
  if (admin) {
    if (bearer !== db.admin) throw unauthorized()
    const route = path.match(/^\/admin\/workspace\/(core|matrix|workshop|admission)\/([\w-]+)$/)
    if (route) {
      const [, scope, action] = route
      if (get && scope === 'core' && action === 'events') return work.watch(res)
      if (!post) throw missing()
      try {
        if (scope === 'core' && ['inspect', 'import'].includes(action))
          return json(
            res,
            await work.import(await body(req, 128 * 1024 * 1024), action === 'import'),
          )
        const result = await work.handle(scope, action, await object(req, 32 * 1024 * 1024))
        if (
          scope === 'workshop' &&
          action === 'publish' &&
          result &&
          typeof result === 'object' &&
          'structure' in result &&
          result.structure
        ) {
          const index = db.projects.findIndex((p) => p.id === structureInfo.id)
          if (index >= 0) {
            // The workshop has atomically rebuilt its public data. New sessions
            // should be able to use the new question without a server restart.
            const caps = work.capabilities
            try {
              db.projects[index] = loadMR(repositoryPaths(db.repo).publicData, structureInfo.id)
              caps.disabled = caps.disabled.filter((id) => id !== structureInfo.id)
              if (caps.reasons) delete caps.reasons[structureInfo.id]
            } catch {
              if (!caps.disabled.includes(structureInfo.id)) caps.disabled.push(structureInfo.id)
              if (caps.reasons)
                caps.reasons[structureInfo.id] =
                  '结构题已保存，但专项数据加载失败，请检查题库并重启控制台。'
            }
          }
        }
        if (result instanceof Uint8Array)
          return send(res, {
            body: result,
            type: 'application/zip',
            filename: 'llmbench-results.zip',
          })
        work.db.assertPublic(result)
        return json(res, result ?? null)
      } catch (e) {
        if (e instanceof Problem) throw e
        const message = e instanceof Error ? e.message : '操作失败'
        try {
          work.db.assertPublic(message)
        } catch {
          throw new Problem('操作失败，凭据已隐藏')
        }
        throw new Problem(message.slice(0, 4000))
      }
    }
    if (get && path === '/admin/projects') {
      const { benchmarks, issues } = directory(db.repo)
      return json(res, {
        benchmarks,
        issues,
        mode: db.mode,
        capabilities: work.capabilities,
        projects: db.projects
          .filter((p) => !work.capabilities.disabled.includes(p.id))
          .filter((p) => !['judge', 'blackbox-reimpl', 'blackbox-selftest'].includes(p.id))
          .filter((p) => !archivedProject(db, work.capabilities, p.id))
          .map((p) => ({
            id: p.id,
            title: p.title,
            options: p.id === 'html' ? htmlOptions(benchmarks) : p.options,
            filename: p.filename,
          })),
      })
    }
    if (path === '/admin/models') {
      if (get) return json(res, listRegisteredModels(db.repo))
      const { id, name } = await object(req)
      return json(res, registerModel({ id, name }, db.repo), 201)
    }
    if (path === '/admin/benchmarks') {
      if (get) return json(res, directory(db.repo).benchmarks)
      const payload = await object(req)
      const created = await scaffoldBenchmark({
        id: payload.id,
        title: payload.title,
        description: payload.description,
        topic: payload.topic,
        category: payload.category,
        kind: payload.kind,
        repoRoot: db.repo,
      })
      return json(res, created, 201)
    }
    if (path === '/admin/sessions') {
      if (get)
        return json(
          res,
          db.sessions.map((s) => db.view(s, origin)),
        )
      const { name, project, option, model, tool, effort, benchmark } = await object(req)
      if (archivedProject(db, work.capabilities, project))
        throw new Problem('这份题库已归档，请选择空间推理 · MRBench')
      requireProject(work.capabilities, project ?? db.projects[0]?.id)
      return json(
        res,
        db.view(db.create(name, project, option, { model, tool, effort, benchmark }), origin),
        201,
      )
    }
    const target = path.match(/^\/admin\/sessions\/([a-f0-9]{24})(\/.*)$/)
    if (!target) throw missing()
    s = db.sessions.find((s) => s.meta.id === target[1])
    if (!s) throw missing()
    path = target[2]
    if (post && !['/close', '/metadata'].includes(path))
      requireProject(work.capabilities, s.meta.project)
    if (post && path === '/close') {
      db.close(s)
      return json(res, db.view(s, origin))
    }
    if (post && path === '/metadata') {
      const payload = await object(req)
      db.updateMetadata(s, payload)
      return json(res, db.view(s, origin))
    }
    if (post && path === '/upload') {
      const raw = await body(req, 4 * 1024 * 1024)
      const report = db.test(s, raw, url.searchParams)
      await db.queue
      if (report.status !== 'completed' || !report.eligible)
        throw new Problem(report.error ?? '提交未通过测试', 422)
      if (url.searchParams.get('freeze') === '1') {
        db.submit(s, report.testId)
      }
      return json(res, db.view(s, origin), 201)
    }
    if (post && path === '/evaluate') {
      const ev = await db.evaluate(s)
      return json(res, { evaluation: ev, session: db.view(s, origin) }, 202)
    }
    if (post && path === '/judge') {
      const payload = await object(req)
      const judge = db.createJudgeSession(s, {
        name: payload.name,
        model: payload.model,
        tool: payload.tool,
        effort: payload.effort,
      })
      return json(res, db.view(judge, origin), 201)
    }
    if (get && path === '/forge') {
      return json(res, db.forgeDashboard(s, origin))
    }
    if (post && path === '/forge/review') {
      const payload = await object(req, 512 * 1024)
      db.saveForgeReview(s, payload)
      return json(res, db.forgeDashboard(s, origin))
    }
    if (post && path === '/forge/reimpl') {
      const payload = await object(req)
      const child = db.createForgeReimplSession(s, payload)
      return json(res, db.view(child, origin), 201)
    }
    if (post && path === '/forge/selftest') {
      const payload = await object(req)
      const child = db.createForgeSelftestSession(s, payload)
      return json(res, db.view(child, origin), 201)
    }
    if (post && path === '/forge/preview') {
      return json(res, db.previewForgePuzzles(s, await object(req)))
    }
    if (post && path === '/forge/export') {
      return send(res, {
        body: db.exportForgePuzzles(s, await object(req)),
        type: 'application/zip',
        filename: 'blackbox-puzzles-' + s.meta.id + '.zip',
      })
    }
    if (post && path === '/forge/admit') {
      const payload = await object(req)
      const result = await db.admitForgePuzzles(s, payload)
      return json(res, { ...result, forge: db.forgeDashboard(s, origin) }, 201)
    }
    if (post && path === '/publish') {
      const payload = await object(req, 1024 * 1024)
      const result = await db.publishSession(s, payload)
      return json(res, { published: result, session: db.view(s, origin) }, 201)
    }
    if (get && path === '/evidence.zip' && s.meta.project === 'judge')
      return send(res, {
        body: evidenceZip(db.context(s).dir, s.meta.binding?.evidenceSha256),
        type: 'application/zip',
        filename: 'evidence.zip',
      })
    if (get && path === '/archive')
      return send(res, {
        body: db.archive(s),
        type: 'application/zip',
        filename: s.meta.project + '-' + s.meta.id + '.zip',
      })
    if (!get) throw missing()
  } else {
    const link = path.match(/^\/s\/([a-f0-9]{64})(\/.*)$/)
    const token = link?.[1] ?? bearer
    if (link) path = link[2]
    s = db.sessions.find((s) => s.meta.token === token && !s.meta.closedAt)
    if (!s) throw unauthorized()
  }
  if (post || path === '/task') requireProject(work.capabilities, s.meta.project)
  const p = db.project(s.meta.project)
  if (!path.startsWith('/results/') && path !== '/results' && path !== '/submission')
    db.assertRevision(s)
  const ctx = db.context(s)
  const query = url.searchParams
  if (get && path === '/task')
    return send(res, { body: guide(db, s, p, origin), type: 'text/markdown; charset=utf-8' })
  if (get && path === '/status')
    return json(res, {
      project: p.id,
      option: ctx.option,
      mode: ctx.mode,
      busy: !!s.busy,
      frozen: !!s.final,
      closed: !!s.meta.closedAt,
      ...(work.capabilities.disabled.includes(p.id) ? {} : (p.status?.(ctx) as object)),
    })
  if (get && path === '/submission') return json(res, s.final ?? null)
  if (get && path === '/results') return json(res, db.view(s, origin).reports)
  const report = path.match(/^\/results\/([a-f0-9]{24})(?:\/(source|files\/(.+)))?$/)
  if (get && report) {
    const r = db.report(s, report[1])
    if (report[2] === 'source') {
      const zip = r.filename.endsWith('.zip')
      return send(res, {
        body: db.source(s, r),
        type: zip ? 'application/zip' : 'text/plain; charset=utf-8',
        filename: zip ? r.filename : undefined,
      })
    }
    if (report[3])
      return send(res, {
        body: db.artifact(s, r, report[3]),
        filename: report[3].split('/').at(-1),
      })
    return json(res, r)
  }
  const recording = path.match(/^\/replays\/([a-f0-9]{24}-\d+)$/)
  if (get && recording) {
    const race = db.replay(s, recording[1])
    const from = Number(query.get('from') ?? 0),
      to = Number(query.get('to') ?? race.end.frame)
    if (
      !Number.isInteger(from) ||
      !Number.isInteger(to) ||
      from < 0 ||
      from > to ||
      from > race.end.frame
    )
      throw new Problem('无效的帧区间')
    return json(res, { ...race, history: race.history.slice(from, to + 1) })
  }
  if (admin) throw missing()
  if (get) requireProject(work.capabilities, p.id)
  if (post && path === '/submit') return json(res, db.submit(s, (await object(req)).testId), 201)
  const data = post
    ? await body(req, p.id === 'arena' ? 512 * 1024 : 4 * 1024 * 1024)
    : Buffer.alloc(0)
  if (post && path === '/test') return json(res, db.test(s, data, query), 202)
  if (post && path === '/check' && p.check)
    return json(res, await db.exclusive(s, (ctx) => p.check!(ctx, data, query)))
  const reply = get
    ? await p.route?.(ctx, 'GET', path, query, data)
    : await db.exclusive(
        s,
        (ctx) => p.route?.(ctx, 'POST', path, query, data) ?? Promise.resolve(undefined),
      )
  if (!reply) throw missing()
  return send(res, reply)
}

export async function serve(
  root: string,
  port: number,
  projects?: Project[] | ConsoleSetup,
  mode?: Mode,
  repo?: string,
  capabilities: Capabilities = {
    docker: mode === 'docker',
    chromium: true,
    trusted: mode !== 'docker',
    disabled: [],
  },
) {
  const setup = Array.isArray(projects) ? undefined : projects
  const adminUI = setup?.adminUI ?? consoleUI
  let db: Store
  let origin: string
  let work: Workbench
  const server = createServer({ requestTimeout: 15000 }, (req, res) => {
    if (!work) return json(res, { error: '工作区启动中' }, 503)
    route(req, res, db, origin, work, adminUI).catch((e) => {
      if (e instanceof Problem) return json(res, { error: e.message }, e.status)
      console.error(e)
      json(res, { error: e instanceof Error ? e.message : '服务内部错误' }, 500)
    })
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('本地服务启动失败')
    origin = 'http://127.0.0.1:' + address.port
    db = new Store(root, Array.isArray(projects) ? projects : setup ? [] : undefined, mode, repo)
    const workspace = new Workspace(join(root, 'workspace'), db.repo)
    workspace.protect(db.admin)
    try {
      await workspace.recover()
      if (setup) {
        await workspace.questions()
        const registered = await setup.register()
        db.projects = registered.projects
        capabilities = registered.capabilities
      }
      work = new Workbench(workspace, capabilities)
    } catch (e) {
      workspace.close()
      throw e
    }
  } catch (e) {
    server.close()
    throw e
  }
  function close() {
    for (const s of db.sessions) s.busy?.abort()
    server.close()
    server.closeAllConnections()
    return Promise.all([db.queue, work.close()]).then(() => {})
  }
  return { origin, db, work, close }
}
