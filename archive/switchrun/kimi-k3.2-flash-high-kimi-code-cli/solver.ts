type Motion = { x: number; y: number; axis: 'x' | 'y'; period: number }
type Level = {
  version: string
  name: string
  rows: string[]
  motion?: Motion[]
}
type Move = [number, number]

type State = {
  frame: number
  input: number
  x: number
  y: number
  vx: number
  vy: number
  grounded: boolean
  bouncing: boolean
  mask: number
  status: number
}

type Mover = {
  ax: number
  ay: number
  axisX: boolean
  period: number
  platform: boolean
  tbl: Int32Array
}

type SwitchInfo = {
  c: number
  r: number
  bit: number
  x: number
  y: number
}

const CHAR_CODE: Record<string, number> = {
  '.': 0, '#': 1, S: 2, G: 3, '=': 4, '^': 5,
  R: 6, B: 7, Y: 8, r: 9, b: 10, y: 11,
  '1': 12, '2': 13, '3': 14, '*': 15, '<': 16, '>': 17,
}

class World {
  W: number
  H: number
  N: number
  tiles: Uint8Array
  solidTables: Uint8Array[]
  movers: Mover[] = []
  hasMovers = false
  gx: number
  gy: number
  sx: number
  sy: number
  gc: number
  gr: number
  dist: Float64Array[] = []
  switches: SwitchInfo[] = []
  swDist: Float64Array[][] = []

  constructor(map: Level) {
    this.W = map.rows[0].length
    this.H = map.rows.length
    const n = this.W * this.H
    this.N = n
    this.tiles = new Uint8Array(n)
    let sx = 0, sy = 0, gc = 0, gr = 0
    const rawMovers: Omit<Mover, 'tbl'>[] = []
    for (let r = 0; r < this.H; r++) {
      const row = map.rows[r]
      for (let c = 0; c < this.W; c++) {
        const ch = row[c]
        const code = CHAR_CODE[ch] ?? 0
        this.tiles[r * this.W + c] = code
        if (ch === 'S') { sx = c; sy = r }
        if (ch === 'G') { gc = c; gr = r }
        if (ch >= '1' && ch <= '3') {
          this.switches.push({ c, r, bit: code === 12 ? 1 : code === 13 ? 2 : 4, x: c * 256 + 128, y: r * 256 + 128 })
        }
        if (ch === '<' || ch === '>') {
          const cfg = map.motion?.find(m => m.x === c && m.y === r)
          const axis = cfg?.axis ?? 'x'
          const period = cfg?.period ?? 240
          rawMovers.push({
            ax: c * 256, ay: r * 256,
            axisX: axis === 'x', period,
            platform: ch === '<',
          })
        }
      }
    }
    rawMovers.sort((a, b) => (a.ay - b.ay) || (a.ax - b.ax))
    const tables = new Map<number, Int32Array>()
    for (const m of rawMovers) {
      let tbl = tables.get(m.period)
      if (!tbl) {
        tbl = new Int32Array(m.period)
        for (let f = 0; f < m.period; f++) {
          tbl[f] = Math.floor(Math.min(f, m.period - f) * 1536 / m.period)
        }
        tables.set(m.period, tbl)
      }
      this.movers.push({ ...m, tbl })
    }
    this.hasMovers = this.movers.length > 0
    this.sx = sx * 256 + 32
    this.sy = sy * 256
    this.gc = gc
    this.gr = gr
    this.gx = gc * 256 + 128
    this.gy = gr * 256 + 128

    const isSolidChar = (code: number, mask: number): boolean => {
      if (code === 1) return true
      if (code === 6) return (mask & 1) === 0
      if (code === 7) return (mask & 2) === 0
      if (code === 8) return (mask & 4) === 0
      if (code === 9) return (mask & 1) !== 0
      if (code === 10) return (mask & 2) !== 0
      if (code === 11) return (mask & 4) !== 0
      return false
    }
    this.solidTables = []
    for (let m = 0; m < 8; m++) {
      const t = new Uint8Array(n)
      for (let i = 0; i < n; i++) t[i] = isSolidChar(this.tiles[i], m) ? 1 : 0
      this.solidTables.push(t)
      this.dist.push(this.computeDist(t, this.gr, this.gc))
    }
    const nSw = Math.min(this.switches.length, 16)
    for (let i = 0; i < nSw; i++) {
      const sw = this.switches[i]
      const arr: Float64Array[] = []
      for (let m = 0; m < 8; m++) arr.push(this.computeDist(this.solidTables[m], sw.r, sw.c))
      this.swDist.push(arr)
    }
  }

  initialState(): State {
    return {
      frame: 0, input: 0, x: this.sx, y: this.sy, vx: 0, vy: 0,
      grounded: true, bouncing: false, mask: 0, status: 0,
    }
  }

  private computeDist(solid: Uint8Array, gr: number, gc: number): Float64Array {
    const W = this.W, H = this.H, N = this.N
    const INF = 1e8
    const dist = new Float64Array(N).fill(INF)
    const done = new Uint8Array(N)
    const hNode = new Int32Array(N * 8)
    const hCost = new Float64Array(N * 8)
    let hn = 0
    const push = (node: number, cost: number) => {
      let i = hn++
      hNode[i] = node; hCost[i] = cost
      while (i > 0) {
        const p = (i - 1) >> 1
        if (hCost[p] <= hCost[i]) break
        const tn = hNode[p], tc = hCost[p]
        hNode[p] = hNode[i]; hCost[p] = hCost[i]
        hNode[i] = tn; hCost[i] = tc
        i = p
      }
    }
    const pop = (): number => {
      const top = hNode[0]
      hn--
      hNode[0] = hNode[hn]; hCost[0] = hCost[hn]
      let i = 0
      while (true) {
        const l = i * 2 + 1
        if (l >= hn) break
        const r = l + 1 < hn && hCost[l + 1] < hCost[l] ? l + 1 : l
        if (hCost[i] <= hCost[r]) break
        const tn = hNode[r], tc = hCost[r]
        hNode[r] = hNode[i]; hCost[r] = hCost[i]
        hNode[i] = tn; hCost[i] = tc
        i = r
      }
      return top
    }
    const gIdx = gr * W + gc
    dist[gIdx] = 0
    push(gIdx, 0)
    while (hn > 0) {
      const cur = pop()
      if (done[cur]) continue
      done[cur] = 1
      const r = (cur / W) | 0, c = cur - r * W
      const cd = dist[cur]
      // left neighbor moving right into cur
      if (c > 0) {
        const ni = cur - 1
        if (!done[ni] && !solid[ni]) {
          const nd = cd + 10
          if (nd < dist[ni]) { dist[ni] = nd; push(ni, nd) }
        }
      }
      if (c + 1 < W) {
        const ni = cur + 1
        if (!done[ni] && !solid[ni]) {
          const nd = cd + 10
          if (nd < dist[ni]) { dist[ni] = nd; push(ni, nd) }
        }
      }
      // neighbor above moving down into cur (cheap)
      if (r > 0) {
        const ni = cur - W
        if (!done[ni] && !solid[ni]) {
          const nd = cd + 6
          if (nd < dist[ni]) { dist[ni] = nd; push(ni, nd) }
        }
      }
      // neighbor below moving up into cur (jump)
      if (r + 1 < H) {
        const ni = cur + W
        if (!done[ni] && !solid[ni]) {
          const nd = cd + 18
          if (nd < dist[ni]) { dist[ni] = nd; push(ni, nd) }
        }
      }
    }
    return dist
  }

