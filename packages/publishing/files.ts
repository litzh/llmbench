import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { parse } from 'yaml'

export const text = (file: string) => readFileSync(file, 'utf8').trim()
export const read = (file: string) => JSON.parse(text(file))
export const yaml = (file: string) => parse(readFileSync(file, 'utf8'))
export function write(file: string, obj: unknown) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(obj, null, 2) + '\n')
}
