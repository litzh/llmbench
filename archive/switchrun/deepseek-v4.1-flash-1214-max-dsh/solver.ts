// SwitchRun v2 general solver: exact simulator + generic search.

type Motion = { x: number; y: number; axis: 'x' | 'y'; period: number }
type Level = { version?: string; name?: string; rows: string[]; motion?: Motion[] }
type Move = [number, number]

const CELL = 256
const PW = 192
const PH = 256
const MAXF = 3600

type Mover = {
  kind: number // 0 = platform, 1 = patrol
  ax: number
  ay: number
  axis: number // 0 = x, 1 = y
  period: number
  w: number
  h: number
}

type Ctx = {
  w: number
  h: number
  rows: string[]
  solid: Uint8Array[]
  swIdx: Int16Array
  swBit: Int32Array
  nsw: number
  goalCx: number
  goalCy: number
  movers: Mover[]
  poff: Map<number, Int32Array>
}

type St = {
  x: number
  y: number
  vx: number
  vy: number
  g: number
  b: number
  mask: number
  pj: number
}

type StepOut = { s: St | null; status: number }

const ST_PLAYING = 0
const ST_WON = 1
const ST_CRUSHED = 2
const ST_SPIKES = 3
const ST_ENEMY = 4
const ST_PIT = 5
const ST_TIMEOUT = 6

function buildCtx(map: Level): Ctx {
  const rows = map.rows
  const h = rows.length
  const w = rows[0].length
  const solid: Uint8Array[] = []
  for (let m = 0; m < 8; m++) {
    const a = new Uint8Array(w * h)
    for (let y = 0; y < h; y++) {
      const r = rows[y]
      for (let x = 0; x < w; x++) {
        const ch = r[x]
        let s = 0
        if (ch === '#') s = 1
        else if (ch === 'R') s = (m & 1) ? 0 : 1
        else if (ch === 'B') s = (m & 2) ? 0 : 1
        else if (ch === 'Y') s = (m & 4) ? 0 : 1
        else if (ch === 'r') s = (m & 1) ? 1 : 0
        else if (ch === 'b') s = (m & 2) ? 1 : 0
        else if (ch === 'y') s = (m & 4) ? 1 : 0
        if (s) a[y * w + x] = 1
      }
    }
    solid.push(a)
  }
  const swIdx = new Int16Array(w * h).fill(-1)
  let nsw = 0
  let sx = 0
  let sy = 0
  let gx = 0
  let gy = 0
  const swBit: number[] = []
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const ch = rows[y][x]
      if (ch === 'S') {
        sx = x
        sy = y
      } else if (ch === 'G') {
        gx = x
        gy = y
      } else if (ch === '1' || ch === '2' || ch === '3') {
        swIdx[y * w + x] = nsw
        swBit.push(1 << (ch.charCodeAt(0) - 49))
        nsw++
      }
    }
  }
  const motion = map.motion || []
  const mmap = new Map<string, Motion>()
  for (const mo of motion) mmap.set(mo.x + ',' + mo.y, mo)
  const movers: Mover[] = []
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const ch = rows[y][x]
      if (ch !== '<' && ch !== '>') continue
      const cfg = mmap.get(x + ',' + y)
      const axis = cfg && cfg.axis === 'y' ? 1 : 0
      const period = cfg ? cfg.period : 240
      if (ch === '<') movers.push({ kind: 0, ax: x, ay: y, axis, period, w: 2, h: 1 })
      else movers.push({ kind: 1, ax: x, ay: y, axis, period, w: 1, h: 1 })
    }
  }
  movers.sort((a, b) => (a.ay - b.ay) || (a.ax - b.ax))
  const poff = new Map<number, Int32Array>()
  for (const mo of movers) {
    if (!poff.has(mo.period)) {
      const P = mo.period
      const a = new Int32Array(P)
      for (let t = 0; t < P; t++) a[t] = Math.floor(Math.min(t, P - t) * 1536 / P)
      poff.set(P, a)
    }
  }
  return { w, h, rows, solid, swIdx, swBit: Int32Array.from(swBit), nsw, goalCx: gx, goalCy: gy, movers, poff }
}

function moverPosX(ctx: Ctx, m: Mover, f: number): number {
  if (m.axis === 0) return m.ax * CELL + ctx.poff.get(m.period)![f % m.period]
  return m.ax * CELL
}
function moverPosY(ctx: Ctx, m: Mover, f: number): number {
  if (m.axis === 1) return m.ay * CELL + ctx.poff.get(m.period)![f % m.period]
  return m.ay * CELL
}