  gridH(distArr: Float64Array, x: number, y: number, tx: number, ty: number): number {
    const W = this.W, H = this.H
    const c0 = Math.floor(x / 256), c1 = Math.floor((x + 191) / 256)
    const r0 = Math.floor(y / 256), r1 = Math.floor((y + 255) / 256)
    let best = 1e9
    for (let r = r0; r <= r1; r++) {
      if (r < 0 || r >= H) continue
      for (let c = c0; c <= c1; c++) {
        if (c < 0 || c >= W) continue
        const v = distArr[r * W + c]
        if (v < best) best = v
      }
    }
    const dx = x + 96 - tx, dy = y + 128 - ty
    const eu = Math.sqrt(dx * dx + dy * dy)
    if (best >= 1e8) return eu / 20 + 1200
    return best + eu / 50
  }

  step(s: State, input: number): number {
    if (s.status !== 0) return s.status
    const prevX = s.x, prevY = s.y, prevInput = s.input
    const prevGrounded = s.grounded, prevBouncing = s.bouncing, prevMask = s.mask
    const W = this.W, H = this.H
    const solid = this.solidTables[prevMask]

    s.frame++
    s.input = input
    s.grounded = false

    const dir = (input & 2 ? 1 : 0) - (input & 1 ? 1 : 0)
    const target = dir * ((input & 8) ? 32 : 18)
    let vx = s.vx
    if (prevGrounded) {
      const ch = dir === 0 ? 2 : (dir * vx < 0 ? 3 : 1)
      if (vx < target) vx = Math.min(target, vx + ch)
      else if (vx > target) vx = Math.max(target, vx - ch)
    } else if (dir !== 0) {
      if (vx < target) vx = Math.min(target, vx + 1)
      else if (vx > target) vx = Math.max(target, vx - 1)
    }
    s.vx = vx

    let vy = s.vy
    if (prevGrounded && (input & 4) && !(prevInput & 4)) {
      vy = Math.abs(vx) >= 25 ? -67 : -59
    }
    if (vy < -36 && !prevBouncing && !(input & 4)) vy = -36
    vy += vy < 0 ? 2 : 3
    if (vy > 80) vy = 80
    s.vy = vy

    const movers = this.movers
    const nMovers = movers.length
    let extraDx = 0, extraDy = 0
    if (nMovers > 0 && prevGrounded) {
      const f = s.frame, pf = f - 1
      for (let i = 0; i < nMovers; i++) {
        const m = movers[i]
        if (!m.platform) continue
        const curX = m.axisX ? m.ax + m.tbl[f % m.period] : m.ax
        const curY = m.axisX ? m.ay : m.ay + m.tbl[f % m.period]
        const prevMX = m.axisX ? m.ax + m.tbl[pf % m.period] : m.ax
        const prevMY = m.axisX ? m.ay : m.ay + m.tbl[pf % m.period]
        if (prevY + 256 === prevMY && prevX < prevMX + 512 && prevX + 192 > prevMX) {
          extraDx = curX - prevMX
          extraDy = curY - prevMY
          break
        }
      }
    }

    const dx = vx + extraDx
    const dy = vy + extraDy
    let x = prevX, y = prevY

    const r0 = Math.floor(y / 256)
    const r1 = Math.floor((y + 255) / 256)
    if (dx > 0) {
      x += dx
      const col = Math.floor((x + 191) / 256)
      if (col >= W) {
        x = W * 256 - 192
        s.vx = 0
      } else {
        for (let r = r0; r <= r1; r++) {
          if (r >= 0 && r < H && solid[r * W + col]) {
            x = col * 256 - 192
            s.vx = 0
            break
          }
        }
      }
    } else {
      x += dx
      const col = Math.floor(x / 256)
      if (col < 0) {
        x = 0
        s.vx = 0
      } else {
        for (let r = r0; r <= r1; r++) {
          if (r >= 0 && r < H && solid[r * W + col]) {
            x = (col + 1) * 256
            s.vx = 0
            break
          }
        }
      }
    }

    y += dy
    const c0 = Math.floor(x / 256)
    const c1 = Math.floor((x + 191) / 256)
    if (dy < 0) {
      const row = Math.floor(y / 256)
      if (row < 0) {
        y = 0
        s.vy = 0
      } else if (row < H) {
        for (let c = c0; c <= c1; c++) {
          if (c >= 0 && c < W && solid[row * W + c]) {
            y = (row + 1) * 256
            s.vy = 0
            break
          }
        }
      }
    } else {
      const row = Math.floor((y + 255) / 256)
      if (row >= 0 && row < H) {
        let landed = false
        for (let c = c0; c <= c1; c++) {
          if (c < 0 || c >= W) continue
          const idx = row * W + c
          const code = this.tiles[idx]
          if (code === 1 || (code >= 6 && code <= 11 && solid[idx])) {
            y = row * 256 - 256
            s.vy = 0
            s.grounded = true
            s.bouncing = false
            landed = true
          } else if (code === 15 && prevY + 256 <= row * 256) {
            y = row * 256 - 256
            s.vy = -92
            s.grounded = false
            s.bouncing = true
            break
          } else if (code === 4 && prevY + 256 <= row * 256 && !landed) {
            y = row * 256 - 256
            s.vy = 0
            s.grounded = true
            s.bouncing = false
            landed = true
          }
        }
      }
    }
    s.x = x
    s.y = y

    const f = s.frame, pf = f - 1
    for (let i = 0; i < nMovers; i++) {
      const m = movers[i]
      const tbl = m.tbl
      const curX = m.axisX ? m.ax + tbl[f % m.period] : m.ax
      const curY = m.axisX ? m.ay : m.ay + tbl[f % m.period]
      const prevMY = m.axisX ? m.ay : m.ay + tbl[pf % m.period]
      if (m.platform) {
        if (x < curX + 512 && x + 192 > curX &&
            prevY + 256 <= prevMY &&
            y + 256 >= curY && s.vy >= 0) {
          const ny = curY - 256
          const hrow = Math.floor(ny / 256)
          let crush = hrow < 0
          const cc0 = Math.floor(x / 256), cc1 = Math.floor((x + 191) / 256)
          if (!crush && hrow < H) {
            for (let c = cc0; c <= cc1; c++) {
              if (c >= 0 && c < W && solid[hrow * W + c]) { crush = true; break }
            }
          }
          if (crush) { s.status = 4; return 4 }
          s.y = ny
          y = ny
          s.vy = 0
          s.grounded = true
          s.bouncing = false
        }
      } else {
        if (x < curX + 256 && x + 192 > curX && y < curY + 256 && y + 256 > curY) {
          if (prevY + 256 <= prevMY && s.vy >= 0) {
            const ny = curY - 256
            const hrow = Math.floor(ny / 256)
            let crush = hrow < 0
            const cc0 = Math.floor(x / 256), cc1 = Math.floor((x + 191) / 256)
            if (!crush && hrow < H) {
              for (let c = cc0; c <= cc1; c++) {
                if (c >= 0 && c < W && solid[hrow * W + c]) { crush = true; break }
              }
            }
            if (crush) { s.status = 4; return 4 }
            s.y = ny
            y = ny
            s.vy = -68
            s.grounded = false
            s.bouncing = true
          } else {
            s.status = 5
            return 5
          }
        }
      }
    }
    if (s.y >= H * 256) { s.status = 2; return 2 }

    x = s.x; y = s.y
    const sc0 = Math.floor(x / 256), sc1 = Math.floor((x + 191) / 256)
    const sr0 = Math.floor(y / 256), sr1 = Math.floor((y + 255) / 256)
    let hitSpike = false, hitGoal = false
    let flipMask = 0
    for (let r = sr0; r <= sr1; r++) {
      if (r < 0 || r >= H) continue
      for (let c = sc0; c <= sc1; c++) {
        if (c < 0 || c >= W) continue
        const code = this.tiles[r * W + c]
        if (code === 5 || code === 3 || (code >= 12 && code <= 14)) {
          if (x < c * 256 + 232 && x + 192 > c * 256 + 24 &&
              y < r * 256 + 256 && y + 256 > r * 256 + 32) {
            if (code === 5) hitSpike = true
            else if (code === 3) hitGoal = true
            else {
              const prevTouch = prevX < c * 256 + 232 && prevX + 192 > c * 256 + 24 &&
                                prevY < r * 256 + 256 && prevY + 256 > r * 256 + 32
              if (!prevTouch) flipMask |= code === 12 ? 1 : code === 13 ? 2 : 4
            }
          }
        }
      }
    }

    if (flipMask !== 0) {
      const newMask = prevMask ^ flipMask
      s.mask = newMask
      if (s.grounded) {
        const hrow = Math.floor(y / 256) + 1
        let supported = false
        if (hrow >= 0 && hrow < H) {
          const nsolid = this.solidTables[newMask]
          for (let c = sc0; c <= sc1; c++) {
            if (c >= 0 && c < W && (this.tiles[hrow * W + c] === 4 || nsolid[hrow * W + c])) {
              supported = true; break
            }
          }
        }
        if (!supported && nMovers > 0) {
          for (let i = 0; i < nMovers; i++) {
            const m = movers[i]
            if (!m.platform) continue
            const curX = m.axisX ? m.ax + m.tbl[f % m.period] : m.ax
            const curY = m.axisX ? m.ay : m.ay + m.tbl[f % m.period]
            if (y + 256 === curY && x < curX + 512 && x + 192 > curX) { supported = true; break }
          }
        }
        if (!supported) s.grounded = false
      }
      const nsolid = this.solidTables[newMask]
      for (let r = sr0; r <= sr1; r++) {
        if (r < 0 || r >= H) continue
        for (let c = sc0; c <= sc1; c++) {
          if (c >= 0 && c < W && nsolid[r * W + c]) {
            s.status = 4
            return 4
          }
        }
      }
    } else {
      s.mask = prevMask
    }

    if (hitSpike) { s.status = 3; return 3 }
    if (hitGoal) { s.status = 1; return 1 }
    if (s.frame >= 3600) { s.status = 6; return 6 }
    return 0
  }
}



