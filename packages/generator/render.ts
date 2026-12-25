import { zlibSync } from 'fflate'
import type { Vec } from '@llmbench/engine/geometry'

type XY = [number, number]
export type Figure = { points: Vec[]; marks?: Record<number, number> }
const colors = [
  [207, 218, 232],
  [220, 55, 58],
  [31, 119, 234],
  [25, 184, 116],
  [255, 206, 21],
]
const W = 542
const glyphs: Record<string, string> = {
  A: '010101111101101',
  B: '110101110101110',
  C: '111100100100111',
  D: '110101101101110',
  T: '111010010010010',
  R: '110101110101101',
  G: '111100101101111',
  E: '111100110100111',
  '1': '010110010010111',
  '2': '111001111100111',
}
function word(rgb: Uint8Array, x: number, y: number, s: string) {
  for (const c of s) {
    const mask = glyphs[c]
    for (let j = 0; j < 15; j++)
      for (let i = 0; i < 9; i++)
        if (mask[j] === '1') {
          const at =
            ((y + 3 * Math.floor(j / 3) + Math.floor(i / 3)) * W + x + 3 * (j % 3) + (i % 3)) * 3
          rgb.set([41, 59, 80], at)
        }
    x += 12
  }
}
const u32 = (n: number) => new Uint8Array([n >>> 24, n >>> 16, n >>> 8, n])
function join(parts: Uint8Array[]) {
  const result = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let i = 0
  for (const part of parts) {
    result.set(part, i)
    i += part.length
  }
  return result
}
function chunk(name: string, data: Uint8Array) {
  const body = join([new TextEncoder().encode(name), data])
  let crc = -1
  for (const n of body) {
    crc ^= n
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return join([u32(data.length), body, u32(~crc)])
}
function png(rgb: Uint8Array, h: number) {
  const stride = W * 3,
    rows = new Uint8Array((stride + 1) * h)
  for (let y = 0; y < h; y++) rows.set(rgb.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1)
  return join([
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', join([u32(W), u32(h), new Uint8Array([8, 2, 0, 0, 0])])),
    chunk('IDAT', zlibSync(rows, { level: 6 })),
    chunk('IEND', new Uint8Array()),
  ])
}
// Fixed orthographic projection. The second camera is 90° to the right of the first.
// Quantised corners, a 2x raster and bitmap labels keep pixels independent of system fonts.
function project([x, y, z]: Vec, right: boolean): XY {
  if (right) [x, z] = [-z, x]
  return [5 * x - 3 * z, (3 * x + 5 * z) * 0.4 - y * 5.34]
}
const N = 512
export function view(fig: Figure, right: boolean) {
  const { points, marks } = fig
  const centres = points.map((p) => project(p, right))
  const axes = ([0, 1] as const).map((i) => centres.map((c) => c[i]))
  const mid = axes.map((v) => (Math.max(...v) + Math.min(...v)) / 2)
  const scale =
    460 / Math.max(...axes.map((v, i) => Math.max(...v) - Math.min(...v) + (i ? 8.54 : 8)), 22)
  const pixels = new Uint8Array(N * N * 3).fill(255)
  const owner = new Uint8Array(N * N)
  const depth = ([x, y, z]: Vec) => (right ? 5 * x + 2 * y - 3 * z : 3 * x + 2 * y + 5 * z)
  const ordered = points.map((_, i) => i).sort((a, b) => depth(points[a]) - depth(points[b]))
  for (const id of ordered) {
    for (let axis = 0; axis < 3; axis++) {
      const vertices: XY[] = []
      for (const [a, b] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        const corner = [...points[id]] as Vec
        corner[axis] += axis === 2 && right ? -0.5 : 0.5
        corner[(axis + 1) % 3] += a * 0.5
        corner[(axis + 2) % 3] += b * 0.5
        vertices.push(
          project(corner, right).map((n, i) => Math.round((n - mid[i]) * scale + N / 2)) as XY,
        )
      }
      const color = colors[marks?.[id] ?? 0].map((c) =>
        Math.round(c * (axis === 1 ? 1 : axis === 0 ? 0.74 : 0.89)),
      )
      const ys = vertices.map((p) => p[1])
      for (let y = Math.min(...ys); y < Math.max(...ys); y++) {
        let lo = N,
          hi = 0
        for (let i = 0; i < 4; i++) {
          const [x0, y0] = vertices[i],
            [x1, y1] = vertices[(i + 1) % 4]
          if (y0 > y === y1 > y) continue
          const x = x0 + ((y + 0.5 - y0) * (x1 - x0)) / (y1 - y0)
          lo = Math.min(x, lo)
          hi = Math.max(x, hi)
        }
        for (let x = Math.round(lo); x < Math.round(hi); x++) {
          const k = y * N + x
          owner[k] = id + 1
          pixels.set(color, k * 3)
        }
      }
      for (let i = 0; i < 4; i++) {
        const [x, y] = vertices[i],
          [u, v] = vertices[(i + 1) % 4],
          n = Math.max(Math.abs(u - x), Math.abs(v - y))
        for (let j = 0; j <= n; j++) {
          const k = Math.round(y + ((v - y) * j) / n) * N + Math.round(x + ((u - x) * j) / n)
          for (const index of [k, k + 1, k + N, k + N + 1]) pixels.set([54, 74, 95], index * 3)
        }
      }
    }
  }
  const visible = points.map(() => 0)
  for (const id of owner) if (id) visible[id - 1]++
  const rgb = new Uint8Array(((N * N) / 4) * 3)
  for (let y = 0; y < N; y += 2)
    for (let x = 0; x < N; x += 2)
      for (let c = 0; c < 3; c++) {
        const k = (y * N + x) * 3 + c
        rgb[((y * N) / 4 + x / 2) * 3 + c] =
          (pixels[k] + pixels[k + 3] + pixels[k + N * 3] + pixels[k + N * 3 + 3]) >> 2
      }
  return { rgb, visible }
}
export function visible(points: Vec[]) {
  const a = view({ points }, false).visible,
    b = view({ points }, true).visible
  const largest = Math.max(...a, ...b)
  return a.every((v, i) => Math.max(v, b[i]) >= largest * 0.25)
}
export function render(figures: Figure[]) {
  const h = figures.length * 296 + 10,
    rgb = new Uint8Array(h * W * 3)
  for (let i = 0; i < rgb.length; i += 3) rgb.set([232, 238, 245], i)
  figures.forEach((fig, i) => {
    const y = i * 296 + 40
    const name =
      figures.length === 1 ? '' : figures.length === 5 ? ['TARGET', 'A', 'B', 'C', 'D'][i] : 'AB'[i]
    for (const r of [0, 1]) {
      const x = 10 + 266 * r
      word(rgb, x, y - 23, name)
      word(rgb, x + 242, y - 23, String(r + 1))
      const { rgb: tile } = view(fig, !!r)
      for (let j = 0; j < 256; j++) rgb.set(tile.subarray(j * 768, (j + 1) * 768), ((y + j) * W + x) * 3)
    }
  })
  return png(rgb, h)
}
