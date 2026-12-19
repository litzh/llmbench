import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { archiveTask } from '../../cli/switchrun.ts'
import { check, run } from './check.ts'
import { serve } from './service.ts'
import { match, matchUsage } from './tournament.ts'

const usage = `npm run switchrun -- <命令>
  serve [--workspace runs/switchrun/dev] [--model 模型ID]
  kit [--out runs/switchrun/task.zip]
  ${matchUsage}
  validate map.json [--preview map.svg]
  verify map.json solution.json [--trace frames.json] [--preview path.svg]`
const [cmd, ...args] = process.argv.slice(2)
try {
  if (!cmd || cmd === '--help') console.log(usage)
  else if (cmd === 'validate' || cmd === 'verify') run(() => check([cmd, ...args]))
  else if (cmd === 'kit') {
    const { values } = parseArgs({ args, options: { out: { type: 'string' } } })
    const path = resolve(values.out ?? 'runs/switchrun/task.zip')
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, archiveTask(), { flag: 'wx' })
    console.log(JSON.stringify({ valid: true, path }))
  } else if (cmd === 'serve') await serve(args)
  else if (cmd === 'match') console.log(JSON.stringify(await match(args)))
  else throw new Error(usage)
} catch (error) {
  console.error(JSON.stringify({ valid: false, error: (error as Error).message }))
  process.exitCode = 1
}
