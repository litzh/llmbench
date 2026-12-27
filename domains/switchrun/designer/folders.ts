import { lstatSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { makeCard, type Card } from '../arena.ts'
import { readInput } from 'switch/run/check'

// The offline designer and the organizer accept the same map directory format.
export const filenames = ['map.json', 'solution.json']

export function validId(id: string) {
  if (
    typeof id !== 'string' ||
    !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id) ||
    /^(map|solver)-\d+$/.test(id)
  )
    throw new Error(
      '地图编号需以小写字母或数字开头，仅含小写字母、数字、短横线，至多 64 字符，不可使用匿名编号。',
    )
  return id
}

export function card(id: string, map: unknown, solution: unknown) {
  try {
    return makeCard(id, map as Card['map'], solution)
  } catch (error) {
    throw new Error(id + ' 地图或通关证明无效，' + (error as Error).message)
  }
}

function entries(dir: string) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.name !== '.DS_Store')
    .sort((a, b) => (a.name < b.name ? -1 : 1))
}

function fromDir(dir: string, id: string): Card {
  const files = entries(dir)
  if (files.length !== 2 || files.some((f) => !f.isFile() || !filenames.includes(f.name)))
    throw new Error(id + ' 目录需且仅需 map.json 和 solution.json 两个普通文件')
  return card(id, readInput(join(dir, 'map.json')), readInput(join(dir, 'solution.json')))
}

export function readFolders(input: string, id?: string): Card[] {
  if (!lstatSync(input).isDirectory()) throw new Error('请提供地图目录')
  const items = entries(input)
  if (items.some((f) => filenames.includes(f.name)))
    return [fromDir(input, validId(id ?? basename(input)))]
  if (id !== undefined) throw new Error('--id 仅适用于单图目录或 ZIP')
  if (!items.length || items.some((f) => !f.isDirectory()))
    throw new Error('批目录必须包含以地图编号命名的子目录')
  return items.map(({ name }) => fromDir(join(input, name), validId(name)))
}
