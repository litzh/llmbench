import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { archiveTask } from '@llmbench/publishing/switchrun'
import { archiveSolver, archiveUsage } from '@llmbench/publishing/switchrun-archive'
import { acceptanceUsage, admit, review } from '@llmbench/engine/switchrun/acceptance'
import { check, run } from '@llmbench/engine/switchrun/check'
import { designerKitFiles } from '@llmbench/engine/switchrun/designer-kit'
import { serve, serveUsage } from '@llmbench/engine/switchrun/service'
import { match, matchUsage } from '@llmbench/engine/switchrun/tournament'

const usage = `npm run switchrun -- <命令>
  ${serveUsage}
  kit [--out runs/switchrun/task.zip]
  designer-kit [--out runs/switchrun/designer.zip]
  ${acceptanceUsage}
  ${matchUsage}
  ${archiveUsage}
  validate map.json [--preview map.svg]
  verify map.json solution.json [--trace frames.json] [--preview path.svg]`
const [cmd, ...args] = process.argv.slice(2)
try {
  if (!cmd || cmd === '--help') console.log(usage)
  else if (cmd === 'validate' || cmd === 'verify') run(() => check([cmd, ...args]))
  else if (cmd === 'kit' || cmd === 'designer-kit') {
    const { values } = parseArgs({ args, options: { out: { type: 'string' } } })
    if (values.out !== undefined && !values.out.trim())
      throw new Error('--out 需要指定 ZIP 文件路径')
    const designer = cmd === 'designer-kit'
    const path = resolve(values.out ?? 'runs/switchrun/' + (designer ? 'designer.zip' : 'task.zip'))
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, archiveTask(designer ? designerKitFiles() : undefined), { flag: 'wx' })
    console.log(JSON.stringify({ valid: true, path }))
  } else if (cmd === 'serve') await serve(args)
  else if (cmd === 'match') console.log(JSON.stringify(await match(args)))
  else if (cmd === 'archive') console.log(JSON.stringify(archiveSolver(args)))
  else if (cmd === 'review') console.log(JSON.stringify(await review(args)))
  else if (cmd === 'admit') console.log(JSON.stringify(await admit(args)))
  else throw new Error(usage)
} catch (error) {
  console.error(JSON.stringify({ valid: false, error: (error as Error).message }))
  process.exitCode = 1
}