// Compute switch contact bits, spike contact and goal contact for the player's rect.
function contactBits(ctx: Ctx, x: number, y: number): number {
  const cx0 = x >> 8
  const cx1 = (x + 191) >> 8
  const cy0 = y >> 8
  const cy1 = (y + 255) >> 8
  let bits = 0
  for (let cy = cy0; cy <= cy1; cy++) {
    if (cy < 0 || cy >= ctx.h) continue
    const row = ctx.rows[cy]
    for (let cx = cx0; cx <= cx1; cx++) {
      if (cx < 0 || cx >= ctx.w) continue
      const ch = row[cx]
      if (ch !== '1' && ch !== '2' && ch !== '3') continue
      if (x < cx * 256 + 232 && x + 192 > cx * 256 + 24 && y < cy * 256 + 256 && y + 256 > cy * 256 + 32) {
        const i = ctx.swIdx[cy * ctx.w + cx]
        if (i >= 0) bits |= 1 << i
      }
    }
  }
  return bits
}

function touchesSpikeOrGoal(ctx: Ctx, x: number, y: number): number {
  // bit0 spike, bit1 goal
  const cx0 = x >> 8
  const cx1 = (x + 191) >> 8
  const cy0 = y >> 8
  const cy1 = (y + 255) >> 8
  let r = 0
  for (let cy = cy0; cy <= cy1; cy++) {
    if (cy < 0 || cy >= ctx.h) continue
    const row = ctx.rows[cy]
    for (let cx = cx0; cx <= cx1; cx++) {
      if (cx < 0 || cx >= ctx.w) continue
      const ch = row[cx]
      if (ch !== '^' && ch !== 'G') continue
      if (x < cx * 256 + 232 && x + 192 > cx * 256 + 24 && y < cy * 256 + 256 && y + 256 > cy * 256 + 32) {
        if (ch === '^') r |= 1
        else r |= 2
      }
    }
  }
  return r
}

function solidAt(ctx: Ctx, mask: number, cx: number, cy: number): boolean {
  if (cx < 0 || cx >= ctx.w) return true
  if (cy < 0) return true
  if (cy >= ctx.h) return false
  return ctx.solid[mask][cy * ctx.w + cx] !== 0
}

function solidRow(ctx: Ctx, mask: number, row: number, cx0: number, cx1: number): boolean {
  if (row < 0) return true
  if (row >= ctx.h) return false
  const base = row * ctx.w
  const sm = ctx.solid[mask]
  for (let cx = cx0; cx <= cx1; cx++) {
    if (cx < 0 || cx >= ctx.w) return true
    if (sm[base + cx]) return true
  }
  return false
}

