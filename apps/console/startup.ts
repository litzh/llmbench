import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { chromium } from '@playwright/test'
import { defaultImage } from '@llmbench/sandbox/images'
import { image as pokerImage } from '@llmbench/publishing/poker-runner'
import { Problem, projectRequirements, type Mode, type Project } from '@llmbench/engine/project'
import { STRUDEL_CATALOG } from '@llmbench/strudel-ear/catalog'
import { arenaProject } from '@llmbench/local/arena'
import { blackboxAuthor, blackboxReimpl, blackboxSelftest } from '@llmbench/local/blackbox-forge'
import { createHtmlProject } from '@llmbench/local/html'
import { judgeProject } from '@llmbench/local/judge'
import { loadMR, mrbenchInfo, projectionInfo } from '@llmbench/local/mrbench'
import { createStrudelProject } from '@llmbench/local/strudel'
import type { Capabilities } from '@llmbench/local/workbench'
import { blackboxFolder, loadBlackbox } from '@llmbench/publishing/blackbox'
import { repository, type RepositoryPaths } from '@llmbench/publishing/paths'
import { findChromeExecutable } from 'strudel-ear/renderer'
import { serve } from './server.ts'

type Environment = Pick<Capabilities, 'docker' | 'chromium'> & { pokerDocker?: boolean }
async function hasImage(image: string) {
  try {
    await promisify(execFile)('docker', ['image', 'inspect', '--', image], { timeout: 15000 })
    return true
  } catch {
    return false
  }
}
export async function detectEnvironment(
  mode: Mode,
  inspect = hasImage,
  configuredImage = pokerImage,
): Promise<Environment> {
  const docker = mode === 'docker' && (await inspect(defaultImage))
  const pokerDocker =
    configuredImage === defaultImage
      ? docker
      : mode === 'docker' && (await inspect(configuredImage))
  return {
    docker,
    pokerDocker,
    chromium: !!findChromeExecutable() || existsSync(chromium.executablePath()),
  }
}

// 资料缺失时仍需展示该专项的历史会话、成绩与归档。
function unavailable(info: Pick<Project, 'id' | 'title' | 'filename'>, reason: string): Project {
  const fail = () => {
    throw new Problem(reason, 503)
  }
  return { ...info, task: fail, test: fail }
}

async function registerProjects(paths: RepositoryPaths, mode: Mode, env: Environment) {
  const reasons: Record<string, string> = {}
  const trusted = mode === 'local'
  function missingImage(id: string) {
    if (trusted) return
    const { container } = projectRequirements(id)
    if (container === 'poker' && !(env.pokerDocker ?? env.docker)) return pokerImage
    if (container === 'default' && !env.docker) return defaultImage
  }
  async function isolatedProject(
    info: Pick<Project, 'id' | 'title' | 'filename'>,
    load: () => Promise<Project>,
  ) {
    const missing = missingImage(info.id)
    if (missing) return unavailable(info, '缺少 Docker 或 ' + missing + ' 镜像。')
    try {
      return await load()
    } catch {
      reasons[info.id] = info.title + ' 资料加载失败，请检查专项资料后重启控制台。'
      return unavailable(info, reasons[info.id])
    }
  }
  const isolated = [
    await isolatedProject(
      { id: 'switchrun', title: 'Switch · Run 单人求解器', filename: 'solver.ts' },
      async () => (await import('@llmbench/local/solo')).solo,
    ),
    await isolatedProject(
      { id: 'switchrun-designer', title: 'Switch · Run 地图设计', filename: 'maps.json' },
      async () => (await import('@llmbench/local/designer')).designer,
    ),
    arenaProject,
    await isolatedProject(
      { id: 'poker-rogue', title: 'Poker Rogue 自动玩家', filename: 'submission.zip' },
      async () => (await import('@llmbench/local/poker')).poker,
    ),
    await isolatedProject(
      { id: 'blackbox', title: 'BlackBox 黑盒解谜', filename: 'answers.json' },
      async () => {
        const { createBlackboxProject } = await import('@llmbench/local/blackbox')
        return createBlackboxProject(await loadBlackbox(blackboxFolder(paths.root)))
      },
    ),
    blackboxAuthor,
    blackboxReimpl,
    blackboxSelftest,
  ]
  for (const p of isolated) {
    const missing = missingImage(p.id)
    if (missing) reasons[p.id] = '缺少 Docker 或 ' + missing + ' 镜像，相关专项已停用。'
  }

  const strudel = createStrudelProject(paths)
  if (projectRequirements(strudel.id).chromium === 'required' && !env.chromium)
    reasons[strudel.id] =
      '缺少 Chromium，Strudel 渲染不可用。请运行 npx playwright install chromium。'
  else if (
    STRUDEL_CATALOG.some(
      (t) => !existsSync(join(paths.content, 'benchmarks/strudel-ear/audio', t.id + '.wav')),
    )
  )
    reasons[strudel.id] = '缺少 Strudel 参考音频，请补齐曲目后重启控制台。'

  const rotation = [mrbenchInfo, projectionInfo].map((info) => {
    try {
      return loadMR(paths.publicData, info === mrbenchInfo ? 'mrbench' : 'mrbench-projection')
    } catch {
      reasons[info.id] = info.title + '资料缺失或不完整，请运行 npm run data 后重启控制台。'
      return unavailable(info, reasons[info.id])
    }
  })

  return {
    projects: [...isolated, strudel, ...rotation, createHtmlProject(paths.root), judgeProject],
    capabilities: { ...env, trusted, disabled: Object.keys(reasons), reasons },
  }
}

interface ConsoleOptions {
  port?: number
  mode?: Mode
  paths?: RepositoryPaths
  adminUI?: string
  detect?: (mode: Mode) => Promise<Environment>
}

export async function startConsole({
  port = 6101,
  mode = 'docker',
  paths = repository,
  adminUI,
  detect = detectEnvironment,
}: ConsoleOptions = {}) {
  const root = join(
    paths.runs,
    'bench' + (port === 6101 ? '' : '-' + port) + (mode === 'local' ? '-local' : ''),
  )
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const app = await serve(
    root,
    port,
    {
      adminUI,
      register: async () => registerProjects(paths, mode, await detect(mode)),
    },
    mode,
    paths.root,
  )

  const entry = join(root, 'console.html')
  try {
    writeFileSync(
      entry,
      '<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>LLMBench</title><script>location.replace("' +
        app.origin +
        '/#key=' +
        app.db.admin +
        '")</script>',
      { mode: 0o600 },
    )
  } catch (error) {
    await app.close()
    throw error
  }
  return { ...app, entry }
}
