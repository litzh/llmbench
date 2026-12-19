import { unzipSync } from 'fflate'

const maxSize = 128 * 1024
export const zipLimit = 4 * maxSize
const filenames = ['map.json', 'solution.json']

// Never extract a submitted archive to disk or accept member paths.
export function decodeMapPackage(bytes: Uint8Array) {
  if (bytes.length > zipLimit) throw new Error('单图 ZIP 文件不得超过 512 KiB')
  const sizes = new Map<string, number>()
  const files = unzipSync(bytes, {
    filter({ name, size, originalSize }) {
      if (!filenames.includes(name) || sizes.has(name))
        throw new Error('ZIP 根目录只允许一份 map.json 和一份 solution.json')
      if (size > 2 * maxSize || !originalSize || originalSize > maxSize)
        throw new Error('ZIP 内的 JSON 文件需非空且各不超过 128 KiB')
      sizes.set(name, originalSize)
      return true
    },
  })
  const read = (name: string) => {
    if (!files[name] || files[name].length !== sizes.get(name))
      throw new Error('ZIP 文件缺失或长度无效 ' + name)
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(files[name]))
  }
  return { map: read('map.json'), solution: read('solution.json') }
}