function stepSim(ctx: Ctx, s: St, input: number, f: number): StepOut {
  const dir = ((input & 2) ? 1 : 0) - ((input & 1) ? 1 : 0)
  const jump = (input & 4) !== 0
  const run = (input & 8) !== 0

  let vx = s.vx
  let vy = s.vy
  // 1. horizontal acceleration
  if (dir !== 0) {
    const target = dir * (run ? 32 : 18)
    let d = 1
    if (s.g && dir * vx < 0) d = 3
    if (vx < target) vx = Math.min(target, vx + d)
    else if (vx > target) vx = Math.max(target, vx - d)
  } else if (s.g) {
    if (vx > 0) vx = Math.max(0, vx - 2)
    else if (vx < 0) vx = Math.min(0, vx + 2)
  }

  // jump from ground on the rising edge of the jump key
  if (s.g && jump && !s.pj) vy = Math.abs(vx) >= 25 ? -67 : -59
  if (vy < -36 && !s.b && !jump) vy = -36
  vy = vy < 0 ? vy + 2 : vy + 3
  if (vy > 80) vy = 80

  // platform riding displacement
  let ex = 0
  let ey = 0
  if (s.g) {
    const oldFoot = s.y + 256
    for (let i = 0; i < ctx.movers.length; i++) {
      const m = ctx.movers[i]
      if (m.kind !== 0) continue
      const py = moverPosY(ctx, m, f - 1)
      if (oldFoot !== py) continue
      const px = moverPosX(ctx, m, f - 1)
      if (s.x < px + m.w * 256 && s.x + PW > px) {
        ex = moverPosX(ctx, m, f) - px
        ey = moverPosY(ctx, m, f) - py
        break
      }
    }
  }

  const dx = vx + ex
  const dy = vy + ey
  const mask = s.mask
  let x = s.x
  let y = s.y

  // 2. static collision: horizontal
  if (dx > 0) {
    const nx = x + dx
    const col = (nx + 191) >> 8
    const r0 = y >> 8
    const r1 = (y + 255) >> 8
    let hit = false
    if (col >= ctx.w) hit = true
    else if (col < 0) hit = true
    else {
      for (let r = r0; r <= r1; r++) {
        if (r < 0) { hit = true; break }
        if (r >= ctx.h) continue
        if (ctx.solid[mask][r * ctx.w + col]) { hit = true; break }
      }
    }
    if (hit) {
      x = col * 256 - 192
      vx = 0
    } else {
      x = nx
    }
  } else if (dx < 0) {
    const nx = x + dx
    const col = nx >> 8
    const r0 = y >> 8
    const r1 = (y + 255) >> 8
    let hit = false
    if (col < 0) hit = true
    else {
      for (let r = r0; r <= r1; r++) {
        if (r < 0) { hit = true; break }
        if (r >= ctx.h) continue
        if (ctx.solid[mask][r * ctx.w + col]) { hit = true; break }
      }
    }
    if (hit) {
      x = (col + 1) * 256
      vx = 0
    } else {
      x = nx
    }
  }

  // 2. static collision: vertical
  let grounded = 0
  let bouncing = s.b
  let ny = y + dy
  if (dy < 0) {
    const row = ny >> 8
    if (ny < 0) {
      ny = 0
      vy = 0
    } else {
      const cx0 = x >> 8
      const cx1 = (x + 191) >> 8
      if (solidRow(ctx, mask, row, cx0, cx1)) {
        ny = (row + 1) * 256
        vy = 0
      }
    }
  } else {
    const row = (ny + 255) >> 8
    if (row < ctx.h) {
      const top = row * 256
      const oldBottom = y + 256
      const cx0 = x >> 8
      const cx1 = (x + 191) >> 8
      let landed = false
      let bounced = false
      for (let cx = cx0; cx <= cx1; cx++) {
        let ch = ''
        if (cx < 0 || cx >= ctx.w) ch = '#'
        else ch = ctx.rows[row][cx]
        if (ch === '#') landed = true
        else if (ch === 'R') { if ((mask & 1) === 0) landed = true }
        else if (ch === 'B') { if ((mask & 2) === 0) landed = true }
        else if (ch === 'Y') { if ((mask & 4) === 0) landed = true }
        else if (ch === 'r') { if ((mask & 1) !== 0) landed = true }
        else if (ch === 'b') { if ((mask & 2) !== 0) landed = true }
        else if (ch === 'y') { if ((mask & 4) !== 0) landed = true }
        else if (ch === '=') {
          if (oldBottom <= top) landed = true
        } else if (ch === '*') {
          if (oldBottom <= top) {
            bounced = true
            break
          }
        }
      }
      if (bounced) {
        ny = top - 256
        vy = -92
        grounded = 0
        bouncing = 1
      } else if (landed) {
        ny = top - 256
        vy = 0
        grounded = 1
        bouncing = 0
      }
    }
  }
  y = ny

  // 3. moving objects
  const oldFoot = s.y + 256
  for (let i = 0; i < ctx.movers.length; i++) {
    const m = ctx.movers[i]
    const px = moverPosX(ctx, m, f)
    const py = moverPosY(ctx, m, f)
    const pw = m.w * 256
    const ph = m.h * 256
    if (m.kind === 0) {
      if (oldFoot > moverPosY(ctx, m, f - 1)) continue
      if (!(x < px + pw && x + PW > px)) continue
      if (!(y + PH >= py)) continue
      if (vy < 0) continue
      const alignedY = py - 256
      const headRow = Math.floor(alignedY / 256)
      if (alignedY < 0 || solidRow(ctx, mask, headRow, x >> 8, (x + 191) >> 8)) {
        return { s: null, status: ST_CRUSHED }
      }
      y = alignedY
      vy = 0
      grounded = 1
      bouncing = 0
    } else {
      const overlap = x < px + pw && x + PW > px && y < py + ph && y + PH > py
      if (!overlap) continue
      if (oldFoot <= moverPosY(ctx, m, f - 1) && vy >= 0) {
        const alignedY = py - 256
        const headRow = Math.floor(alignedY / 256)
        if (alignedY < 0 || solidRow(ctx, mask, headRow, x >> 8, (x + 191) >> 8)) {
          return { s: null, status: ST_CRUSHED }
        }
        y = alignedY
        vy = -68
        grounded = 0
        bouncing = 1
      } else {
        return { s: null, status: ST_ENEMY }
      }
    }
  }
  if (y >= ctx.h * 256) return { s: null, status: ST_PIT }

  // 4. hazards, goal, switches
  const sg = touchesSpikeOrGoal(ctx, x, y)
  const spike = (sg & 1) !== 0
  const goal = (sg & 2) !== 0
  const curSw = contactBits(ctx, x, y)
  const prevSw = contactBits(ctx, s.x, s.y)
  const entered = curSw & ~prevSw
  let newMask = mask
  if (entered !== 0) {
    let cols = 0
    for (let i = 0; i < ctx.nsw; i++) {
      if (entered & (1 << i)) cols |= ctx.swBit[i]
    }
    newMask = mask ^ cols
    if (grounded) {
      // re-check support under the new mask
      const row = (y >> 8) + 1
      let supported = false
      for (let cx = x >> 8; cx <= (x + 191) >> 8; cx++) {
        if (cx < 0 || cx >= ctx.w) continue
        if (row < ctx.h) {
          const ch = ctx.rows[row][cx]
          if (ch === '=' || (row >= 0 && ctx.solid[newMask][row * ctx.w + cx])) supported = true
        }
      }
      if (!supported) {
        for (let i = 0; i < ctx.movers.length; i++) {
          const m = ctx.movers[i]
          if (m.kind !== 0) continue
          const py = moverPosY(ctx, m, f)
          const px = moverPosX(ctx, m, f)
          if (y + 256 === py && x < px + m.w * 256 && x + PW > px) {
            supported = true
            break
          }
        }
      }
      if (!supported) grounded = 0
    }
    // crushed by newly solid cells
    let crushed = false
    for (let cy = y >> 8; cy <= (y + 255) >> 8; cy++) {
      for (let cx = x >> 8; cx <= (x + 191) >> 8; cx++) {
        if (cx < 0 || cx >= ctx.w || cy < 0 || cy >= ctx.h) continue
        if (ctx.solid[newMask][cy * ctx.w + cx]) crushed = true
      }
    }
    if (crushed) return { s: null, status: ST_CRUSHED }
  }
  if (spike) return { s: null, status: ST_SPIKES }
  if (goal) return { s: null, status: ST_WON }
  if (f >= MAXF) return { s: null, status: ST_TIMEOUT }

  return {
    s: { x, y, vx, vy, g: grounded, b: bouncing, mask: newMask, pj: jump ? 1 : 0 },
    status: ST_PLAYING,
  }
}

