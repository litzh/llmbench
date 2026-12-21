import {
  COLORS,
  WIDTH,
  HEIGHT,
  UNIT,
  PLAYER_WIDTH,
  solid,
  movingX,
  movingY,
  type State,
  type World,
} from '../../../../packages/engine/switchrun/game'
import { scenery } from './scenery'

export type View = {
  hideFirst?: boolean
  grid?: boolean
  debug?: boolean
  follow?: boolean
  path?: State[]
  second?: { state: State; path?: State[] }
  marks?: { x: number; y: number }[]
  selection?: { x: number; y: number; width: number; height: number }
}
export const TILE = 24
export const W = WIDTH * TILE,
  H = HEIGHT * TILE
export const colors = ['#ff5367', '#499bff', '#ffbf3b']
const darks = ['#98274e', '#2340a0', '#ad521c']
const lights = ['#ffb5a2', '#a6eaff', '#fff79f']
const px = (n: number) => Math.round((n * TILE) / UNIT)
const ink = '#111329'
const hero = [
  '  ##     ##  ',
  ' #ww#   #ww# ',
  ' #ww#   #ws# ',
  ' #sw#####ws# ',
  ' #wwwwwwwww# ',
  '#wwwwwwwwwww#',
  '#www#########',
  '#ww#kkkmkkmk#',
  '#sw#kkkmkkmk#',
  ' #ss######## ',
  ' #oooooooo#  ',
  '  #swwws#    ',
  '  #ssssw#    ',
]
const palette: Record<string, string> = {
  '#': ink,
  w: '#fffef1',
  s: '#a5bede',
  o: '#ff773e',
  k: '#1d2343',
  m: '#70ffe4',
}

