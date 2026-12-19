import { ArrowRight, Plus } from 'lucide-react'
import type { Puzzle, Value, Example, Tiles } from '../../../../packages/engine/blackbox/puzzles.ts'

export function Board({
  rows,
  change,
  name = '图案',
}: {
  rows: string[]
  change?: (v: string[]) => void
  name?: string
}) {
  const size = rows.length
  return (
    <span
      className={'bx-grid' + (change ? ' editable' : '')}
      style={{ gridTemplateColumns: 'repeat(' + size + ',max-content)' }}
      role={change ? 'group' : 'img'}
      aria-label={change ? name : rows.join('/')}
    >
      {rows.flatMap((row, i) =>
        Array.from(row, (c, j) => {
          const key = i * size + j,
            cls = c === '#' ? 'filled' : ''
          if (!change) return <span key={key} className={cls} />
          return (
            <button
              key={key}
              type="button"
              aria-label={name + ' 第' + (i + 1) + '行第' + (j + 1) + '列'}
              aria-pressed={c === '#'}
              className={cls}
              onClick={() => {
                const grid = rows.slice()
                grid[i] = row.slice(0, j) + (c === '#' ? '.' : '#') + row.slice(j + 1)
                change(grid)
              }}
            />
          )
        }),
      )}
    </span>
  )
}
export function Display({ value }: { value: unknown }) {
  if (
    Array.isArray(value) &&
    value.length &&
    value.every((c) => typeof c === 'string' && /^[.#]+$/.test(c) && c.length === value.length) &&
    value.length <= 5
  )
    return <Board rows={value} />
  if (
    value &&
    typeof value === 'object' &&
    'a' in value &&
    'b' in value &&
    Object.keys(value).length === 2 &&
    Array.isArray(value.a) &&
    Array.isArray(value.b) &&
    [value.a, value.b].every(
      (rows) => rows.length === 2 && rows.every((s) => typeof s === 'string' && /^[.#]{2}$/.test(s)),
    )
  )
    return (
      <span className="bx-tiles">
        <Display value={value.a} />
        <Plus />
        <Display value={value.b} />
      </span>
    )
  return (
    <code>
      {Array.isArray(value) && value.every((n) => typeof n === 'number')
        ? JSON.stringify(value).replaceAll(',', ', ')
        : (JSON.stringify(value) ?? '—')}
    </code>
  )
}
export function Pair({ pair, index }: { pair: Example; index?: number }) {
  return (
    <div className="bx-pair">
      {index != null && <small>#{String(index).padStart(2, '0')}</small>}
      <Display value={pair.input} />
      <ArrowRight />
      <Display value={pair.output} />
    </div>
  )
}
export function parseText(text: string, kind: Puzzle['kind']): Value {
  if (kind === 'json') {
    try {
      return JSON.parse(text)
    } catch {
      throw new Error('请输入有效的 JSON，字符串需要双引号。')
    }
  }
  if (kind === 'digits') return text.trim()
  if (kind === 'number' && /^\d+$/.test(text.trim())) return Number(text)
  if (kind === 'list') {
    const raw = text.trim()
    const parts = raw.startsWith('[') && raw.endsWith(']') ? raw.slice(1, -1).trim() : raw
    if (/^\d+(?:(?:\s*[,，]\s*|\s+)\d+)*$/.test(parts)) return parts.match(/\d+/g)!.map(Number)
  }
  throw new Error('请输入合法的数字或数组')
}
export type Draft = string | string[] | Tiles
export function editorValue(p: Puzzle, random = false): Draft {
  const input = random ? p.randomInput() : p.initial
  if (p.kind === 'json') return JSON.stringify(input)
  if (p.kind === 'list') return (input as number[]).join(', ')
  if (p.kind === 'grid' || p.kind === 'tiles') return input as string[] | Tiles
  return String(input)
}
export function Editor({
  value,
  set,
  label,
  json = false,
}: {
  value: Draft
  json?: boolean
  set: (v: Draft) => void
  label: string
}) {
  if (typeof value === 'string')
    return (
      <input
        autoComplete="off"
        aria-label={label}
        placeholder={json ? '输入 JSON' : label === '查询输入' ? '输入待查询的值' : '输入答案'}
        maxLength={json ? 2048 : 150}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
    )
  if (Array.isArray(value)) return <Board name={label} rows={value} change={set} />
  if (typeof value === 'object')
    return (
      <div className="bx-tiles">
        A <Board name="图 A" rows={value.a} change={(a) => set({ ...value, a })} /> B{' '}
        <Board name="图 B" rows={value.b} change={(b) => set({ ...value, b })} />
      </div>
    )
  return null
}