function initialState(ctx: Ctx): St {
  let sx = 0
  let sy = 0
  for (let y = 0; y < ctx.h; y++) {
    const k = ctx.rows[y].indexOf('S')
    if (k >= 0) { sx = k; sy = y; break }
  }
  return { x: sx * 256 + 32, y: sy * 256, vx: 0, vy: 0, g: 1, b: 0, mask: 0, pj: 0 }
}

function heuristicField(ctx: Ctx): Float32Array {
  const N = ctx.w * ctx.h
  const dist = new Float32Array(N).fill(Infinity)
  const goal = ctx.goalCy * ctx.w + ctx.goalCx
  dist[goal] = 0
  // Simple Dijkstra with 4-neighbour cell moves (optimistic, ignores bricks/spikes).
  const heap: number[] = [goal]
  while (heap.length) {
    let bi = 0
    for (let i = 1; i < heap.length; i++) if (dist[heap[i]] < dist[heap[bi]]) bi = i
    const cur = heap[bi]
    heap[bi] = heap[heap.length - 1]
    heap.pop()
    const cx = cur % ctx.w
    const cy = (cur / ctx.w) | 0
    const d = dist[cur]
    for (let k = 0; k < 4; k++) {
      const nx = cx + (k === 0 ? -1 : k === 1 ? 1 : 0)
      const ny = cy + (k === 2 ? -1 : k === 3 ? 1 : 0)
      if (nx < 0 || nx >= ctx.w || ny < 0 || ny >= ctx.h) continue
      const ch = ctx.rows[ny][nx]
      if (ch === '#') continue
      let c = 8
      if (k === 2) c = 5
      else if (k === 3) c = 2
      if (d + c < dist[ny * ctx.w + nx]) {
        dist[ny * ctx.w + nx] = d + c
        heap.push(ny * ctx.w + nx)
      }
    }
  }
  return dist
}