const MACROS: number[][] = []
for (const hk of [0, 1, 2, 9, 10]) {
  for (const hold of [0, 1, 4, 8]) {
    const arr: number[] = []
    for (let i = 0; i < 8; i++) arr.push(i < hold ? (hk | 4) : hk)
    MACROS.push(arr)
  }
}
const N_MAC = MACROS.length

function compressPath(inputs: number[]): Move[] {
  const out: Move[] = []
  for (const k of inputs) {
    if (out.length > 0 && out[out.length - 1][1] === k) out[out.length - 1][0]++
    else out.push([1, k])
  }
  return out
}

function hashKeyLocal(key: number, mask: number): number {
  const hi = Math.floor(key / 4294967296)
  let h = (key >>> 0) ^ Math.imul(hi + 1, 0x9e3779b1)
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h ^= h >>> 13
  return (h >>> 0) & mask
}

export function solve(map: Level, budget: { timeMs: number }): Move[] {
  const t0 = Date.now()
  const totalMs = budget && budget.timeMs > 0 ? budget.timeMs : 30000
  const hardDeadline = t0 + totalMs - 1000
  const world = new World(map)
  const W = world.W, H = world.H

  const MAXN = 5_500_000
  const px = new Int32Array(MAXN), py = new Int32Array(MAXN)
  const pvx = new Int32Array(MAXN), pvy = new Int32Array(MAXN)
  const ppar = new Int32Array(MAXN), pframe = new Int32Array(MAXN)
  const pflags = new Uint8Array(MAXN), pmask = new Uint8Array(MAXN)
  const pmacro = new Uint8Array(MAXN), pend = new Uint8Array(MAXN)
  let poolCount = 1
  px[0] = world.sx; py[0] = world.sy; pvx[0] = 0; pvy[0] = 0
  pframe[0] = 0; pflags[0] = 1; pmask[0] = 0; ppar[0] = -1; pmacro[0] = 0; pend[0] = 0

  const makeNode = (parent: number, m: number, end: number, st: State): number => {
    const id = poolCount++
    px[id] = st.x; py[id] = st.y; pvx[id] = st.vx; pvy[id] = st.vy
    pframe[id] = st.frame
    pflags[id] = (st.grounded ? 1 : 0) | (st.bouncing ? 2 : 0) | ((st.input & 4) ? 4 : 0)
    pmask[id] = st.mask
    ppar[id] = parent; pmacro[id] = m; pend[id] = end
    return id
  }

  const archiveMap = new Map<number, number>()
  const archiveList: number[] = []
  const nodeVisits = new Map<number, number>()
  const akeyOf = (st: State): number => {
    const qx = st.x >> 7, qy = st.y >> 7
    const vdir = st.vx > 10 ? 1 : st.vx < -10 ? 2 : 0
    return qx + 256 * (qy + 128 * (st.mask + 8 * vdir))
  }

  const addToArchive = (nid: number, st: State) => {
    const ak = akeyOf(st)
    const existing = archiveMap.get(ak)
    if (existing === undefined) {
      archiveMap.set(ak, nid)
      archiveList.push(nid)
      nodeVisits.set(nid, 0)
    } else if (st.frame < pframe[existing] - 50) {
      archiveMap.set(ak, nid)
      archiveList.push(nid)
      nodeVisits.set(nid, 0)
    }
  }

  const s: State = world.initialState()
  const vbuf: State = world.initialState()
  const verifyPath = (path: number[]): boolean => {
    if (path.length === 0 || path.length > 3600) return false
    vbuf.x = world.sx; vbuf.y = world.sy; vbuf.vx = 0; vbuf.vy = 0
    vbuf.grounded = true; vbuf.bouncing = false; vbuf.mask = 0; vbuf.input = 0; vbuf.frame = 0; vbuf.status = 0
    for (let i = 0; i < path.length; i++) {
      if (vbuf.status !== 0) return false
      world.step(vbuf, path[i])
    }
    return vbuf.status === 1
  }

  let bestPath: number[] | null = null
  let bestLen = Infinity

  const reconstructGlobal = (lastNode: number, tailMac: number, tailEnd: number): number[] => {
    let len = tailEnd
    let cur = lastNode
    while (cur > 0) { len += pend[cur]; cur = ppar[cur] }
    const out = new Array<number>(len)
    let pos = len
    if (tailMac >= 0) {
      const mac = MACROS[tailMac]
      for (let k = tailEnd - 1; k >= 0; k--) out[--pos] = mac[k]
    }
    cur = lastNode
    while (cur > 0) {
      const mac = MACROS[pmacro[cur]]
      for (let k = pend[cur] - 1; k >= 0; k--) out[--pos] = mac[k]
      cur = ppar[cur]
    }
    return out
  }

  archiveMap.set(akeyOf(s), 0)
  archiveList.push(0)
  nodeVisits.set(0, 0)

  let rngState = 987654321
  const rnd = (): number => {
    rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0
    return rngState / 4294967296
  }
  const rndInt = (n: number): number => (rnd() * n) | 0

  const hGoal = (x: number, y: number, mask: number): number => world.gridH(world.dist[mask], x, y, world.gx, world.gy)

  const doRollout = (startNode: number, maxMacros: number, mode: number, targetSw: number) => {
    s.x = px[startNode]; s.y = py[startNode]; s.vx = pvx[startNode]; s.vy = pvy[startNode]
    s.grounded = (pflags[startNode] & 1) !== 0; s.bouncing = (pflags[startNode] & 2) !== 0
    s.input = (pflags[startNode] & 4) ? 4 : 0; s.mask = pmask[startNode]; s.frame = pframe[startNode]; s.status = 0
    let lastArchNode = startNode
    const segMac: number[] = [], segEnd: number[] = []
    const flushSeg = () => {
      if (segMac.length === 0 || poolCount >= MAXN - 64) return lastArchNode
      const ls: State = { frame: pframe[lastArchNode], input: (pflags[lastArchNode]&4)?4:0, x: px[lastArchNode], y: py[lastArchNode], vx: pvx[lastArchNode], vy: pvy[lastArchNode], grounded: (pflags[lastArchNode]&1)!==0, bouncing: (pflags[lastArchNode]&2)!==0, mask: pmask[lastArchNode], status: 0 }
      let g = lastArchNode
      for (let i = 0; i < segMac.length; i++) {
        const mac = MACROS[segMac[i]]
        for (let k = 0; k < segEnd[i]; k++) world.step(ls, mac[k])
        g = makeNode(g, segMac[i], segEnd[i], ls)
      }
      lastArchNode = g
      segMac.length = 0; segEnd.length = 0
      return g
    }
    const pathWithTail = (tailM: number, tailEnd: number): number[] => {
      const pre = reconstructGlobal(startNode, -1, 0)
      const out = pre.slice()
      for (let i = 0; i < segMac.length; i++) {
        const mac = MACROS[segMac[i]]
        for (let k = 0; k < segEnd[i]; k++) out.push(mac[k])
      }
      const mac = MACROS[tailM]
      for (let k = 0; k < tailEnd; k++) out.push(mac[k])
      return out
    }
    const sw = targetSw >= 0 ? world.switches[targetSw] : null
    for (let stepM = 0; stepM < maxMacros; stepM++) {
      if (s.frame >= 3592) break
      let chosenM = -1
      if (mode === 0) {
        for (let tries = 0; tries < 4; tries++) {
          const m = rndInt(N_MAC)
          const mac = MACROS[m]
          const savedFrame = s.frame
          const bx=s.x, by=s.y, bvx=s.vx, bvy=s.vy, bg=s.grounded, bb=s.bouncing, bm=s.mask, bi=s.input
          let ok = true
          for (let k = 0; k < 8; k++) {
            const st = world.step(s, mac[k])
            if (st === 1) {
              const path = pathWithTail(m, k + 1)
              if (path.length < bestLen && verifyPath(path)) { bestLen = path.length; bestPath = path }
              return
            }
            if (st !== 0) { ok = false; break }
          }
          if (ok) { chosenM = m; break }
          s.x=bx; s.y=by; s.vx=bvx; s.vy=bvy; s.grounded=bg; s.bouncing=bb; s.mask=bm; s.input=bi; s.frame=savedFrame; s.status=0
        }
        if (chosenM === -1) break
      } else {
        const candMs: number[] = [], candScores: number[] = []
        let worstTop = -Infinity
        for (let ii = 0; ii < (mode === 3 ? 8 : N_MAC); ii++) {
          const m = mode === 3 ? rndInt(N_MAC) : ii
          const mac = MACROS[m]
          const bx=s.x, by=s.y, bvx=s.vx, bvy=s.vy, bg=s.grounded, bb=s.bouncing, bm=s.mask, bi=s.input, bf=s.frame
          let ok = true
          for (let k = 0; k < 8; k++) {
            const st = world.step(s, mac[k])
            if (st === 1) {
              const path = pathWithTail(m, k + 1)
              if (path.length < bestLen && verifyPath(path)) { bestLen = path.length; bestPath = path }
              ok = false; break
            }
            if (st !== 0) { ok = false; break }
          }
          if (ok) {
            
            let sc: number
            if (mode === 3) {
              const dx = s.x + 96 - world.gx, dy = s.y + 128 - world.gy
              sc = Math.sqrt(dx*dx + dy*dy) / 20
            } else if (mode === 1) sc = hGoal(s.x, s.y, s.mask)
            else sc = world.gridH(world.swDist[targetSw][s.mask], s.x, s.y, sw!.x, sw!.y)
            if (candMs.length < 4) {
              candMs.push(m); candScores.push(sc)
              if (candMs.length === 4) { worstTop = -Infinity; for (const v of candScores) if (v > worstTop) worstTop = v }
            } else if (sc < worstTop) {
              let maxI = 0
              for (let i = 1; i < 4; i++) if (candScores[i] > candScores[maxI]) maxI = i
              candMs[maxI] = m; candScores[maxI] = sc
              worstTop = -Infinity
              for (const v of candScores) if (v > worstTop) worstTop = v
            }
          }
          s.x=bx; s.y=by; s.vx=bvx; s.vy=bvy; s.grounded=bg; s.bouncing=bb; s.mask=bm; s.input=bi; s.frame=bf; s.status=0
        }
        if (candMs.length === 0) break
        chosenM = candMs[rndInt(candMs.length)]
        const mac = MACROS[chosenM]
        for (let k = 0; k < 8; k++) {
          const st = world.step(s, mac[k])
          if (st === 1) {
            const path = pathWithTail(chosenM, k + 1)
            if (path.length < bestLen && verifyPath(path)) { bestLen = path.length; bestPath = path }
            return
          }
          if (st !== 0) return
        }
      }
      segMac.push(chosenM); segEnd.push(8)
      const ak = akeyOf(s)
      const existing = archiveMap.get(ak)
      if (existing === undefined || s.frame < pframe[existing] - 50) {
        if (poolCount < MAXN - 64) {
          flushSeg()
          addToArchive(lastArchNode, s)
        }
      }
    }
  }


  const hasMovers = world.hasMovers
  const HT_SIZE = 1 << 21, HT_MASK = HT_SIZE - 1
  const MAXP = 300000

  const makeWorkspace = (LMAX: number) => {
    const lx = new Int32Array(LMAX), ly = new Int32Array(LMAX), lvx = new Int32Array(LMAX), lvy = new Int32Array(LMAX)
    const lpar = new Int32Array(LMAX), lnext = new Int32Array(LMAX), lframe = new Int32Array(LMAX)
    const lflags = new Uint8Array(LMAX), lmask = new Uint8Array(LMAX), lmac = new Uint8Array(LMAX), lend = new Uint8Array(LMAX)
    const lbase = new Int32Array(LMAX)
    const htKeys = new Float64Array(HT_SIZE)
    const htStamp = new Int32Array(HT_SIZE)
    const bHead = new Int32Array(MAXP)

    return {
      lx, ly, lvx, lvy, lpar, lnext, lframe, lflags, lmask, lmac, lend, lbase, htKeys, htStamp, bHead,
      LMAX, lCount: 0, minB: MAXP, curGen: 0, visCount: 0, htCap: HT_SIZE, w: 2, qpos: 4, targetSw: -1, switchHarvested: 0, harvestLimit: 60, cpuMs: 0, exhausted: false, injectCursor: 0,
    }
  }
  type WS = ReturnType<typeof makeWorkspace>

  const initWS = (ws: WS, w: number, qpos: number, targetSw: number, seedIds: number[]) => {
    ws.w = w; ws.qpos = qpos; ws.targetSw = targetSw
    ws.lCount = 0; ws.minB = MAXP; ws.curGen++; ws.visCount = 0
    ws.bHead.fill(-1)
    ws.switchHarvested = 0; ws.cpuMs = 0; ws.exhausted = false
    const ok = insertVisWS(ws, world.sx, world.sy, 0, 0, 1, 0, 0) // harmless placeholder check? don't pollute; push below uses own insert
    void ok
    for (let i = 0; i < seedIds.length && ws.lCount < ws.LMAX - 64; i++) {
      addSeedToWS(ws, seedIds[i])
    }
  }

  const pushQWS = (ws: WS, id: number, prio: number) => {
    let p = Math.round(prio * 2)
    if (p < 0) p = 0; if (p >= MAXP) p = MAXP - 1
    ws.lnext[id] = ws.bHead[p]; ws.bHead[p] = id
    if (p < ws.minB) ws.minB = p
  }

  const insertVisWS = (ws: WS, x: number, y: number, vx: number, vy: number, fl: number, m: number, fr: number): boolean => {
    if (ws.visCount >= Math.floor(ws.htCap * 0.6)) return false
    const phase = hasMovers ? Math.floor((fr % 720) / 12) : 0
    const qvx = (vx + 36) >> 2, qvy = (vy + 100) >> 3
    const qpos = ws.qpos
    const key = (x >> qpos) + 4096 * ((y >> qpos) + 4096 * (qvx + 32 * (qvy + 32 * (fl + 8 * (m + 8 * phase)))))
    let slot = hashKeyLocal(key, HT_MASK)
    while (ws.htStamp[slot] === ws.curGen) {
      if (ws.htKeys[slot] === key) return false
      slot = (slot + 1) & HT_MASK
    }
    ws.htStamp[slot] = ws.curGen; ws.htKeys[slot] = key; ws.visCount++
    return true
  }

  const hFnWS = (ws: WS, x: number, y: number, m: number): number => {
    if (ws.targetSw < 0) return hGoal(x, y, m)
    const sw = world.switches[ws.targetSw]
    return world.gridH(world.swDist[ws.targetSw][m], x, y, sw.x, sw.y)
  }

  const addSeedToWS = (ws: WS, gid: number): boolean => {
    const x=px[gid], y=py[gid], vx=pvx[gid], vy=pvy[gid], fl=pflags[gid], m=pmask[gid], fr=pframe[gid]
    if (fr >= 3599 || ws.lCount >= ws.LMAX - 64) return false
    if (!insertVisWS(ws, x, y, vx, vy, fl, m, fr)) return false
    const id = ws.lCount++
    ws.lx[id]=x; ws.ly[id]=y; ws.lvx[id]=vx; ws.lvy[id]=vy
    ws.lflags[id]=fl; ws.lmask[id]=m; ws.lframe[id]=fr
    ws.lpar[id]=-1; ws.lmac[id]=0; ws.lend[id]=0; ws.lbase[id]=gid
    pushQWS(ws, id, fr + ws.w * hFnWS(ws, x, y, m))
    ws.exhausted = false
    return true
  }

  const runSliceWS = (ws: WS, timeMs: number): void => {
    const start = Date.now()
    const deadline = Math.min(hardDeadline, start + timeMs)
    const targetSw = ws.targetSw
    const sw = targetSw >= 0 ? world.switches[targetSw] : null
    const scx0 = sw ? sw.c * 256 + 24 : 0, scx1 = sw ? sw.c * 256 + 232 : 0
    const scy0 = sw ? sw.r * 256 + 32 : 0, scy1 = sw ? (sw.r + 1) * 256 : 0
    const materialize = (localId: number, partialMac: number, partialEnd: number, endState: State): number => {
      const chain: number[] = []
      let c = localId
      while (c >= 0) { chain.push(c); c = ws.lpar[c] }
      let g = ws.lbase[localId]
      for (let i = chain.length - 1; i >= 0; i--) {
        const lc = chain[i]
        if (ws.lend[lc] === 0) continue
        const lid = poolCount++
        px[lid]=ws.lx[lc]; py[lid]=ws.ly[lc]; pvx[lid]=ws.lvx[lc]; pvy[lid]=ws.lvy[lc]; pframe[lid]=ws.lframe[lc]
        pflags[lid]=ws.lflags[lc]; pmask[lid]=ws.lmask[lc]; ppar[lid]=g; pmacro[lid]=ws.lmac[lc]; pend[lid]=ws.lend[lc]
        g = lid
      }
      if (partialMac >= 0) {
        const nid = poolCount++
        px[nid]=endState.x; py[nid]=endState.y; pvx[nid]=endState.vx; pvy[nid]=endState.vy; pframe[nid]=endState.frame
        pflags[nid]=(endState.grounded?1:0)|(endState.bouncing?2:0)|((endState.input&4)?4:0)
        pmask[nid]=endState.mask; ppar[nid]=g; pmacro[nid]=partialMac; pend[nid]=partialEnd
        g = nid
      }
      return g
    }

    let exp = 0
    while (ws.lCount < ws.LMAX - N_MAC - 4 && Date.now() <= deadline) {
      if ((exp & 255) === 0 && Date.now() > deadline) break
      while (ws.minB < MAXP && ws.bHead[ws.minB] === -1) ws.minB++
      if (ws.minB >= MAXP) { ws.exhausted = true; break }
      const id = ws.bHead[ws.minB]; ws.bHead[ws.minB] = ws.lnext[id]
      exp++
      if (ws.lframe[id] >= 3599) continue
      if (targetSw < 0 && ws.lframe[id] >= bestLen - 1) continue

      for (let m = 0; m < N_MAC; m++) {
        const mac = MACROS[m]
        s.x=ws.lx[id]; s.y=ws.ly[id]; s.vx=ws.lvx[id]; s.vy=ws.lvy[id]
        s.grounded=(ws.lflags[id]&1)!==0; s.bouncing=(ws.lflags[id]&2)!==0
        s.input=(ws.lflags[id]&4)?4:0; s.mask=ws.lmask[id]; s.frame=ws.lframe[id]; s.status=0
        let broke = false
        for (let k = 0; k < 8; k++) {
          const st = world.step(s, mac[k])
          if (st === 1) {
            if (s.frame < bestLen) {
              const pre = reconstructGlobal(ws.lbase[id], -1, 0)
              const out: number[] = pre.slice()
              const chain: number[] = []
              let c = id
              while (c >= 0) { chain.push(c); c = ws.lpar[c] }
              for (let ci = chain.length - 1; ci >= 0; ci--) {
                const nodeL = chain[ci]
                const mm = MACROS[ws.lmac[nodeL]]
                for (let kk = 0; kk < ws.lend[nodeL]; kk++) out.push(mm[kk])
              }
              for (let kk = 0; kk < k + 1; kk++) out.push(mac[kk])
              if (out.length < bestLen && verifyPath(out)) { bestLen = out.length; bestPath = out }
            }
            broke = true; break
          }
          if (st !== 0) { broke = true; break }
          if (sw && s.x < scx1 && s.x + 192 > scx0 && s.y < scy1 && s.y + 256 > scy0) {
            if (ws.switchHarvested < ws.harvestLimit && ws.lCount < ws.LMAX - N_MAC - 4 && poolCount < MAXN - 30000) {
              const fl = (s.grounded?1:0)|(s.bouncing?2:0)|((s.input&4)?4:0)
              const keyValid = true
              void keyValid
              const cid = ws.lCount++
              ws.lx[cid]=s.x; ws.ly[cid]=s.y; ws.lvx[cid]=s.vx; ws.lvy[cid]=s.vy
              ws.lflags[cid]=fl; ws.lmask[cid]=s.mask; ws.lframe[cid]=s.frame
              ws.lpar[cid]=id; ws.lmac[cid]=m; ws.lend[cid]=k+1; ws.lbase[cid]=ws.lbase[id]
              pushQWS(ws, cid, s.frame + ws.w * hFnWS(ws, s.x, s.y, s.mask))
              const gid = materialize(cid, -1, 0, s)
              addToArchive(gid, s)
              ws.switchHarvested++
            }
            broke = true; break
          }
        }
        if (broke || s.status !== 0) continue
        const fr = s.frame
        if (fr >= 3599) continue
        const fl = (s.grounded?1:0)|(s.bouncing?2:0)|((s.input&4)?4:0)
        if (!insertVisWS(ws, s.x, s.y, s.vx, s.vy, fl, s.mask, fr)) continue
        if (ws.lCount >= ws.LMAX - N_MAC - 4) break
        const nid = ws.lCount++
        ws.lx[nid]=s.x; ws.ly[nid]=s.y; ws.lvx[nid]=s.vx; ws.lvy[nid]=s.vy
        ws.lflags[nid]=fl; ws.lmask[nid]=s.mask; ws.lframe[nid]=fr
        ws.lpar[nid]=id; ws.lmac[nid]=m; ws.lend[nid]=8; ws.lbase[nid]=ws.lbase[id]
        pushQWS(ws, nid, fr + ws.w * hFnWS(ws, s.x, s.y, s.mask))
      }
      if (sw && ws.switchHarvested >= ws.harvestLimit) { ws.exhausted = true; break }
    }
    ws.cpuMs += Date.now() - start
  }

  function hashKeyLocal(key: number, mask: number): number {
    const hi = Math.floor(key / 4294967296)
    let h = (key >>> 0) ^ Math.imul(hi + 1, 0x9e3779b1)
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
    h ^= h >>> 13
    return (h >>> 0) & mask
  }

  const selectSeeds = (targetX: number, targetY: number, count: number, useHeuristic: boolean, targetSw: number): number[] => {
    const alen = archiveList.length
    const out: number[] = []
    const seen = new Set<number>()
    const proxCount = Math.floor(count * 0.6)
    for (let t = 0; t < proxCount && alen > 0; t++) {
      let bn = archiveList[rndInt(alen)]
      let bh = useHeuristic && targetSw >= 0
        ? world.gridH(world.swDist[targetSw][pmask[bn]], px[bn], py[bn], targetX, targetY)
        : hGoal(px[bn], py[bn], pmask[bn])
      for (let c = 0; c < 5; c++) {
        const cn = archiveList[rndInt(alen)]
        const ch = useHeuristic && targetSw >= 0
          ? world.gridH(world.swDist[targetSw][pmask[cn]], px[cn], py[cn], targetX, targetY)
          : hGoal(px[cn], py[cn], pmask[cn])
        if (ch < bh) { bh = ch; bn = cn }
      }
      if (!seen.has(bn)) { seen.add(bn); out.push(bn) }
    }
    for (let t = 0; out.length < count && t < count * 3 && alen > 0; t++) {
      const cn = archiveList[rndInt(alen)]
      if (!seen.has(cn)) { seen.add(cn); out.push(cn) }
    }
    return out
  }


  const MA_MAXN = 4_500_000
  const maX = new Int32Array(MA_MAXN), maY = new Int32Array(MA_MAXN), maVX = new Int32Array(MA_MAXN), maVY = new Int32Array(MA_MAXN)
  const maPar = new Int32Array(MA_MAXN), maNext = new Int32Array(MA_MAXN), maDepth = new Int32Array(MA_MAXN)
  const maFl = new Uint8Array(MA_MAXN), maMk = new Uint8Array(MA_MAXN), maMac = new Uint8Array(MA_MAXN), maEnd = new Uint8Array(MA_MAXN)
  const MA_HT = 1 << 23, MA_HTM = MA_HT - 1
  const maHTKeys = new Float64Array(MA_HT), maHTVals = new Int32Array(MA_HT)
  const maBHead = new Int32Array(MAXP)
  const periodLcm = 720

  const runSpeedAStar = (timeMs: number, w: number, qpos: number) => {
    const deadline = Math.min(hardDeadline, Date.now() + timeMs)
    maHTVals.fill(0)
    maBHead.fill(-1)
    let nCount = 1
    maX[0] = world.sx; maY[0] = world.sy; maVX[0] = 0; maVY[0] = 0
    maPar[0] = -1; maDepth[0] = 0; maFl[0] = 1; maMk[0] = 0; maMac[0] = 0; maEnd[0] = 0
    let minBucket = MAXP
    const pushPrio = (id: number, p: number) => {
      p = Math.round(p)
      if (p < 0) p = 0
      if (p >= MAXP) p = MA_MAXP - 1
      maNext[id] = maBHead[p]
      maBHead[p] = id
      if (p < minBucket) minBucket = p
    }
    pushPrio(0, world.gridH(world.dist[0], world.sx, world.sy, world.gx, world.gy) * w * 2)
    const reconstruct = (id: number, tailM: number, tailEnd: number): number[] => {
      const outLen = (maDepth[id]) * 8 + tailEnd
      const out = new Array<number>(outLen)
      let pos = outLen
      const macT = MACROS[tailM]
      for (let k = tailEnd - 1; k >= 0; k--) out[--pos] = macT[k]
      let cur = id
      while (cur > 0) {
        const mac = MACROS[maMac[cur]]
        for (let k = maEnd[cur] - 1; k >= 0; k--) out[--pos] = mac[k]
        cur = maPar[cur]
      }
      return out
    }
    let expanded = 0
    while (true) {
      if ((expanded & 255) === 0 && Date.now() > deadline) break
      if (nCount >= MA_MAXN - N_MAC - 4) break
      while (minBucket < MAXP && maBHead[minBucket] === -1) minBucket++
      if (minBucket >= MAXP) break
      const id = maBHead[minBucket]
      maBHead[minBucket] = maNext[id]
      expanded++
      const baseFrame = maDepth[id] * 8
      if (baseFrame >= bestLen - 1 || baseFrame >= 3592) continue
      for (let m = 0; m < N_MAC; m++) {
        const mac = MACROS[m]
        s.x = maX[id]; s.y = maY[id]; s.vx = maVX[id]; s.vy = maVY[id]
        s.grounded = (maFl[id] & 1) !== 0; s.bouncing = (maFl[id] & 2) !== 0
        s.input = (maFl[id] & 4) !== 0 ? 4 : 0; s.mask = maMk[id]; s.frame = baseFrame; s.status = 0
        for (let k = 0; k < 8; k++) {
          const st = world.step(s, mac[k])
          if (st === 1) {
            const newLen = baseFrame + k + 1
            if (newLen < bestLen) {
              const path = reconstruct(id, m, k + 1)
              if (verifyPath(path)) { bestLen = newLen; bestPath = path }
            }
            break
          }
          if (st !== 0) break
        }
        if (s.status !== 0) continue
        const endFrame = s.frame
        if (endFrame >= bestLen - 1 || endFrame >= 3599) continue
        const flags = (s.grounded ? 1 : 0) | (s.bouncing ? 2 : 0) | ((s.input & 4) ? 4 : 0)
        const phase = hasMovers ? Math.floor((endFrame % periodLcm) / 12) : 0
        const qx = s.x >> qpos, qy = s.y >> qpos
        const qvx = (s.vx + 36) >> 2, qvy = (s.vy + 100) >> 3
        const key = qx + 4096 * (qy + 4096 * (qvx + 32 * (qvy + 32 * (flags + 8 * (s.mask + 8 * phase)))))
        let slot = hashKeyLocal(key, MA_HTM)
        let seen = false
        while (maHTVals[slot] !== 0) {
          if (maHTKeys[slot] === key) { seen = true; break }
          slot = (slot + 1) & MA_HTM
        }
        if (seen) continue
        const nid = nCount++
        maHTVals[slot] = nid + 1; maHTKeys[slot] = key
        maX[nid] = s.x; maY[nid] = s.y; maVX[nid] = s.vx; maVY[nid] = s.vy
        maPar[nid] = id; maDepth[nid] = maDepth[id] + 1
        maFl[nid] = flags; maMk[nid] = s.mask; maMac[nid] = m; maEnd[nid] = 8
        const h = world.gridH(world.dist[s.mask], s.x, s.y, world.gx, world.gy)
        pushPrio(nid, endFrame + w * h * 2)
      }
    }
  }

  const goalWS = makeWorkspace(1_600_000)
  const swWS = makeWorkspace(2_600_000)
  const nSw = Math.min(world.switches.length, 16)
  let swOrderIdx = 0
  let curSw = -1

  const startSwTask = (si: number) => {
    curSw = si
    const sw = world.switches[si]
    const seeds = selectSeeds(sw.x, sw.y, 120, true, si)
    initWS(swWS, 2.0, 4, si, seeds)
    swWS.injectCursor = 0
    // inject existing archive spread via cursor
    while (swWS.injectCursor < archiveList.length) {
      const gid = archiveList[swWS.injectCursor++]
      addSeedToWS(swWS, gid)
    }
  }
  if (nSw > 0) startSwTask(0)

  let cycle = 0
  let firstWinMs = -1
  let didSpeedPass = false
  while (Date.now() < hardDeadline) {
    if (bestPath && firstWinMs < 0) firstWinMs = Date.now() - t0
    if (!didSpeedPass && bestPath && firstWinMs < 8500 && Date.now() - t0 < 10000) {
      didSpeedPass = true
      runSpeedAStar(8500, 1.4, 4)
      if (bestPath) runSpeedAStar(4000, 1.2, 4)
    }
    cycle++
    // 1. rollouts
    const expEnd = Math.min(hardDeadline, Date.now() + 550)
    while (Date.now() < expEnd && poolCount < MAXN - 20000) {
      let bestNode = -1, bestSc = Infinity
      for (let k = 0; k < 8; k++) {
        const nid = archiveList[rndInt(archiveList.length)]
        if (pframe[nid] >= 3500) continue
        const visits = nodeVisits.get(nid) || 0
        const hg = hGoal(px[nid], py[nid], pmask[nid])
        const r = rnd()
        const sc = r < 0.3 ? hg * 1.2 + visits * 25 + rnd() * 200 : r < 0.65 ? hg * 0.4 + visits * 60 + rnd() * 150 : visits * 100 + rnd() * 40
        if (sc < bestSc) { bestSc = sc; bestNode = nid }
      }
      if (bestNode === -1) bestNode = archiveList[rndInt(archiveList.length)]
      nodeVisits.set(bestNode, (nodeVisits.get(bestNode) || 0) + 1)
      const mr = rnd()
      if (mr < 0.34) doRollout(bestNode, 12 + rndInt(28), 0, -1)
      else if (mr < 0.58) doRollout(bestNode, 10 + rndInt(20), 1, -1)
      else if (mr < 0.82) doRollout(bestNode, 10 + rndInt(24), 3, -1)
      else if (nSw > 0) doRollout(bestNode, 12 + rndInt(24), 2, rndInt(nSw))
      else doRollout(bestNode, 12 + rndInt(24), 1, -1)
    }

    // 2. persistent switch task slice + incremental injection of new archive nodes
    if (nSw > 0 && Date.now() < hardDeadline) {
      while (swWS.injectCursor < archiveList.length) {
        const gid = archiveList[swWS.injectCursor++]
        if (poolCount < MAXN - 50000) addSeedToWS(swWS, gid)
      }
      runSliceWS(swWS, 950)
      if (swWS.exhausted || swWS.cpuMs > 11000 || swWS.switchHarvested >= swWS.harvestLimit) {
        swOrderIdx++
        startSwTask((swOrderIdx) % nSw)
      }
    }

    // 3. goal burst from selected archive seeds (non-persistent, short)
    if (Date.now() < hardDeadline) {
      const seeds = selectSeeds(world.gx, world.gy, 180, true, -1)
      initWS(goalWS, bestPath ? 1.6 : (cycle % 3 === 0 ? 3.0 : 2.0), 4, -1, seeds)
      runSliceWS(goalWS, 850)
    }
  }

  if (!bestPath || !verifyPath(bestPath)) return []
  return compressPath(bestPath)
}
