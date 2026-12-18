import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pokerKit } from '../../packages/cli/poker.ts'

const bytes = pokerKit()
const out = join(import.meta.dirname, '../../runs')
mkdirSync(out, { recursive: true })
const file = join(out, 'poker-rogue-task.zip')
writeFileSync(file, bytes)
console.log(file)
console.log('SHA-256', createHash('sha256').update(bytes).digest('hex'))