function heuristicField2(ctx: Ctx): Float32Array {
  const N = ctx.w * ctx.h
  const D = new Float32Array(N * 8).fill(Infinity)
  const heapF: number[] = []
  const heapS: number[] = []
  const goalBase = (ctx.goalCy * ctx.w + ctx.goalCx) * 8
  for (let m = 0; m < 8; m++) {
    D[goalBase + m] = 0
    heapF.push(0); heapS.push(goalBase + m)
  }
  const push = (f: number, v: number) => {
    let i = heapF.length
    heapF.push(f); heapS.push(v)
    while (i > 0) {
      const p = (i - 1) >> 1
      if (heapF[p] <= f) break
      heapF[i] = heapF[p]; heapS[i] = heapS[p]
      i = p
    }
    heapF[i] = f; heapS[i] = v
  }
  const pop = () => {
    const v0 = heapS[0]
    const f0 = heapF.pop()!
    const v1 = heapS.pop()!
    if (heapF.length) {
      let i = 0
      const n = heapF.length
      for (;;) {
        let c = i * 2 + 1
        if (c >= n) break
        if (c + 1 < n && heapF[c + 1] < heapF[c]) c++
        if (heapF[c] >= f0) break
        heapF[i] = heapF[c]; heapS[i] = heapS[c]
        i = c
      }
      heapF[i] = f0; heapS[i] = v1
    }
    return v0
  }
  const swCell = new Int8Array(N).fill(-1)
  for (let i = 0; i < ctx.nsw; i++) {
    // find cell of switch by scanning (cheap: use swIdx inverse)
    const sw = ctx.swIdx.indexOf(i)
    swCell[sw] = ctx.swBit[i]
  }
  while (heapF.length) {
    const cur = pop()
    const d = D[cur]
    const cell = cur >> 3
    const m = cur & 7
    const cx = cell % ctx.w
    const cy = (cell / ctx.w) | 0
    if (swCell[cell] >= 0) {
      const nm = m ^ swCell[cell]
      const ni = cell * 8 + nm
      if (d < D[ni]) { D[ni] = d; push(d, ni) }
    }
    for (let k = 0; k < 4; k++) {
      const nx = cx + (k === 0 ? -1 : k === 1 ? 1 : 0)
      const ny = cy + (k === 2 ? -1 : k === 3 ? 1 : 0)
      if (nx < 0 || nx >= ctx.w || ny < 0 || ny >= ctx.h) continue
      const ncell = ny * ctx.w + nx
      if (ctx.solid[m][ncell]) continue
      const c = k === 0 || k === 1 ? 8 : (k === 2 ? 5 : 2)
      const ni = ncell * 8 + m
      if (d + c < D[ni]) { D[ni] = d + c; push(d + c, ni) }
    }
  }
  return D
}

function stateKey(s: St, phase: number): string {
  return s.x + ',' + s.y + ',' + s.vx + ',' + s.vy + ',' + s.g + ',' + s.b + ',' + s.mask + ',' + s.pj + ',' + phase
}

function compressActions(actions: number[]): Move[] {
  const out: Move[] = []
  for (const a of actions) {
    if (out.length && out[out.length - 1][1] === a) out[out.length - 1][0]++
    else out.push([1, a])
  }
  return out
}

class MinHeap {
  f: number[] = []
  v: number[] = []
  push(f: number, v: number): void {
    const fs = this.f, vs = this.v
    let i = fs.length
    fs.push(f); vs.push(v)
    while (i > 0) {
      const p = (i - 1) >> 1
      if (fs[p] <= f) break
      fs[i] = fs[p]; vs[i] = vs[p]
      i = p
    }
    fs[i] = f; vs[i] = v
  }
  pop(): number {
    const fs = this.f, vs = this.v
    const v0 = vs[0]
    const f0 = fs.pop()!
    const v1 = vs.pop()!
    if (fs.length) {
      let i = 0
      const n = fs.length
      for (;;) {
        let c = i * 2 + 1
        if (c >= n) break
        if (c + 1 < n && fs[c + 1] < fs[c]) c++
        if (fs[c] >= f0) break
        fs[i] = fs[c]; vs[i] = vs[c]
        i = c
      }
      fs[i] = f0; vs[i] = v1
    }
    return v0
  }
  get length(): number { return this.f.length }
}

const ACTIONS = [0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14]

function lcm(a: number, b: number): number { return a / gcd(a, b) * b }
function gcd(a: number, b: number): number { while (b) { const t = a % b; a = b; b = t } return a }

// ---------------- anchor-graph abstract planner (maps without moving objects) ----------------

type AEdge = { w: number; prog: number[] }
type Anchor = { cx: number; cy: number; mask: number; x: number; y: number; goal: number }

