import { ensure, sha } from '@llmbench/common'

// Only replace long strings. The explicit paths keep arbitrary user JSON round-trippable.
export interface Packed {
  data: unknown
  refs: { path: string[]; hash: string }[]
}
export async function pack(value: unknown, assets: Map<string, string>): Promise<Packed> {
  const data = structuredClone(value)
  const refs: Packed['refs'] = []
  async function visit(root: object, path: string[]) {
    for (const [key, v] of Object.entries(root)) {
      if (typeof v === 'string' && v.length >= 4096) {
        const hash = await sha(v)
        assets.set(hash, v)
        refs.push({ path: [...path, key], hash })
        Object.defineProperty(root, key, { value: null })
      } else if (v && typeof v === 'object') await visit(v, [...path, key])
    }
  }
  if (data && typeof data === 'object') await visit(data, [])
  return { data, refs }
}
export function unpack<T>(packed: Packed, assets: Map<string, string>): T {
  const data = structuredClone(packed.data)
  let size = 0
  for (const { path, hash } of packed.refs) {
    const value = assets.get(hash)
    ensure(
      value !== undefined && path.length && (size += value.length) <= 64 * 1024 * 1024,
      '附件缺失或超出限制',
    )
    let node: unknown = data
    for (const key of path.slice(0, -1)) {
      ensure(node && typeof node === 'object' && Object.hasOwn(node, key), '无效的附件引用')
      node = Reflect.get(node, key)
    }
    const key = path.at(-1)!
    ensure(
      node &&
        typeof node === 'object' &&
        Object.hasOwn(node, key) &&
        Reflect.get(node, key) === null,
      '附件位置已占用',
    )
    Object.defineProperty(node, key, { value })
  }
  return data as T
}