export function painter(canvas: HTMLCanvasElement, theme: number) {
  const c = canvas.getContext('2d')!
  c.imageSmoothingEnabled = false
  const sky = scenery(W, H, theme)
  // Fill variable camera sizes without distorting the sun or the pixel landscape.
  const scale = Math.max(canvas.width / W, canvas.height / H)
  const skyWidth = canvas.width / scale
  const skyHeight = canvas.height / scale
  const skyLeft = (W - skyWidth) / 2
  const skyTop = (H - skyHeight) / 3
  function box(x: number, y: number, w: number, h: number, color: string) {
    c.fillStyle = color
    c.fillRect(Math.round(x), Math.round(y), w, h)
  }
  function glow(x: number, y: number, size: number, color: string) {
    const grad = c.createRadialGradient(x, y, 0, x, y, size)
    grad.addColorStop(0, color)
    grad.addColorStop(1, color.slice(0, 7) + '00')
    c.fillStyle = grad
    c.fillRect(x - size, y - size, size * 2, size * 2)
  }
  function robot(x: number, y: number, s: State, other = false) {
    const paint = other ? { ...palette, w: '#ffd24f', s: '#f68b38', m: '#fff8dc' } : palette
    c.save()
    c.translate(x + 9, y)
    if (s.vx < 0) c.scale(-1, 1)
    const stride = !s.grounded ? 3 : s.vx ? Math.round(Math.sin(s.frame * 0.52) * 3) : 0
    const wave = Math.round(Math.sin(s.frame * 0.39) * 2)
    box(-18, 13 + wave, 11, 4, ink)
    box(-18, 14 + wave, 11, 2, '#ff6d3f')
    box(-13, 12, 8, 5, ink)
    box(-13, 13, 8, 3, '#ff8b39')
    for (const i of [-1, 1]) {
      const foot = (4 + stride) * i - 3
      box(foot - 1, 19, 8, 5, ink)
      box(foot + 1, 20, 4, 2, '#91a5cc')
    }
    hero.forEach((row, j) => {
      for (let i = 0; i < row.length; i++)
        if (palette[row[i]]) box(i * 2 - 13, j * 2 - 6, 2, 2, paint[row[i]])
    })
    c.restore()
  }
  function stone(x: number, y: number, top: boolean, left: boolean, right: boolean) {
    const seed = (x * 13 + y * 7 + (x / 24) * (y / 24)) % 23
    box(x, y, 24, 24, '#191932')
    const offset = y % 48 ? 0 : 8
    for (let i = 0; i < 2; i++) {
      const a = (offset + 12 * i) % 18
      box(x + a, y + i * 12, 12, 10, seed % 3 === 0 ? '#262441' : '#20203c')
      box(x + a, y + i * 12, 9, 2, '#2e2a4b')
    }
    if (left) {
      box(x, y, 3, 24, '#453463')
      box(x, y + seed, 2, 4, '#745177')
    }
    if (right) box(x + 21, y, 3, 24, '#3c315c')
    if (!top) return
    box(x, y, 24, 12, '#493055')
    box(x, y + 9, 24, 3, '#302342')
    for (let j = 0; j < 4; j++) {
      const a = (seed * 17 + j * 5) % 7
      box(x + j * 6, y + 6, 5, 5 + a, '#624267')
      box(x + j * 6, y + 8, 4, 2, '#8e526c')
      box(x + j * 6, y + 3, 6, 3 + a, '#185263')
      box(x + j * 6, y + 3, 5, 1 + a, '#299079')
      if (a > 4) {
        box(x + j * 6, y - 3, 2, 4, '#4dc798')
        box(x + j * 6 + 2, y - 2, 2, 3, '#268686')
      }
    }
    box(x, y, 24, 4, '#43c998')
    box(x, y, 24, 2, '#b0fda4')
    box(x + (seed % 14), y + 3, 7, 2, '#6ae9a4')
    if (left || right) {
      const xx = left ? x : x + 20
      for (let i = 0; i < 4 + (seed % 6); i++) {
        box(xx + (i % 2) * 3 - 1, y + i * 4, 3, 5, i % 2 ? '#258072' : '#1f6264')
      }
    }
    if (seed % 5 === 0) {
      box(x + 8, y - 6, 2, 6, '#2abb98')
      box(x + 7, y - 7, 4, 3, '#ffd568')
    }
  }
  function tile(t: string, x: number, y: number, mask: number, frame: number) {
    if (t === 'G') {
      glow(x + 12, y - 17, 32, '#ffd76775')
      box(x + 5, y - 24, 4, 48, ink)
      box(x + 6, y - 23, 2, 47, '#fff6b4')
      box(x + 4, y - 26, 6, 6, ink)
      box(x + 5, y - 25, 4, 4, '#ffe35c')
      for (let a = 0; a < 5; a++) {
        const b = Math.round(1.6 * Math.sin(a + frame * 0.12))
        box(x + 9 + a * 4, y - 20 + b, 4, 16, ink)
        for (let j = 0; j < 3; j++)
          box(x + 9 + a * 4, y - 18 + j * 4 + b, 4, 4, (a + j) % 2 ? '#222443' : '#fff293')
      }
      box(x + 1, y + 20, 12, 4, ink)
      box(x + 3, y + 20, 8, 2, '#ffce50')
    } else if (t === '^') {
      for (let i = 0; i < 2; i++) {
        for (let j = 0; j < 6; j++) {
          box(x + i * 12 + 5 - j, y + j * 4, j * 2 + 2, 24 - j * 4, ink)
          if (j > 0) box(x + i * 12 + 6 - j, y + j * 4, j * 2, 22 - j * 4, '#b06196')
          if (j > 0) box(x + i * 12 + 6 - j, y + j * 4, 2, 4, j < 4 ? '#ffdec9' : '#fc9baf')
        }
      }
    } else if (t === '=' || t === '<') {
      const w = t === '=' ? 24 : 48
      box(x, y, w, 8, ink)
      box(x + 1, y + 1, w - 2, 4, t === '=' ? '#ef9d67' : '#69e9ec')
      box(x + 2, y + 1, w - 4, 2, '#ffe9b9')
      for (let i = 3; i < w; i += 8) box(x + i, y + 4, 3, 3, '#885b72')
    } else if (t === '*') {
      for (let i = 0; i < 4; i++) {
        box(x + 5 + (i % 2) * 4, y + i * 5, 11, 5, ink)
        box(x + 6 + (i % 2) * 4, y + i * 5, 9, 3, '#f2c0eb')
      }
      for (const j of [0, 18]) {
        box(x, y + j, 24, 6, ink)
        box(x + 1, y + j + 1, 22, 3, '#ff776b')
      }
    } else if (t === '>') {
      box(x + 4, y + 1, 16, 21, ink)
      box(x, y + 5, 24, 14, ink)
      box(x + 2, y + 7, 20, 9, '#c94166')
      box(x + 6, y + 3, 12, 4, '#ff7e7f')
      box(x + 5, y + 8, 14, 7, ink)
      box(x + 7, y + 10, 3, 3, '#ffdf87')
      box(x + 14, y + 10, 3, 3, '#ffdf87')
      box(x + 3, y + 20, 5, 4, ink)
      box(x + 16, y + 20, 5, 4, ink)
    } else if ('123'.includes(t)) {
      const k = Number(t) - 1,
        col = colors[k],
        on = mask & (1 << k)
      const cy = y + 10 + Math.round(Math.sin(frame * 0.1))
      glow(x + 12, cy, 26, col + 'ad')
      box(x, y + 18, 24, 6, ink)
      box(x + 2, y + 20, 20, 2, col)
      for (let j = -9; j <= 9; j++) {
        const a = 10 - Math.abs(j)
        box(x + 12 - a, cy + j, a * 2, 1, ink)
        if (a > 2)
          box(x + 14 - a, cy + j, a * 2 - 4, 1, j < -4 ? lights[k] : j > 4 ? darks[k] : col)
      }
      box(x + 8, cy - 1, 8, 2, '#fff')
      if (!on) box(x + 11, cy - 4, 2, 8, '#fff')
    } else {
      const k = COLORS.indexOf(t.toUpperCase())
      if (k < 0) return
      if (solid(t, mask)) {
        box(x, y, 24, 24, ink)
        box(x + 1, y + 1, 22, 22, darks[k])
        box(x + 2, y + 2, 20, 17, colors[k])
        box(x + 2, y + 1, 20, 3, lights[k])
        box(x + 2, y + 4, 2, 9, lights[k])
        for (const i of [5, 17]) for (const j of [5, 16]) box(x + i, y + j, 2, 2, darks[k])
        box(x + 9, y + 10, 6, 2, darks[k])
        if (t === t.toLowerCase()) box(x + 11, y + 8, 2, 6, darks[k])
      } else {
        box(x + 1, y + 1, 22, 22, '#161a3d99')
        c.setLineDash([5, 3])
        c.lineWidth = 2
        c.strokeStyle = lights[k]
        c.strokeRect(x + 2, y + 2, 20, 20)
        c.setLineDash([])
        box(x + 9, y + 11, 6, 2, colors[k])
        if (t === t.toLowerCase()) box(x + 11, y + 9, 2, 6, colors[k])
      }
    }
  }
  function outline(x: number, y: number, width: number, height: number, col: string) {
    c.strokeStyle = col
    c.lineWidth = 1
    c.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, width - 1, height - 1)
  }
  function trail(path: State[], frame: number, col: string) {
    for (let i = 0; i < path.length; i += 3) {
      const x = px(path[i].x + PLAYER_WIDTH / 2),
        y = px(path[i].y) + 12
      box(x - 2, y - 2, 4, 4, '#141b36a6')
      box(x - 1, y - 1, 2, 2, i <= frame ? col : '#fff5d9')
    }
  }
  return (world: World, s: State, view: View) => {
    const { path, second, grid, marks, selection, debug } = view
    const W = world.width * TILE,
      H = world.height * TILE
    const { width, height } = canvas
    c.drawImage(sky, skyLeft, skyTop, skyWidth, skyHeight, 0, 0, width, height)
    c.save()
    const cx = Math.max(0, Math.min(W - width, px(s.x) + 9 - width / 2))
    const cy = Math.max(0, Math.min(H - height, px(s.y) + 12 - height / 2))
    c.translate(-cx, -cy)
    const rows = world.rows
    for (let j = 0; j < world.height; j++)
      for (let i = 0; i < world.width; i++) {
        const t = rows[j][i],
          x = i * TILE,
          y = j * TILE
        if (t === '#')
          stone(x, y, rows[j - 1]?.[i] !== '#', rows[j][i - 1] !== '#', rows[j][i + 1] !== '#')
        else if (!'.S<>'.includes(t)) tile(t, x, y, s.mask, s.frame)
        if (debug) {
          if ('123G^'.includes(t)) outline(x + 2, y + 3, 20, 21, '#ffe785')
          if (solid(t, s.mask)) outline(x, y, TILE, TILE, '#82ffdc9a')
          if ('=*'.includes(t)) box(x, y, TILE, 1, '#ffed83')
        }
      }
    for (const m of world.movers) {
      const y = m.y * TILE,
        vertical = m.axis === 'y'
      const w = m.tile === '<' ? 48 : 24
      const start = m.x * TILE + w / 2
      for (let j = 0; j <= 72; j += 6)
        box(start + (vertical ? 0 : j), y + 5 + (vertical ? j : 0), 3, 2, '#fff2d6db')
      const mx = px(movingX(m, s.frame)),
        my = px(movingY(m, s.frame))
      tile(m.tile, mx, my, s.mask, s.frame)
      if (debug) outline(mx, my, w, m.tile === '<' ? 3 : 24, '#ffe785')
    }
    if (path) trail(path, s.frame, '#7fffe5')
    if (second) {
      if (second.path) trail(second.path, second.state.frame, '#ffc153')
      const other = second.state
      c.save()
      c.globalAlpha = 0.9
      robot(px(other.x), px(other.y), other, true)
      c.restore()
      if (debug) outline(px(other.x), px(other.y), 18, 24, '#ffc153')
    }
    if (!view.hideFirst) {
      robot(px(s.x), px(s.y), s)
      if (debug) outline(px(s.x), px(s.y), 18, 24, '#7fffe5')
    }
    if (grid) {
      for (let i = 0; i < W; i += TILE) box(i, 0, 1, H, '#ffffff55')
      for (let i = 0; i < H; i += TILE) box(0, i, W, 1, '#ffffff55')
    }
    if (selection) {
      const { x, y, width, height } = selection
      box(x * TILE, y * TILE, width * TILE, height * TILE, '#79eed136')
      outline(x * TILE, y * TILE, width * TILE, height * TILE, '#b7ffef')
    }
    for (const { x, y } of marks ?? []) {
      box(x * TILE, y * TILE, TILE, TILE, '#ff324b77')
      outline(x * TILE, y * TILE, TILE, TILE, '#ffb6c0')
    }
    c.restore()
  }
}