function anchorPlan(ctx: Ctx, t0: number, deadline: number): number[] | null {
  const anchors: Anchor[] = []
  const amap = new Map<string, number>()
  for (let mask = 0; mask < 8; mask++) for (let cy = 0; cy < ctx.h; cy++) for (let cx = 0; cx < ctx.w; cx++) {
    const x = cx * 256 + 32, y = cy * 256
    if (ctx.solid[mask][cy * ctx.w + cx]) continue
    const s: St = { x, y, vx: 0, vy: 0, g: 1, b: 0, mask, pj: 0 }
    const o = stepSim(ctx, s, 0, 1)
    if (o.status === ST_WON) {
      amap.set(cx + ',' + cy + ',' + mask, anchors.length)
      anchors.push({ cx, cy, mask, x, y, goal: 1 })
    } else if (o.status === 0 && o.s && o.s.g === 1 && o.s.x === x && o.s.y === y && o.s.mask === mask) {
      amap.set(cx + ',' + cy + ',' + mask, anchors.length)
      anchors.push({ cx, cy, mask, x, y, goal: 0 })
    }
  }
  let scx = -1, scy = -1
  for (let y = 0; y < ctx.h && scx < 0; y++) { const k = ctx.rows[y].indexOf('S'); if (k >= 0) { scx = k; scy = y } }
  if (scx < 0) return null
  const sii = amap.get(scx + ',' + scy + ',0')
  if (sii === undefined) return null

  const byRow = new Map<string, number[]>()
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i]
    const k = a.cy + ',' + a.mask
    let arr = byRow.get(k)
    if (!arr) { arr = []; byRow.set(k, arr) }
    arr.push(i)
  }
  for (const arr of byRow.values()) arr.sort((p, q) => anchors[p].x - anchors[q].x)
  const aid = (s: St): number => {
    if (!s.g) {
      const v = amap.get(((s.x + 96) >> 8) + ',' + ((s.y + 128) >> 8) + ',' + s.mask)
      return v === undefined ? -1 : v
    }
    const ex = amap.get(((s.x + 96) >> 8) + ',' + ((s.y + 128) >> 8) + ',' + s.mask)
    if (ex !== undefined) return ex
    const arr = byRow.get(((s.y + 128) >> 8) + ',' + s.mask)
    if (!arr) return -1
    let lo = 0, hi = arr.length - 1
    while (lo < hi) { const mid = (lo + hi) >> 1; if (anchors[arr[mid]].x < s.x) lo = mid + 1; else hi = mid }
    let bi = arr[lo], bd = Math.abs(anchors[bi].x - s.x)
    if (lo > 0) { const t = arr[lo - 1], d = Math.abs(anchors[t].x - s.x); if (d < bd) { bd = d; bi = t } }
    return bd <= 400 ? bi : -1
  }

  const edges: Map<number, AEdge>[] = anchors.map(() => new Map<number, AEdge>())
  const win: (AEdge | null)[] = new Array(anchors.length).fill(null)

  function tryProg(startState: St, id: number, inputs: number[], maxF: number, baseF: number): void {
    let s = startState
    for (let i = 1; i <= maxF; i++) {
      const o = stepSim(ctx, s, inputs[i - 1], i)
      if (o.status === ST_WON) {
        if (!win[id] || i + baseF < win[id]!.w) win[id] = { w: i + baseF, prog: inputs.slice(0, i) }
        return
      }
      if (!o.s) return
      s = o.s
      if (s.g && i > 1) {
        const t = aid(s)
        if (t >= 0 && t !== id) {
          const m = edges[id]
          const prev = m.get(t)
          if (!prev || i + baseF < prev.w) m.set(t, { w: i + baseF, prog: inputs.slice(0, i) })
        }
      }
    }
  }

  const PRES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64]
  const HOLDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 26, 30, 36, 45, 60]
  for (let ai = 0; ai < anchors.length; ai++) {
    if ((ai & 3) === 0 && performance.now() > deadline) return null
    const a = anchors[ai]
    const st: St = { x: a.x, y: a.y, vx: 0, vy: 0, g: 1, b: 0, mask: a.mask, pj: 0 }
    for (const dir of [1, -1]) for (const run of [0, 1]) {
      const db = dir > 0 ? 2 : 1
      const base = db | (run ? 8 : 0)
      tryProg(st, ai, new Array(260).fill(base), 260, 0)
      for (const pre of PRES) {
        for (const hold of HOLDS) {
          const inputs: number[] = []
          for (let i = 0; i < pre; i++) inputs.push(base)
          for (let i = 0; i < 260 - pre; i++) inputs.push(base | (i < hold ? 4 : 0))
          tryProg(st, ai, inputs, 260, 0)
        }
      }
    }
    for (const hold of HOLDS) {
      const inputs: number[] = []
      for (let i = 0; i < 120; i++) inputs.push(i < hold ? 4 : 0)
      tryProg(st, ai, inputs, 120, 0)
    }
  }

  const toGoal: number[] = new Array(anchors.length).fill(Infinity)
  const rev: Array<Array<[number, number]>> = anchors.map(() => [])
  for (let i = 0; i < anchors.length; i++) for (const [v, e] of edges[i]) rev[v].push([i, e.w])
  for (let i = 0; i < anchors.length; i++) if (win[i]) toGoal[i] = win[i]!.w
  const hq: number[] = []
  for (let i = 0; i < anchors.length; i++) if (toGoal[i] < Infinity) hq.push(i)
  for (let it = 0; it < 400000 && hq.length; it++) {
    let bi = 0
    for (let k = 1; k < hq.length; k++) if (toGoal[hq[k]] < toGoal[hq[bi]]) bi = k
    const u = hq[bi]; hq[bi] = hq[hq.length - 1]; hq.pop()
    for (const [p, w] of rev[u]) if (toGoal[u] + w < toGoal[p]) { toGoal[p] = toGoal[u] + w; hq.push(p) }
  }
  if (toGoal[sii] === Infinity) return null

  let state = initialState(ctx)
  let frame = 0
  const actions: number[] = []

  function applyFrom(st: St, prog: number[], baseFrame: number): { s: St | null; st: number; f: number } {
    let s = st, f = baseFrame
    for (let i = 0; i < prog.length; i++) {
      const o = stepSim(ctx, s, prog[i], f + 1)
      f++
      if (o.status === ST_WON) return { s: null, st: ST_WON, f }
      if (!o.s) return { s: null, st: o.status, f }
      s = o.s
    }
    return { s, st: 0, f }
  }

  const NOJUMP = [0, 1, 2, 8, 9, 10]
  function keyRaw(s: St): string {
    return s.x + ',' + s.y + ',' + s.vx + ',' + s.vy + ',' + s.g + ',' + s.b + ',' + s.mask + ',' + s.pj
  }

  function normalizeAndApply(prog: number[], accept: (s: St) => boolean): boolean {
    const seenQ = new Set<string>()
    const q: { s: St; par: number; a: number }[] = [{ s: state, par: -1, a: 0 }]
    seenQ.add(keyRaw(state))
    let qi = 0
    while (qi < q.length) {
      if ((qi & 1023) === 0 && performance.now() > deadline) return false
      const node = q[qi]
      const s = node.s
      if (s.g === 1 && s.vx === 0 && s.vy === 0 && s.b === 0 && s.pj === 0) {
        const r = applyFrom(s, prog, frame)
        if (r.st === ST_WON) {
          const acts: number[] = []
          let p = qi
          while (q[p].par >= 0) { acts.push(q[p].a); p = q[p].par }
          acts.reverse()
          actions.push(...acts, ...prog.slice(0, r.f - frame))
          frame = r.f
          return true
        }
        if (r.s && accept(r.s)) {
          const acts: number[] = []
          let p = qi
          while (q[p].par >= 0) { acts.push(q[p].a); p = q[p].par }
          acts.reverse()
          actions.push(...acts, ...prog)
          frame += acts.length + prog.length
          state = r.s
          return true
        }
      }
      for (const a of NOJUMP) {
        const o = stepSim(ctx, s, a, frame + 1)
        if (!o.s) continue
        const k = keyRaw(o.s)
        if (seenQ.has(k)) continue
        seenQ.add(k)
        q.push({ s: o.s, par: qi, a })
      }
      qi++
    }
    return false
  }

  let dfsNodes = 0
  function dfs(u: number): boolean {
    dfsNodes++
    if (dfsNodes > 20000) return false
    if (performance.now() > deadline) return false
    const W = win[u]
    if (W) {
      const sv = state, sf = frame, sl = actions.length
      if (normalizeAndApply(W.prog, () => false)) return true
      state = sv; frame = sf; actions.length = sl
    }
    const cands: [number, AEdge][] = []
    for (const [v, e] of edges[u]) if (toGoal[v] < toGoal[u]) cands.push([v, e])
    cands.sort((a, b) => (a[1].w + toGoal[a[0]]) - (b[1].w + toGoal[b[0]]))
    for (const [v, e] of cands) {
      const sv = state, sf = frame, sl = actions.length
      const target = anchors[v]
      const accept = (s: St): boolean => {
        const id = aid(s)
        if (id < 0) return false
        if (anchors[id].mask !== target.mask) return false
        if (Math.abs(anchors[id].cy - target.cy) > 1) return false
        if (toGoal[id] > toGoal[v] + 2) return false
        return true
      }
      if (normalizeAndApply(e.prog, accept)) {
        if (dfs(v)) return true
      }
      state = sv; frame = sf; actions.length = sl
    }
    return false
  }
  if (dfs(sii)) return actions
  return actions
}

// ---------------- beam search (heuristic field + quantized diversity) ----------------

type Link = { p: Link | null; a: number }

function hashState(s: St, phase: number): number {
  let h = 2166136261
  h = Math.imul(h ^ s.x, 16777619)
  h = Math.imul(h ^ s.y, 16777619)
  h = Math.imul(h ^ s.vx, 16777619)
  h = Math.imul(h ^ s.vy, 16777619)
  h = Math.imul(h ^ (s.g | (s.b << 1) | (s.mask << 2) | (s.pj << 5)), 16777619)
  h = Math.imul(h ^ phase, 16777619)
  return h >>> 1
}

function beamSearch(ctx: Ctx, field: Float32Array, opt: { K: number; qx: number; qvx: number; qvy: number; cw: number; ap: number }, deadline: number): number[] | null {
  let L = 1
  for (const m of ctx.movers) L = lcm(L, m.period)
  const gx = ctx.goalCx * 256 + 128
  const gy = ctx.goalCy * 256 + 140
  const hfun = (s: St): number => {
    const cx = (s.x + 96) >> 8
    const cy = (s.y + 128) >> 8
    const d = field[(cy * ctx.w + cx) * 8 + s.mask]
    return d === Infinity ? 1e6 : d
  }
  const score = (s: St): number => {
    const cont = (Math.abs(s.x + 96 - gx) + Math.abs(s.y + 128 - gy)) / 32
    return hfun(s) + opt.cw * cont + (s.g ? 0 : opt.ap)
  }
  const qkey = (s: St): string => {
    return (s.x >> opt.qx) + ',' + (s.y >> opt.qx) + ',' + (s.vx >> opt.qvx) + ',' + (s.vy >> opt.qvy) + ',' + s.g + ',' + s.b + ',' + s.mask + ',' + s.pj
  }

  let frontier: { s: St; link: Link | null }[] = [{ s: initialState(ctx), link: null }]
  const seen = new Set<number>()
  seen.add(hashState(frontier[0].s, 0))
  for (let f = 0; f < 3600; f++) {
    if ((f & 3) === 0 && performance.now() > deadline) return null
    const cand: { s: St; link: Link; score: number }[] = []
    const layerSeen = new Set<number>()
    for (let ni = 0; ni < frontier.length; ni++) {
      const node = frontier[ni]
      for (let ai = 0; ai < ACTIONS.length; ai++) {
        const a = ACTIONS[ai]
        const out = stepSim(ctx, node.s, a, f + 1)
        if (out.status === ST_WON) {
          const acts: number[] = [a]
          let l = node.link
          while (l) { acts.push(l.a); l = l.p }
          acts.reverse()
          return acts
        }
        if (!out.s) continue
        const ns = out.s
        const k = hashState(ns, (f + 1) % L)
        if (seen.has(k) || layerSeen.has(k)) continue
        layerSeen.add(k)
        cand.push({ s: ns, link: { p: node.link, a }, score: score(ns) })
      }
    }
    if (!cand.length) return null
    cand.sort((p, q) => p.score - q.score)
    const chosen: { s: St; link: Link; score: number }[] = []
    const qs = new Set<string>()
    for (let i = 0; i < cand.length; i++) {
      const c = cand[i]
      const q = qkey(c.s)
      if (qs.has(q)) continue
      qs.add(q)
      chosen.push(c)
      if (chosen.length >= opt.K) break
    }
    frontier = new Array(chosen.length)
    for (let i = 0; i < chosen.length; i++) {
      frontier[i] = { s: chosen[i].s, link: chosen[i].link }
      seen.add(hashState(chosen[i].s, (f + 1) % L))
    }
  }
  return null
}

function replayWin(ctx: Ctx, acts: number[]): boolean {
  let s = initialState(ctx)
  for (let i = 0; i < acts.length; i++) {
    const o = stepSim(ctx, s, acts[i], i + 1)
    if (o.status === ST_WON) return i === acts.length - 1
    if (!o.s) return false
    s = o.s
  }
  return false
}

export function solve(map: Level, budget: { timeMs: number }): Move[] {
  const t0 = performance.now()
  const total = budget && budget.timeMs ? budget.timeMs : 30000
  const hard = t0 + total - 1300
  const ctx = buildCtx(map)

  if (ctx.movers.length === 0) {
    const anchorDeadline = t0 + Math.max(1000, total * 0.82 - 1300)
    let plan: number[] | null = null
    try { plan = anchorPlan(ctx, t0, anchorDeadline) } catch (e) { plan = null }
    if (plan && plan.length && replayWin(ctx, plan)) return compressActions(plan)
  }

  const field = heuristicField2(ctx)
  const configs = [
    { K: 3000, qx: 5, qvx: 2, qvy: 3, cw: 0.25, ap: 10 },
    { K: 8000, qx: 5, qvx: 2, qvy: 3, cw: 0.25, ap: 10 },
    { K: 3000, qx: 4, qvx: 2, qvy: 3, cw: 0.25, ap: 10 },
    { K: 3000, qx: 6, qvx: 2, qvy: 3, cw: 0.25, ap: 10 },
  ]
  for (let ci = 0; ci < configs.length; ci++) {
    const now = performance.now()
    if (now > hard - 300) break
    const remaining = hard - now
    // share remaining time across the remaining configs (first gets up to half)
    const share = ci === 0 ? 0.5 : 1.0
    const dl = now + remaining * share
    let res: number[] | null = null
    try { res = beamSearch(ctx, field, configs[ci], dl) } catch (e) { res = null }
    if (res && res.length && replayWin(ctx, res)) return compressActions(res)
  }
  return []
}

export const __dev = { buildCtx, stepSim, initialState, contactBits, touchesSpikeOrGoal, ST_WON, ST_PLAYING, heuristicField, heuristicField2, anchorPlan, beamSearch }
