type Motion = { x: number; y: number; axis: 'x' | 'y'; period: number }
type Level = {
  version: string
  name: string
  rows: string[]
  motion?: Motion[]
}
type Move = [frames: number, keys: number]

// Cell type constants
const CELL_EMPTY = 0
const CELL_SOLID = 1
const CELL_THIN = 2
const CELL_SPRING = 3
const CELL_SPIKE = 4
const CELL_GOAL = 5
const CELL_SW1 = 6
const CELL_SW2 = 7
const CELL_SW3 = 8
const CELL_R_UPPER = 9
const CELL_R_LOWER = 10
const CELL_B_UPPER = 11
const CELL_B_LOWER = 12
const CELL_Y_UPPER = 13
const CELL_Y_LOWER = 14

// Status constants
const STATUS_PLAYING = 0
const STATUS_WON = 1
const STATUS_PIT = 2
const STATUS_SPIKES = 3
const STATUS_CRUSHED = 4
const STATUS_ENEMY = 5
const STATUS_TIMEOUT = 6

const MAX_FRAMES = 3600
const INF_DIST = 1000000
const MAX_CLIMB = 8
const NUM_CLIMB = MAX_CLIMB + 1

interface MovingObj {
  isPlat: boolean // true = '<', false = '>'
  anchorCol: number
  anchorRow: number
  axisY: boolean
  period: number
  posX: Int32Array
  posY: Int32Array
}

interface CompiledMap {
  w: number
  h: number
  size: number
  cells: Uint8Array
  solidByMask: Uint8Array[]
  startX: number
  startY: number
  goalCol: number
  goalRow: number
  movers: MovingObj[]
  plats: MovingObj[]
  hasSwitches: boolean
  hasSpikes: boolean
  hasSprings: boolean
  phasePeriod: number
  localPeriodNear: Uint16Array // BFS through non-# cells, radius 8
  localPeriodWide: Uint16Array // BFS through non-# cells, radius 16
  tightZone: Uint8Array // 1 if cell is near spikes/low ceiling/ledge for 1-frame takeoff precision
  distClimb: Int32Array // (mask * size + idx) * NUM_CLIMB + climb
  lbTable: Int32Array
}

interface SimState {
  frame: number
  x: number
  y: number
  vx: number
  vy: number
  grounded: number
  bouncing: number
  prevJump: number
  mask: number
  status: number
}

interface SeedState {
  state: SimState
  prefixMoves: Move[]
}

function gcd(a: number, b: number): number {
  while (b !== 0) {
    const t = a % b
    a = b
    b = t
  }
  return a
}

function lcm(a: number, b: number): number {
  return (a / gcd(a, b)) * b
}

class IntMinHeap {
  prio: Int32Array
  data: Int32Array
  size: number

  constructor(cap: number) {
    this.prio = new Int32Array(cap)
    this.data = new Int32Array(cap)
    this.size = 0
  }

  clear(): void {
    this.size = 0
  }

  push(p: number, d: number): void {
    let i = this.size
    if (i >= this.prio.length) {
      const nextCap = this.prio.length * 2
      const np = new Int32Array(nextCap)
      const nd = new Int32Array(nextCap)
      np.set(this.prio)
      nd.set(this.data)
      this.prio = np
      this.data = nd
    }
    this.size = i + 1
    const prio = this.prio
    const data = this.data
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (prio[parent] <= p) break
      prio[i] = prio[parent]
      data[i] = data[parent]
      i = parent
    }
    prio[i] = p
    data[i] = d
  }

  pop(): number {
    const res = this.data[0]
    const n = this.size - 1
    this.size = n
    if (n > 0) {
      const prio = this.prio
      const data = this.data
      const lastP = prio[n]
      const lastD = data[n]
      let i = 0
      const half = n >> 1
      while (i < half) {
        let child = (i << 1) + 1
        const right = child + 1
        if (right < n && prio[right] < prio[child]) child = right
        if (lastP <= prio[child]) break
        prio[i] = prio[child]
        data[i] = data[child]
        i = child
      }
      prio[i] = lastP
      data[i] = lastD
    }
    return res
  }
}

function computeLocalPeriodsBFS(
  w: number,
  h: number,
  cells: Uint8Array,
  movers: MovingObj[],
  radius: number
): Uint16Array {
  const size = w * h
  const out = new Uint16Array(size)
  out.fill(1)
  if (movers.length === 0) return out

  const q = new Int32Array(size)
  const dist = new Int16Array(size)

  for (let i = 0; i < movers.length; i++) {
    const m = movers[i]
    dist.fill(-1)
    let head = 0
    let tail = 0

    const minC = Math.max(0, m.anchorCol)
    const maxC = Math.min(
      w - 1,
      m.anchorCol + (m.isPlat ? (m.axisY ? 1 : 4) : m.axisY ? 0 : 3)
    )
    const minR = Math.max(0, m.anchorRow - 1)
    const maxR = Math.min(h - 1, m.anchorRow + (m.axisY ? 3 : 0))

    for (let r = minR; r <= maxR; r++) {
      for (let c = minC; c <= maxC; c++) {
        const idx = r * w + c
        if (dist[idx] === -1) {
          dist[idx] = 0
          q[tail++] = idx
        }
      }
    }

    const p = m.period
    while (head < tail) {
      const idx = q[head++]
      const d = dist[idx]
      out[idx] = lcm(out[idx], p)
      if (d >= radius) continue
      const r = (idx / w) | 0
      const c = idx - r * w
      if (c > 0) {
        const ni = idx - 1
        if (dist[ni] === -1 && cells[ni] !== CELL_SOLID) {
          dist[ni] = d + 1
          q[tail++] = ni
        }
      }
      if (c + 1 < w) {
        const ni = idx + 1
        if (dist[ni] === -1 && cells[ni] !== CELL_SOLID) {
          dist[ni] = d + 1
          q[tail++] = ni
        }
      }
      if (r > 0) {
        const ni = idx - w
        if (dist[ni] === -1 && cells[ni] !== CELL_SOLID) {
          dist[ni] = d + 1
          q[tail++] = ni
        }
      }
      if (r + 1 < h) {
        const ni = idx + w
        if (dist[ni] === -1 && cells[ni] !== CELL_SOLID) {
          dist[ni] = d + 1
          q[tail++] = ni
        }
      }
    }
  }
  return out
}

function computeHeuristics(
  w: number,
  h: number,
  size: number,
  cells: Uint8Array,
  solidByMask: Uint8Array[],
  goalCol: number,
  goalRow: number,
  movers: MovingObj[]
): { distClimb: Int32Array; lbTable: Int32Array } {
  const dynCap = new Uint8Array(size)
  for (let i = 0; i < movers.length; i++) {
    const m = movers[i]
    const ac = m.anchorCol
    const ar = m.anchorRow
    if (m.isPlat) {
      if (m.axisY) {
        for (let r = ar - 1; r <= ar + 2; r++) {
          if (r < 0 || r >= h) continue
          for (let c = ac; c <= ac + 1; c++) {
            if (c >= 0 && c < w && dynCap[r * w + c] < 4) dynCap[r * w + c] = 4
          }
        }
      } else {
        const r = ar - 1
        if (r >= 0 && r < h) {
          for (let c = ac; c <= ac + 4; c++) {
            if (c >= 0 && c < w && dynCap[r * w + c] < 4) dynCap[r * w + c] = 4
          }
        }
      }
    } else {
      // Enemy bounce rises 4.65 tiles (< 5 tiles) => landable platform cap = 4
      if (m.axisY) {
        for (let r = ar - 1; r <= ar + 2; r++) {
          if (r >= 0 && r < h && ac >= 0 && ac < w) {
            if (dynCap[r * w + ac] < 4) dynCap[r * w + ac] = 4
          }
        }
      } else {
        const r = ar - 1
        if (r >= 0 && r < h) {
          for (let c = ac; c <= ac + 3; c++) {
            if (c >= 0 && c < w && dynCap[r * w + c] < 4) dynCap[r * w + c] = 4
          }
        }
      }
    }
  }

  const capByMask = new Uint8Array(8 * size)
  const passByMask = new Uint8Array(8 * size)
  for (let mask = 0; mask < 8; mask++) {
    const solid = solidByMask[mask]
    const base = mask * size
    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) {
        const idx = r * w + c
        const ct = cells[idx]
        if (solid[idx] !== 0 || ct === CELL_SPIKE) {
          passByMask[base + idx] = 0
          continue
        }
        passByMask[base + idx] = 1
        let cap = dynCap[idx]
        if (r + 1 < h) {
          const belowIdx = (r + 1) * w + c
          const belowCt = cells[belowIdx]
          if (belowCt === CELL_SPRING) {
            cap = 8
          } else if (solid[belowIdx] !== 0 || belowCt === CELL_THIN) {
            if (cap < 4) cap = 4
          }
        }
        if (ct === CELL_SPRING && cap < 8) cap = 8
        capByMask[base + idx] = cap
      }
    }
  }

  const totalStates = 8 * size * NUM_CLIMB
  const dist = new Int32Array(totalStates)
  dist.fill(INF_DIST)

  const heap = new IntMinHeap(16384)
  const goalIdx = goalRow * w + goalCol

  for (let mask = 0; mask < 8; mask++) {
    const st = (mask * size + goalIdx) * NUM_CLIMB
    dist[st] = 0
    heap.push(0, st)
  }

  const swAdjMask = new Uint8Array(size)
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const idx = r * w + c
      const ct = cells[idx]
      if (ct >= CELL_SW1 && ct <= CELL_SW3) {
        let m = 1 << (ct - CELL_SW1)
        if (c > 0 && cells[idx - 1] >= CELL_SW1 && cells[idx - 1] <= CELL_SW3) {
          m |= 1 << (cells[idx - 1] - CELL_SW1)
        }
        if (c + 1 < w && cells[idx + 1] >= CELL_SW1 && cells[idx + 1] <= CELL_SW3) {
          m |= 1 << (cells[idx + 1] - CELL_SW1)
        }
        if (r > 0 && cells[idx - w] >= CELL_SW1 && cells[idx - w] <= CELL_SW3) {
          m |= 1 << (cells[idx - w] - CELL_SW1)
        }
        if (r + 1 < h && cells[idx + w] >= CELL_SW1 && cells[idx + w] <= CELL_SW3) {
          m |= 1 << (cells[idx + w] - CELL_SW1)
        }
        swAdjMask[idx] = m
      }
    }
  }

  const relax = (st: number, nd: number) => {
    if (nd < dist[st]) {
      dist[st] = nd
      heap.push(nd, st)
    }
  }

  while (heap.size > 0) {
    const st = heap.pop()
    const d = dist[st]
    const climb = st % NUM_CLIMB
    const mc = (st / NUM_CLIMB) | 0
    const mask = (mc / size) | 0
    const idx = mc - mask * size
    const r = (idx / w) | 0
    const c = idx - r * w
    const maskBase = mask * size

    const curCap = capByMask[maskBase + idx]
    if (climb > 0 && curCap >= climb) {
      relax(mc * NUM_CLIMB, d)
    }

    const ct = cells[idx]
    if (ct >= CELL_SW1 && ct <= CELL_SW3) {
      const bit = 1 << (ct - CELL_SW1)
      const prevMask1 = mask ^ bit
      if (passByMask[prevMask1 * size + idx] !== 0) {
        relax((prevMask1 * size + idx) * NUM_CLIMB + climb, d + 1)
      }
      const adj = swAdjMask[idx]
      if (adj !== bit) {
        const prevMask2 = mask ^ adj
        if (passByMask[prevMask2 * size + idx] !== 0) {
          relax((prevMask2 * size + idx) * NUM_CLIMB + climb, d + 1)
        }
      }
    }

    const isTouchTarget = ct === CELL_GOAL || (ct >= CELL_SW1 && ct <= CELL_SW3)

    if (c > 0) {
      const pIdx = idx - 1
      if (passByMask[maskBase + pIdx] !== 0) {
        const pCap = capByMask[maskBase + pIdx]
        const stepCost = pCap > 0 || curCap > 0 ? 8 : 13
        relax((maskBase + pIdx) * NUM_CLIMB + climb, d + stepCost)
      }
    }
    if (c + 1 < w) {
      const pIdx = idx + 1
      if (passByMask[maskBase + pIdx] !== 0) {
        const pCap = capByMask[maskBase + pIdx]
        const stepCost = pCap > 0 || curCap > 0 ? 8 : 13
        relax((maskBase + pIdx) * NUM_CLIMB + climb, d + stepCost)
      }
    }

    if (r + 1 < h) {
      const climbInc = isTouchTarget && climb === 0 ? 0 : 1
      const nextClimb = climb + climbInc
      if (nextClimb <= MAX_CLIMB) {
        const belowIdx = idx + w
        const belowOpen = solidByMask[mask][belowIdx] === 0
        if (passByMask[maskBase + belowIdx] !== 0) {
          relax((maskBase + belowIdx) * NUM_CLIMB + nextClimb, d + 8)
        }
        if (c > 0) {
          const blIdx = belowIdx - 1
          if (passByMask[maskBase + blIdx] !== 0 && (belowOpen || solidByMask[mask][idx - 1] === 0)) {
            relax((maskBase + blIdx) * NUM_CLIMB + nextClimb, d + 11)
          }
        }
        if (c + 1 < w) {
          const brIdx = belowIdx + 1
          if (passByMask[maskBase + brIdx] !== 0 && (belowOpen || solidByMask[mask][idx + 1] === 0)) {
            relax((maskBase + brIdx) * NUM_CLIMB + nextClimb, d + 11)
          }
        }
      }
    }

    if (r > 0 && climb === 0) {
      const aboveIdx = idx - w
      const aboveOpen = solidByMask[mask][aboveIdx] === 0
      if (passByMask[maskBase + aboveIdx] !== 0) {
        relax((maskBase + aboveIdx) * NUM_CLIMB, d + 5)
      }
      if (c > 0) {
        const alIdx = aboveIdx - 1
        if (passByMask[maskBase + alIdx] !== 0 && (aboveOpen || solidByMask[mask][idx - 1] === 0)) {
          relax((maskBase + alIdx) * NUM_CLIMB, d + 9)
        }
      }
      if (c + 1 < w) {
        const arIdx = aboveIdx + 1
        if (passByMask[maskBase + arIdx] !== 0 && (aboveOpen || solidByMask[mask][idx + 1] === 0)) {
          relax((maskBase + arIdx) * NUM_CLIMB, d + 9)
        }
      }
    }
  }

  const distClimb = new Int32Array(totalStates)
  for (let mc = 0; mc < 8 * size; mc++) {
    const off = mc * NUM_CLIMB
    let best = dist[off]
    distClimb[off] = best
    for (let k = 1; k <= MAX_CLIMB; k++) {
      const v = dist[off + k]
      if (v < best) best = v
      distClimb[off + k] = best
    }
  }

  const lbTable = new Int32Array(8 * size)
  lbTable.fill(INF_DIST)
  heap.clear()
  for (let mask = 0; mask < 8; mask++) {
    const st = mask * size + goalIdx
    lbTable[st] = 0
    heap.push(0, st)
  }
  while (heap.size > 0) {
    const st = heap.pop()
    const d = lbTable[st]
    const mask = (st / size) | 0
    const idx = st - mask * size
    const r = (idx / w) | 0
    const c = idx - r * w
    const maskBase = mask * size
    const solid = solidByMask[mask]

    const ct = cells[idx]
    if (ct >= CELL_SW1 && ct <= CELL_SW3) {
      const bit = 1 << (ct - CELL_SW1)
      const pm1 = mask ^ bit
      if (solidByMask[pm1][idx] === 0 && d < lbTable[pm1 * size + idx]) {
        lbTable[pm1 * size + idx] = d
        heap.push(d, pm1 * size + idx)
      }
      const adj = swAdjMask[idx]
      if (adj !== bit) {
        const pm2 = mask ^ adj
        if (solidByMask[pm2][idx] === 0 && d < lbTable[pm2 * size + idx]) {
          lbTable[pm2 * size + idx] = d
          heap.push(d, pm2 * size + idx)
        }
      }
    }

    if (c > 0 && solid[idx - 1] === 0) {
      const nd = d + 6
      if (nd < lbTable[maskBase + idx - 1]) {
        lbTable[maskBase + idx - 1] = nd
        heap.push(nd, maskBase + idx - 1)
      }
    }
    if (c + 1 < w && solid[idx + 1] === 0) {
      const nd = d + 6
      if (nd < lbTable[maskBase + idx + 1]) {
        lbTable[maskBase + idx + 1] = nd
        heap.push(nd, maskBase + idx + 1)
      }
    }
    if (r > 0 && solid[idx - w] === 0) {
      const nd = d + 2
      if (nd < lbTable[maskBase + idx - w]) {
        lbTable[maskBase + idx - w] = nd
        heap.push(nd, maskBase + idx - w)
      }
    }
    if (r + 1 < h && solid[idx + w] === 0) {
      const nd = d + 2
      if (nd < lbTable[maskBase + idx + w]) {
        lbTable[maskBase + idx + w] = nd
        heap.push(nd, maskBase + idx + w)
      }
    }
  }

  return { distClimb, lbTable }
}

function compileMap(level: Level): CompiledMap {
  const h = level.rows.length
  const w = level.rows[0].length
  const size = w * h
  const cells = new Uint8Array(size)

  const motionLookup = new Map<number, Motion>()
  if (level.motion) {
    for (const m of level.motion) {
      motionLookup.set(m.y * w + m.x, m)
    }
  }

  let startX = 0
  let startY = 0
  let goalCol = 0
  let goalRow = 0
  const movers: MovingObj[] = []
  const plats: MovingObj[] = []
  let hasSwitches = false
  let hasSpikes = false
  let hasSprings = false

  for (let r = 0; r < h; r++) {
    const rowStr = level.rows[r]
    for (let c = 0; c < w; c++) {
      const idx = r * w + c
      const ch = rowStr.charCodeAt(c)
      switch (ch) {
        case 35:
          cells[idx] = CELL_SOLID
          break
        case 61:
          cells[idx] = CELL_THIN
          break
        case 42:
          cells[idx] = CELL_SPRING
          hasSprings = true
          break
        case 94:
          cells[idx] = CELL_SPIKE
          hasSpikes = true
          break
        case 71:
          cells[idx] = CELL_GOAL
          goalCol = c
          goalRow = r
          break
        case 83:
          cells[idx] = CELL_EMPTY
          startX = (c << 8) + 32
          startY = r << 8
          break
        case 49:
          cells[idx] = CELL_SW1
          hasSwitches = true
          break
        case 50:
          cells[idx] = CELL_SW2
          hasSwitches = true
          break
        case 51:
          cells[idx] = CELL_SW3
          hasSwitches = true
          break
        case 82:
          cells[idx] = CELL_R_UPPER
          break
        case 114:
          cells[idx] = CELL_R_LOWER
          break
        case 66:
          cells[idx] = CELL_B_UPPER
          break
        case 98:
          cells[idx] = CELL_B_LOWER
          break
        case 89:
          cells[idx] = CELL_Y_UPPER
          break
        case 121:
          cells[idx] = CELL_Y_LOWER
          break
        case 60:
        case 62:
        {
          cells[idx] = CELL_EMPTY
          const isPlat = ch === 60
          const mo = motionLookup.get(idx)
          const axisY = mo ? mo.axis === 'y' : false
          const period = mo ? mo.period : 240
          const posX = new Int32Array(MAX_FRAMES + 1)
          const posY = new Int32Array(MAX_FRAMES + 1)
          const baseX = c << 8
          const baseY = r << 8
          for (let f = 0; f <= MAX_FRAMES; f++) {
            const t = f % period
            const tri = t < period - t ? t : period - t
            const offset = ((tri * 1536) / period) | 0
            if (axisY) {
              posX[f] = baseX
              posY[f] = baseY + offset
            } else {
              posX[f] = baseX + offset
              posY[f] = baseY
            }
          }
          const obj: MovingObj = {
            isPlat,
            anchorCol: c,
            anchorRow: r,
            axisY,
            period,
            posX,
            posY,
          }
          movers.push(obj)
          if (isPlat) plats.push(obj)
          break
        }
        default:
          cells[idx] = CELL_EMPTY
          break
      }
    }
  }

  const solidByMask: Uint8Array[] = new Array(8)
  for (let mask = 0; mask < 8; mask++) {
    const arr = new Uint8Array(size)
    const rBit = mask & 1
    const bBit = mask & 2
    const yBit = mask & 4
    for (let i = 0; i < size; i++) {
      const ct = cells[i]
      if (
        ct === CELL_SOLID ||
        (ct === CELL_R_UPPER && rBit === 0) ||
        (ct === CELL_R_LOWER && rBit !== 0) ||
        (ct === CELL_B_UPPER && bBit === 0) ||
        (ct === CELL_B_LOWER && bBit !== 0) ||
        (ct === CELL_Y_UPPER && yBit === 0) ||
        (ct === CELL_Y_LOWER && yBit !== 0)
      ) {
        arr[i] = 1
      }
    }
    solidByMask[mask] = arr
  }

  let phasePeriod = 1
  for (let i = 0; i < movers.length; i++) {
    phasePeriod = lcm(phasePeriod, movers[i].period)
  }

  const localPeriodNear = computeLocalPeriodsBFS(w, h, cells, movers, 10)
  const localPeriodWide = computeLocalPeriodsBFS(w, h, cells, movers, 18)

  // Mark cells near spikes, springs, ledges, or low ceilings where 1-frame takeoff timing matters
  const tightZone = new Uint8Array(size)
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const idx = r * w + c
      if (cells[idx] === CELL_SOLID) continue
      let tight = 0
      // Check spikes or springs within 3 horizontal tiles (rows r-1..r+1)
      for (let dr = -1; dr <= 1 && !tight; dr++) {
        const rr = r + dr
        if (rr < 0 || rr >= h) continue
        for (let dc = -3; dc <= 3; dc++) {
          const cc = c + dc
          if (cc < 0 || cc >= w) continue
          const ct = cells[rr * w + cc]
          if (ct === CELL_SPIKE || ct === CELL_SPRING) {
            tight = 1
            break
          }
        }
      }
      // Check low ceiling (solid 2 or 3 tiles above)
      if (!tight && r >= 2 && (cells[(r - 2) * w + c] === CELL_SOLID || (r >= 3 && cells[(r - 3) * w + c] === CELL_SOLID))) {
        tight = 1
      }
      tightZone[idx] = tight
    }
  }

  const { distClimb, lbTable } = computeHeuristics(
    w,
    h,
    size,
    cells,
    solidByMask,
    goalCol,
    goalRow,
    movers
  )

  return {
    w,
    h,
    size,
    cells,
    solidByMask,
    startX,
    startY,
    goalCol,
    goalRow,
    movers,
    plats,
    hasSwitches,
    hasSpikes,
    hasSprings,
    phasePeriod,
    localPeriodNear,
    localPeriodWide,
    tightZone,
    distClimb,
    lbTable,
  }
}

function stepFrame(map: CompiledMap, s: SimState, keys: number): void {
  if (s.status !== STATUS_PLAYING) return

  const prevFrame = s.frame
  const frame = prevFrame + 1
  const oldX = s.x
  const oldY = s.y
  const prevGrounded = s.grounded
  const prevBouncing = s.bouncing
  const prevJump = s.prevJump
  const prevMask = s.mask

  let vx = s.vx
  let vy = s.vy
  let grounded = 0
  let bouncing = prevBouncing
  let mask = prevMask

  const jumpPressed = (keys & 4) !== 0 ? 1 : 0
  const dir = ((keys & 2) !== 0 ? 1 : 0) - ((keys & 1) !== 0 ? 1 : 0)

  if (prevGrounded !== 0) {
    const targetVx = dir * ((keys & 8) !== 0 ? 32 : 18)
    let accel: number
    if (dir === 0) {
      accel = 2
    } else if ((dir > 0 && vx < 0) || (dir < 0 && vx > 0)) {
      accel = 3
    } else {
      accel = 1
    }
    if (vx < targetVx) {
      vx += accel
      if (vx > targetVx) vx = targetVx
    } else if (vx > targetVx) {
      vx -= accel
      if (vx < targetVx) vx = targetVx
    }
  } else if (dir !== 0) {
    const targetVx = dir * ((keys & 8) !== 0 ? 32 : 18)
    if (vx < targetVx) {
      vx += 1
      if (vx > targetVx) vx = targetVx
    } else if (vx > targetVx) {
      vx -= 1
      if (vx < targetVx) vx = targetVx
    }
  }

  if (prevGrounded !== 0 && jumpPressed !== 0 && prevJump === 0) {
    vy = vx >= 25 || vx <= -25 ? -67 : -59
  }

  if (vy < -36 && prevBouncing === 0 && jumpPressed === 0) {
    vy = -36
  }

  vy += vy < 0 ? 2 : 3
  if (vy > 80) vy = 80

  let extraDx = 0
  let extraDy = 0
  const plats = map.plats
  if (prevGrounded !== 0 && plats.length > 0) {
    const oldFeet = oldY + 256
    const oldRight = oldX + 192
    for (let i = 0; i < plats.length; i++) {
      const p = plats[i]
      const pyPrev = p.posY[prevFrame]
      if (oldFeet === pyPrev) {
        const pxPrev = p.posX[prevFrame]
        if (oldX < pxPrev + 512 && pxPrev < oldRight) {
          extraDx = p.posX[frame] - pxPrev
          extraDy = p.posY[frame] - pyPrev
          break
        }
      }
    }
  }

  const dx = vx + extraDx
  const dy = vy + extraDy

  const w = map.w
  const h = map.h
  const cells = map.cells
  const solid = map.solidByMask[prevMask]

  let x = oldX + dx
  const checkCol = dx > 0 ? (x + 191) >> 8 : x >> 8
  const rowStart = oldY >> 8
  const rowEnd = (oldY + 255) >> 8
  let hitWall = false
  if (checkCol < 0 || checkCol >= w) {
    hitWall = true
  } else {
    for (let r = rowStart; r <= rowEnd; r++) {
      if (r >= 0 && r < h && solid[r * w + checkCol] !== 0) {
        hitWall = true
        break
      }
    }
  }
  if (hitWall) {
    if (dx > 0) {
      x = (checkCol << 8) - 192
    } else {
      x = (checkCol + 1) << 8
    }
    vx = 0
  }

  let y = oldY + dy
  const colStart = x >> 8
  const colEnd = (x + 191) >> 8
  if (dy < 0) {
    if (y < 0) {
      y = 0
      vy = 0
    } else {
      const topRow = y >> 8
      if (topRow < h) {
        const rowOff = topRow * w
        for (let c = colStart; c <= colEnd; c++) {
          if (c >= 0 && c < w && solid[rowOff + c] !== 0) {
            y = (topRow + 1) << 8
            vy = 0
            break
          }
        }
      }
    }
  } else {
    const botRow = (y + 255) >> 8
    if (botRow >= 0 && botRow < h) {
      const rowTop = botRow << 8
      const wasAboveRow = oldY + 256 <= rowTop
      const rowOff = botRow * w
      for (let c = colStart; c <= colEnd; c++) {
        if (c < 0 || c >= w) continue
        const idx = rowOff + c
        if (solid[idx] !== 0) {
          y = rowTop - 256
          vy = 0
          grounded = 1
          bouncing = 0
        } else if (wasAboveRow) {
          const ct = cells[idx]
          if (ct === CELL_THIN) {
            y = rowTop - 256
            vy = 0
            grounded = 1
            bouncing = 0
          } else if (ct === CELL_SPRING) {
            y = rowTop - 256
            vy = -92
            grounded = 0
            bouncing = 1
            break
          }
        }
      }
    }
  }

  const movers = map.movers
  if (movers.length > 0) {
    const oldFeet = oldY + 256
    const curColStart = x >> 8
    const curColEnd = (x + 191) >> 8
    for (let i = 0; i < movers.length; i++) {
      const m = movers[i]
      const prevMy = m.posY[prevFrame]
      const wasAbove = oldFeet <= prevMy
      const mx = m.posX[frame]
      const my = m.posY[frame]
      if (m.isPlat) {
        if (
          x < mx + 512 &&
          mx < x + 192 &&
          wasAbove &&
          y + 256 >= my &&
          vy >= 0
        ) {
          const alignedY = my - 256
          if (alignedY < 0) {
            s.frame = frame
            s.x = x
            s.y = y
            s.vx = vx
            s.vy = vy
            s.grounded = grounded
            s.bouncing = bouncing
            s.prevJump = jumpPressed
            s.mask = mask
            s.status = STATUS_CRUSHED
            return
          }
          const headRow = alignedY >> 8
          if (headRow < h) {
            const rowOff = headRow * w
            for (let c = curColStart; c <= curColEnd; c++) {
              if (c >= 0 && c < w && solid[rowOff + c] !== 0) {
                s.frame = frame
                s.x = x
                s.y = y
                s.vx = vx
                s.vy = vy
                s.grounded = grounded
                s.bouncing = bouncing
                s.prevJump = jumpPressed
                s.mask = mask
                s.status = STATUS_CRUSHED
                return
              }
            }
          }
          y = alignedY
          vy = 0
          grounded = 1
          bouncing = 0
        }
      } else {
        if (x < mx + 256 && mx < x + 192 && y < my + 256 && my < y + 256) {
          if (wasAbove && vy >= 0) {
            const alignedY = my - 256
            if (alignedY < 0) {
              s.frame = frame
              s.x = x
              s.y = y
              s.vx = vx
              s.vy = vy
              s.grounded = grounded
              s.bouncing = bouncing
              s.prevJump = jumpPressed
              s.mask = mask
              s.status = STATUS_CRUSHED
              return
            }
            const headRow = alignedY >> 8
            if (headRow < h) {
              const rowOff = headRow * w
              for (let c = curColStart; c <= curColEnd; c++) {
                if (c >= 0 && c < w && solid[rowOff + c] !== 0) {
                  s.frame = frame
                  s.x = x
                  s.y = y
                  s.vx = vx
                  s.vy = vy
                  s.grounded = grounded
                  s.bouncing = bouncing
                  s.prevJump = jumpPressed
                  s.mask = mask
                  s.status = STATUS_CRUSHED
                  return
                }
              }
            }
            y = alignedY
            vy = -68
            grounded = 0
            bouncing = 1
          } else {
            s.frame = frame
            s.x = x
            s.y = y
            s.vx = vx
            s.vy = vy
            s.grounded = grounded
            s.bouncing = bouncing
            s.prevJump = jumpPressed
            s.mask = mask
            s.status = STATUS_ENEMY
            return
          }
        }
      }
    }
  }

  if (y >= (h << 8)) {
    s.frame = frame
    s.x = x
    s.y = y
    s.vx = vx
    s.vy = vy
    s.grounded = grounded
    s.bouncing = bouncing
    s.prevJump = jumpPressed
    s.mask = mask
    s.status = STATUS_PIT
    return
  }

  const fColStart = x >> 8
  const fColEnd = (x + 191) >> 8
  const fRowStart = y >> 8
  const fRowEnd = (y + 255) >> 8

  let hitSpikes = false
  let hitGoal = false
  let toggleMask = 0

  for (let r = fRowStart; r <= fRowEnd; r++) {
    if (r < 0 || r >= h) continue
    const rowOff = r * w
    const rTop = (r << 8) + 32
    const rBot = (r << 8) + 256
    if (!(y < rBot && rTop < y + 256)) continue
    for (let c = fColStart; c <= fColEnd; c++) {
      if (c < 0 || c >= w) continue
      const ct = cells[rowOff + c]
      if (ct < CELL_SPIKE || ct > CELL_SW3) continue
      const cLeft = (c << 8) + 24
      const cRight = (c << 8) + 232
      if (x < cRight && cLeft < x + 192) {
        if (ct === CELL_SPIKE) {
          hitSpikes = true
        } else if (ct === CELL_GOAL) {
          hitGoal = true
        } else {
          const prevOv =
            oldX < cRight &&
            cLeft < oldX + 192 &&
            oldY < rBot &&
            rTop < oldY + 256
          if (!prevOv) {
            toggleMask |= 1 << (ct - CELL_SW1)
          }
        }
      }
    }
  }

  let status = STATUS_PLAYING
  if (toggleMask !== 0) {
    mask = prevMask ^ toggleMask
    const newSolid = map.solidByMask[mask]
    if (grounded !== 0) {
      let supported = false
      const supRow = (y >> 8) + 1
      if (supRow >= 0 && supRow < h) {
        const rowOff = supRow * w
        for (let c = fColStart; c <= fColEnd; c++) {
          if (c < 0 || c >= w) continue
          const idx = rowOff + c
          if (cells[idx] === CELL_THIN || newSolid[idx] !== 0) {
            supported = true
            break
          }
        }
      }
      if (!supported && plats.length > 0) {
        const feet = y + 256
        for (let i = 0; i < plats.length; i++) {
          const p = plats[i]
          if (feet === p.posY[frame]) {
            const px = p.posX[frame]
            if (x < px + 512 && px < x + 192) {
              supported = true
              break
            }
          }
        }
      }
      if (!supported) grounded = 0
    }
    let crushed = false
    for (let r = fRowStart; r <= fRowEnd && !crushed; r++) {
      if (r < 0 || r >= h) continue
      const rowOff = r * w
      for (let c = fColStart; c <= fColEnd; c++) {
        if (c >= 0 && c < w && newSolid[rowOff + c] !== 0) {
          crushed = true
          break
        }
      }
    }
    if (crushed) {
      status = STATUS_CRUSHED
    }
  }

  if (status === STATUS_PLAYING) {
    if (hitSpikes) {
      status = STATUS_SPIKES
    } else if (hitGoal) {
      status = STATUS_WON
    } else if (frame === MAX_FRAMES) {
      status = STATUS_TIMEOUT
    }
  }

  s.frame = frame
  s.x = x
  s.y = y
  s.vx = vx
  s.vy = vy
  s.grounded = grounded
  s.bouncing = bouncing
  s.prevJump = jumpPressed
  s.mask = mask
  s.status = status
}

class VisitedTable {
  mask: number
  kHi: Int32Array
  kLo: Int32Array
  vals: Uint16Array
  used: number

  constructor(pow2Bits: number) {
    const cap = 1 << pow2Bits
    this.mask = cap - 1
    this.kHi = new Int32Array(cap)
    this.kLo = new Int32Array(cap)
    this.vals = new Uint16Array(cap)
    this.used = 0
  }

  clear(): void {
    this.vals.fill(0)
    this.used = 0
  }

  tryInsert(hi: number, lo: number, frame: number, improveMargin: number): boolean {
    const stored = frame + 1
    let h = (Math.imul(hi ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(lo ^ 0xc2b2ae35, 0x27d4eb2d)) | 0
    h ^= h >>> 16
    const mask = this.mask
    const kHi = this.kHi
    const kLo = this.kLo
    const vals = this.vals
    let idx = h & mask
    for (let probe = 0; probe < 64; probe++) {
      const v = vals[idx]
      if (v === 0) {
        if (this.used * 4 >= mask * 3) return false
        kHi[idx] = hi
        kLo[idx] = lo
        vals[idx] = stored
        this.used++
        return true
      }
      if (kHi[idx] === hi && kLo[idx] === lo) {
        if (stored + improveMargin < v) {
          vals[idx] = stored
          return true
        }
        return false
      }
      idx = (idx + 1) & mask
    }
    return false
  }
}

interface SearchConfig {
  weightNum: number
  dtGround: number
  dtAir: number
  xShift: number
  yShift: number
  vxMode: number // 0 = compact 11-bucket, 1 = safe 21-bucket, 2 = exact 65
  vyDiv: number
  phaseStep: number
  phaseMode: number // 0 = near BFS (r=10), 1 = wide BFS (r=18), 2 = global
  improveMargin: number
  multiMaskQueue: boolean
  frontierQueue: boolean
  groundSprintMacro: boolean
  ballisticOnly: boolean
  useTightExtra: boolean // enable 1-frame tightZone takeoff & fine tightZone buckets
  exitOnFirst: boolean
  maxNodes: number
  endTimeMs: number
}

class SearchPool {
  maxNodes: number
  parent: Int32Array
  seedId: Uint8Array
  frame: Uint16Array
  x: Int16Array
  y: Int16Array
  vx: Int8Array
  vy: Int8Array
  flags: Uint8Array
  actKeys: Uint8Array
  actLen: Uint8Array
  actHold: Uint8Array
  hVal: Int32Array
  expanded: Uint8Array
  visited: VisitedTable
  heaps: IntMinHeap[]

  constructor(maxNodes: number, visBits: number) {
    this.maxNodes = maxNodes
    this.parent = new Int32Array(maxNodes)
    this.seedId = new Uint8Array(maxNodes)
    this.frame = new Uint16Array(maxNodes)
    this.x = new Int16Array(maxNodes)
    this.y = new Int16Array(maxNodes)
    this.vx = new Int8Array(maxNodes)
    this.vy = new Int8Array(maxNodes)
    this.flags = new Uint8Array(maxNodes)
    this.actKeys = new Uint8Array(maxNodes)
    this.actLen = new Uint8Array(maxNodes)
    this.actHold = new Uint8Array(maxNodes)
    this.hVal = new Int32Array(maxNodes)
    this.expanded = new Uint8Array(maxNodes)
    this.visited = new VisitedTable(visBits)
    this.heaps = []
    for (let i = 0; i < 10; i++) {
      this.heaps.push(new IntMinHeap(16384))
    }
  }
}

// Compact 11-bucket vx quantization (fast for multi-mover global-phase search with dt >= 3)
function quantizeVxCompact(vx: number): number {
  if (vx <= -29) return 0
  if (vx <= -25) return 1
  if (vx <= -18) return 2
  if (vx <= -9) return 3
  if (vx < 0) return 4
  if (vx === 0) return 5
  if (vx <= 9) return 6
  if (vx <= 18) return 7
  if (vx <= 24) return 8
  if (vx <= 28) return 9
  return 10
}

// Zero-self-blocking compact vx quantization (21 buckets for dt >= 2)
function quantizeVxSafe(vx: number): number {
  if (vx === 0) return 0
  if (vx > 0) {
    if (vx <= 12) return 1 + ((vx - 1) >> 1) // 1..6 (step 2 => always changes for dt >= 2)
    if (vx <= 17) return 7
    if (vx <= 24) return 8
    if (vx <= 28) return 9
    return 10
  } else {
    const av = -vx
    if (av <= 12) return 11 + ((av - 1) >> 1) // 11..16
    if (av <= 17) return 17
    if (av <= 24) return 18
    if (av <= 28) return 19
    return 20
  }
}

function evalHeuristic(
  map: CompiledMap,
  x: number,
  y: number,
  vy: number,
  grounded: number,
  mask: number
): number {
  const w = map.w
  const h = map.h
  const base = mask * map.size
  const distClimb = map.distClimb
  const cells = map.cells

  const c0 = x >> 8
  const c1 = (x + 191) >> 8
  const rFeet = (y + 255) >> 8
  const rHead = y >> 8

  let maxC = 0
  if (grounded === 0 && vy < 0) {
    const rise = ((-vy) * (-vy + 2)) >> 2
    const apexFeetRow = (y - rise + 255) >> 8
    maxC = rFeet - apexFeetRow
    if (maxC < 0) maxC = 0
    else if (maxC > MAX_CLIMB) maxC = MAX_CLIMB
  }

  let best = INF_DIST
  if (rFeet >= 0 && rFeet < h) {
    const rowOff = base + rFeet * w
    for (let c = c0; c <= c1; c++) {
      if (c < 0 || c >= w) continue
      const v = distClimb[(rowOff + c) * NUM_CLIMB + maxC]
      if (v < best) best = v
    }
  }

  if (rHead !== rFeet && rHead >= 0 && rHead < h) {
    const rowOff = rHead * w
    for (let c = c0; c <= c1; c++) {
      if (c < 0 || c >= w) continue
      const ct = cells[rowOff + c]
      if (ct === CELL_GOAL || (ct >= CELL_SW1 && ct <= CELL_SW3)) {
        const v = distClimb[(base + rowOff + c) * NUM_CLIMB + maxC]
        if (v < best) best = v
      }
    }
  }

  if (best >= INF_DIST && rHead !== rFeet && rHead >= 0 && rHead < h) {
    const rowOff = base + rHead * w
    for (let c = c0; c <= c1; c++) {
      if (c < 0 || c >= w) continue
      const v = distClimb[(rowOff + c) * NUM_CLIMB]
      if (v < best) best = v
    }
  }

  if (best >= INF_DIST) {
    const gx = (map.goalCol << 8) + 128
    const gy = (map.goalRow << 8) + 128
    const dx = x + 96 - gx
    const dy = y + 128 - gy
    return 2500 + (((dx < 0 ? -dx : dx) + (dy < 0 ? -dy : dy)) >> 5)
  }
  return best
}

function evalLowerBound(map: CompiledMap, x: number, y: number, mask: number): number {
  const w = map.w
  const h = map.h
  const base = mask * map.size
  const lbTable = map.lbTable
  const c0 = x >> 8
  const c1 = (x + 191) >> 8
  const r0 = y >> 8
  const r1 = (y + 255) >> 8
  let best = INF_DIST
  for (let r = r0; r <= r1; r++) {
    if (r < 0 || r >= h) continue
    const rowOff = base + r * w
    for (let c = c0; c <= c1; c++) {
      if (c < 0 || c >= w) continue
      const v = lbTable[rowOff + c]
      if (v < best) best = v
    }
  }
  if (best >= INF_DIST) return 0
  return best
}

function appendMove(moves: Move[], len: number, keys: number): void {
  if (len <= 0) return
  if (moves.length > 0 && moves[moves.length - 1][1] === keys) {
    moves[moves.length - 1][0] += len
  } else {
    moves.push([len, keys])
  }
}

function reconstructMoves(pool: SearchPool, seeds: SeedState[], nodeIdx: number): Move[] {
  const rawKeys: number[] = []
  const rawLens: number[] = []
  const rawHolds: number[] = []
  let cur = nodeIdx
  while (cur >= 0 && pool.parent[cur] >= 0) {
    rawKeys.push(pool.actKeys[cur])
    rawLens.push(pool.actLen[cur])
    rawHolds.push(pool.actHold[cur])
    cur = pool.parent[cur]
  }
  const sid = cur >= 0 ? pool.seedId[cur] : 0
  const prefix = seeds[sid].prefixMoves
  const moves: Move[] = []
  for (let i = 0; i < prefix.length; i++) {
    moves.push([prefix[i][0], prefix[i][1]])
  }
  for (let i = rawKeys.length - 1; i >= 0; i--) {
    const k = rawKeys[i]
    const len = rawLens[i]
    const hold = rawHolds[i]
    if (hold > 0) {
      const hLen = hold < len ? hold : len
      appendMove(moves, hLen, k | 4)
      if (len > hLen) appendMove(moves, len - hLen, k)
    } else {
      appendMove(moves, len, k)
    }
  }
  return moves
}

function verifyMoves(map: CompiledMap, moves: Move[]): number {
  let total = 0
  const s: SimState = {
    frame: 0,
    x: map.startX,
    y: map.startY,
    vx: 0,
    vy: 0,
    grounded: 1,
    bouncing: 0,
    prevJump: 0,
    mask: 0,
    status: STATUS_PLAYING,
  }
  for (let i = 0; i < moves.length; i++) {
    const [len, keys] = moves[i]
    if (!Number.isInteger(len) || len <= 0) return -1
    if (!Number.isInteger(keys) || keys < 0 || keys > 15 || (keys & 3) === 3) return -1
    total += len
    if (total > MAX_FRAMES) return -1
    for (let j = 0; j < len; j++) {
      if (s.status !== STATUS_PLAYING) return -1
      stepFrame(map, s, keys)
    }
  }
  return s.status === STATUS_WON ? total : -1
}

interface WaveResult {
  foundNew: boolean
  nodeCount: number
  minH: number
  masksSeen: number
  bestProgressNode: number
}

function runSearchWave(
  map: CompiledMap,
  pool: SearchPool,
  seeds: SeedState[],
  cfg: SearchConfig,
  bestFramesRef: { best: number; moves: Move[] | null }
): WaveResult {
  pool.visited.clear()
  for (let i = 0; i < 10; i++) pool.heaps[i].clear()

  const maxNodes = Math.min(cfg.maxNodes, pool.maxNodes)
  const hasMovers = map.movers.length > 0
  const phasePeriod = map.phasePeriod
  const phaseStep = cfg.phaseStep
  const phaseMode = cfg.phaseMode
  const localArr =
    phaseMode === 0 ? map.localPeriodNear : phaseMode === 1 ? map.localPeriodWide : null
  const w = map.w
  const h = map.h
  const xShift = cfg.xShift
  const yShift = cfg.yShift
  const vxMode = cfg.vxMode
  const vyDiv = cfg.vyDiv
  const improveMargin = cfg.improveMargin
  const weightNum = cfg.weightNum
  const dtGround = cfg.dtGround
  const dtAir = cfg.dtAir
  const multiMask = cfg.multiMaskQueue && map.hasSwitches
  const frontierQueue = cfg.frontierQueue
  const useTightExtra = cfg.useTightExtra
  const useExtraQueues = multiMask || frontierQueue

  let nodeCount = 0
  let minH = INF_DIST
  let bestProgressNode = 0
  let bestProgressScore = INF_DIST * 100
  let masksSeen = 0

  const getLocalPeriod = (x: number, y: number): number => {
    if (!hasMovers) return 1
    if (!localArr) return phasePeriod
    let cc = (x + 96) >> 8
    let rr = (y + 128) >> 8
    if (cc < 0) cc = 0
    else if (cc >= w) cc = w - 1
    if (rr < 0) rr = 0
    else if (rr >= h) rr = h - 1
    return localArr[rr * w + cc]
  }

  const makeKeyAndTryInsert = (s: SimState): boolean => {
    let cc = (s.x + 96) >> 8
    let rr = (s.y + 128) >> 8
    if (cc < 0) cc = 0
    else if (cc >= w) cc = w - 1
    if (rr < 0) rr = 0
    else if (rr >= h) rr = h - 1
    const cellIdx = rr * w + cc
    const inTight = map.tightZone[cellIdx]
    let lp = 1
    let phaseBin = 0
    if (hasMovers) {
      lp = localArr ? localArr[cellIdx] : phasePeriod
      if (lp > 1) {
        phaseBin = ((s.frame % lp) / phaseStep) | 0
      }
    }
    const fineTight = useTightExtra && inTight !== 0 && lp === 1 ? 1 : 0
    const effXShift = fineTight !== 0 ? (xShift > 4 ? 4 : xShift) : xShift
    const effYShift = fineTight !== 0 ? (yShift > 4 ? 4 : yShift) : yShift
    const effVyDiv = fineTight !== 0 && s.vy < 12 ? 4 : vyDiv
    const xb = (s.x + 256) >> effXShift
    const yb = (s.y + 512) >> effYShift
    const vxb = vxMode === 2 ? s.vx + 32 : vxMode === 1 ? quantizeVxSafe(s.vx) : quantizeVxCompact(s.vx)
    const vyb = s.grounded !== 0 ? 0 : (((s.vy + 96) / effVyDiv) | 0)
    const canCut = s.grounded === 0 && s.bouncing === 0 && s.vy < -36 && s.prevJump !== 0 ? 1 : 0
    const pj = s.grounded !== 0 ? s.prevJump : canCut
    const stateFlags = (s.mask << 3) | (s.grounded << 2) | (s.bouncing << 1) | pj

    // lo: xb (12) | yb (11) | stateFlags (6) = 29 bits
    // hi: vxb (7) | phaseBin (10) | vyb (8) | fineTight (1) = 26 bits
    const lo = (xb & 0xfff) | ((yb & 0x7ff) << 12) | ((stateFlags & 0x3f) << 23)
    const hi = (vxb & 0x7f) | ((phaseBin & 0x3ff) << 7) | ((vyb & 0xff) << 17) | (fineTight << 25)
    return pool.visited.tryInsert(hi, lo, s.frame, improveMargin)
  }

  const pushNode = (
    parentIdx: number,
    seedIdx: number,
    s: SimState,
    keys: number,
    len: number,
    hold: number
  ): boolean => {
    if (s.status === STATUS_WON) {
      if (s.frame < bestFramesRef.best) {
        const baseMoves =
          parentIdx >= 0
            ? reconstructMoves(pool, seeds, parentIdx)
            : seeds[seedIdx].prefixMoves.map((m) => [m[0], m[1]] as Move)
        if (hold > 0) {
          const hLen = hold < len ? hold : len
          appendMove(baseMoves, hLen, keys | 4)
          if (len > hLen) appendMove(baseMoves, len - hLen, keys)
        } else {
          appendMove(baseMoves, len, keys)
        }
        const verified = verifyMoves(map, baseMoves)
        if (verified > 0 && verified < bestFramesRef.best) {
          bestFramesRef.best = verified
          bestFramesRef.moves = baseMoves
          return true
        }
      }
      return false
    }

    const frameLimit = bestFramesRef.best - 1
    if (s.frame >= frameLimit) return false
    const lb = evalLowerBound(map, s.x, s.y, s.mask)
    if (s.frame + lb >= bestFramesRef.best) return false

    if (nodeCount >= maxNodes) return false
    if (!makeKeyAndTryInsert(s)) return false

    const id = nodeCount++
    pool.parent[id] = parentIdx
    pool.seedId[id] = seedIdx
    pool.frame[id] = s.frame
    pool.x[id] = s.x
    pool.y[id] = s.y
    pool.vx[id] = s.vx
    pool.vy[id] = s.vy
    pool.flags[id] =
      (s.mask << 3) | (s.grounded << 2) | (s.bouncing << 1) | s.prevJump
    pool.actKeys[id] = keys
    pool.actLen[id] = len
    pool.actHold[id] = hold
    pool.expanded[id] = 0

    const hv = evalHeuristic(map, s.x, s.y, s.vy, s.grounded, s.mask)
    pool.hVal[id] = hv
    masksSeen |= 1 << s.mask
    if (hv < minH) minH = hv
    const progScore = hv * 16 + s.frame * 3
    if (progScore < bestProgressScore) {
      bestProgressScore = progScore
      bestProgressNode = id
    }

    const prio = (s.frame << 4) + hv * weightNum
    pool.heaps[0].push(prio, id)
    if (multiMask) {
      pool.heaps[1 + s.mask].push(prio, id)
    }
    if (frontierQueue) {
      // Sprint-paced frontier queue: breaks through local traps while preserving fast frame pace
      pool.heaps[9].push(hv * 30 + (s.frame << 4), id)
    }
    return false
  }

  for (let i = 0; i < seeds.length; i++) {
    pushNode(-1, i, seeds[i].state, 0, 0, 0)
  }

  const sim: SimState = {
    frame: 0,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    grounded: 0,
    bouncing: 0,
    prevJump: 0,
    mask: 0,
    status: 0,
  }

  const prevSim: SimState = {
    frame: 0,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    grounded: 0,
    bouncing: 0,
    prevJump: 0,
    mask: 0,
    status: 0,
  }

  let foundNew = false
  let iters = 0
  let maskTurn = 0

  const tryAction = (
    parentIdx: number,
    seedIdx: number,
    baseFrame: number,
    baseX: number,
    baseY: number,
    baseVx: number,
    baseVy: number,
    baseGrounded: number,
    baseBouncing: number,
    basePrevJump: number,
    baseMask: number,
    keys: number,
    steps: number,
    stopAtHighSpeed: boolean
  ): boolean => {
    sim.frame = baseFrame
    sim.x = baseX
    sim.y = baseY
    sim.vx = baseVx
    sim.vy = baseVy
    sim.grounded = baseGrounded
    sim.bouncing = baseBouncing
    sim.prevJump = basePrevJump
    sim.mask = baseMask
    sim.status = STATUS_PLAYING

    const maxF = bestFramesRef.best - 1
    let limit = steps
    if (baseFrame + limit > maxF) limit = maxF - baseFrame
    if (limit <= 0) return false

    let actual = 0
    for (let k = 1; k <= limit; k++) {
      prevSim.frame = sim.frame
      prevSim.x = sim.x
      prevSim.y = sim.y
      prevSim.vx = sim.vx
      prevSim.vy = sim.vy
      prevSim.grounded = sim.grounded
      prevSim.bouncing = sim.bouncing
      prevSim.prevJump = sim.prevJump
      prevSim.mask = sim.mask
      prevSim.status = sim.status

      stepFrame(map, sim, keys)
      actual = k

      if (sim.status === STATUS_WON) {
        if (pushNode(parentIdx, seedIdx, sim, keys, actual, 0)) return true
        return false
      }
      if (sim.status !== STATUS_PLAYING) {
        return false
      }
      if (sim.mask !== prevSim.mask) {
        pushNode(parentIdx, seedIdx, sim, keys, actual, 0)
        return false
      }
      if (sim.bouncing !== 0 && (prevSim.bouncing === 0 || sim.vy < prevSim.vy - 20)) {
        pushNode(parentIdx, seedIdx, sim, keys, actual, 0)
        return false
      }
      if (prevSim.grounded === 0 && sim.grounded !== 0) {
        pushNode(parentIdx, seedIdx, sim, keys, actual, 0)
        return false
      }
      if (prevSim.grounded !== 0 && sim.grounded === 0 && (keys & 4) === 0) {
        if (k > 1) {
          pushNode(parentIdx, seedIdx, prevSim, keys, k - 1, 0)
        }
        pushNode(parentIdx, seedIdx, sim, keys, actual, 0)
        return false
      }
      if (
        stopAtHighSpeed &&
        sim.grounded !== 0 &&
        k < limit
      ) {
        if ((sim.vx === 25 || sim.vx === -25) && prevSim.vx !== sim.vx) {
          pushNode(parentIdx, seedIdx, sim, keys, actual, 0)
        } else if (useTightExtra && (sim.vx >= 20 || sim.vx <= -20)) {
          const cc = (sim.x + 96) >> 8
          const rr = (sim.y + 128) >> 8
          if (cc >= 0 && cc < w && rr >= 0 && rr < h && map.tightZone[rr * w + cc] !== 0) {
            pushNode(parentIdx, seedIdx, sim, keys, actual, 0)
          }
        }
      }
      if (prevSim.vx !== 0 && sim.vx === 0 && (keys & 3) !== 0) {
        pushNode(parentIdx, seedIdx, sim, keys, actual, 0)
        return false
      }
    }

    pushNode(parentIdx, seedIdx, sim, keys, actual, 0)
    return false
  }

  // Ballistic jump-to-landing macro: holds (releaseKey | 4) for holdFrames, then holds releaseKey
  // all the way until landing, bouncing, switching, or winning. Eliminates mid-air squiggle explosion
  // and mid-air bucket aliasing on precision jumps!
  const tryJumpMacro = (
    parentIdx: number,
    seedIdx: number,
    baseFrame: number,
    baseX: number,
    baseY: number,
    baseVx: number,
    baseVy: number,
    baseGrounded: number,
    baseBouncing: number,
    basePrevJump: number,
    baseMask: number,
    releaseKey: number,
    holdFrames: number
  ): boolean => {
    sim.frame = baseFrame
    sim.x = baseX
    sim.y = baseY
    sim.vx = baseVx
    sim.vy = baseVy
    sim.grounded = baseGrounded
    sim.bouncing = baseBouncing
    sim.prevJump = basePrevJump
    sim.mask = baseMask
    sim.status = STATUS_PLAYING

    const maxF = bestFramesRef.best - 1
    let limit = 75
    if (baseFrame + limit > maxF) limit = maxF - baseFrame
    if (limit <= 0) return false

    const jumpKey = releaseKey | 4
    for (let k = 1; k <= limit; k++) {
      const prevM = sim.mask
      const prevB = sim.bouncing
      const prevVy = sim.vy
      stepFrame(map, sim, k <= holdFrames ? jumpKey : releaseKey)
      if (sim.status === STATUS_WON) {
        if (pushNode(parentIdx, seedIdx, sim, releaseKey, k, holdFrames)) return true
        return false
      }
      if (sim.status !== STATUS_PLAYING) return false
      // Stop on switch toggle, landing, or bounce
      if (
        sim.mask !== prevM ||
        sim.grounded !== 0 ||
        (sim.bouncing !== 0 && (prevB === 0 || sim.vy < prevVy - 20))
      ) {
        pushNode(parentIdx, seedIdx, sim, releaseKey, k, holdFrames)
        return false
      }
    }
    return false
  }

  while (true) {
    if ((iters & 1023) === 0) {
      if (performance.now() >= cfg.endTimeMs) break
    }
    iters++

    let cur = -1
    const mod = iters & 7
    if (frontierQueue && (mod === 1 || mod === 5)) {
      const fq = pool.heaps[9]
      while (fq.size > 0) {
        const cand = fq.pop()
        if (pool.expanded[cand] === 0) {
          cur = cand
          break
        }
      }
    } else if (multiMask && (mod === 3 || mod === 7)) {
      for (let t = 0; t < 8; t++) {
        const m = (maskTurn + t) & 7
        const hq = pool.heaps[1 + m]
        while (hq.size > 0) {
          const cand = hq.pop()
          if (pool.expanded[cand] === 0) {
            cur = cand
            maskTurn = (m + 1) & 7
            break
          }
        }
        if (cur !== -1) break
      }
    }
    if (cur === -1) {
      const gq = pool.heaps[0]
      while (gq.size > 0) {
        const cand = gq.pop()
        if (!useExtraQueues || pool.expanded[cand] === 0) {
          cur = cand
          break
        }
      }
    }
    if (cur === -1) break
    if (useExtraQueues) pool.expanded[cur] = 1

    const f = pool.frame[cur]
    if (f >= bestFramesRef.best - 1) continue

    const sid = pool.seedId[cur]
    const x = pool.x[cur]
    const y = pool.y[cur]
    const vx = pool.vx[cur]
    const vy = pool.vy[cur]
    const fl = pool.flags[cur]
    const mask = fl >> 3
    const grounded = (fl >> 2) & 1
    const bouncing = (fl >> 1) & 1
    const prevJump = fl & 1

    if (f + evalLowerBound(map, x, y, mask) >= bestFramesRef.best) continue

    if (grounded !== 0) {
      if (prevJump !== 0) {
        if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 0, 1, false)) foundNew = true
        if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 10, 1, false)) foundNew = true
        if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 9, 1, false)) foundNew = true
      } else {
        const cc0 = (x + 96) >> 8
        const rr0 = (y + 128) >> 8
        const inTight = cc0 >= 0 && cc0 < w && rr0 >= 0 && rr0 < h && map.tightZone[rr0 * w + cc0] !== 0
        if (!cfg.ballisticOnly) {
          if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 14, dtAir, false)) foundNew = true
          if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 13, dtAir, false)) foundNew = true
          if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 4, dtAir, false)) foundNew = true
          if (dtAir > 2) {
            if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 14, 2, false)) foundNew = true
            if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 13, 2, false)) foundNew = true
            if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 4, 2, false)) foundNew = true
          }
          if (useTightExtra && inTight && dtAir > 1) {
            if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 14, 1, false)) foundNew = true
            if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 13, 1, false)) foundNew = true
          }
        }
        // Ballistic jump-to-landing macros: instant clean jumps across spikes/ledges without mid-air bloat!
        if (cfg.ballisticOnly) {
          // Exhaustive ballistic jump holds 1..15 cover 100% of possible variable jump heights!
          for (let hld = 1; hld <= 15; hld++) {
            if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 10, hld)) foundNew = true
            if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 9, hld)) foundNew = true
          }
          if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 0, 15)) foundNew = true
          if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 0, 7)) foundNew = true
          if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 0, 3)) foundNew = true
          if (vx >= -18 && vx <= 18) {
            if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 2, 12)) foundNew = true
            if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 1, 12)) foundNew = true
            if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 2, 5)) foundNew = true
            if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 1, 5)) foundNew = true
          }
        } else if (useTightExtra) {
          if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 10, 15)) foundNew = true
          if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 9, 15)) foundNew = true
          if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 10, 8)) foundNew = true
          if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 9, 8)) foundNew = true
          if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 10, 5)) foundNew = true
          if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 9, 5)) foundNew = true
          if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 10, 3)) foundNew = true
          if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 9, 3)) foundNew = true
          if (inTight) {
            if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 10, 1)) foundNew = true
            if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 9, 1)) foundNew = true
            if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 10, 2)) foundNew = true
            if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 9, 2)) foundNew = true
            if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 10, 4)) foundNew = true
            if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 9, 4)) foundNew = true
            if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 10, 7)) foundNew = true
            if (tryJumpMacro(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 9, 7)) foundNew = true
          }
        }
        if (!cfg.ballisticOnly) {
          if (vx >= 18) {
            if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 6, dtAir, false)) foundNew = true
          }
          if (vx <= -18) {
            if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 5, dtAir, false)) foundNew = true
          }
        }
      }

      if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 10, dtGround, true)) foundNew = true
      if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 9, dtGround, true)) foundNew = true
      if (cfg.groundSprintMacro) {
        if (vx >= 25) {
          if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 10, dtGround * 2, false)) foundNew = true
        }
        if (vx <= -25) {
          if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 9, dtGround * 2, false)) foundNew = true
        }
      }
      if (vx >= 18) {
        if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 2, dtGround, false)) foundNew = true
      }
      if (vx <= -18) {
        if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 1, dtGround, false)) foundNew = true
      }
      const lp = hasMovers ? getLocalPeriod(x, y) : 1
      if (vx !== 0 || lp > 1) {
        if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 0, dtGround, false)) foundNew = true
        if (lp > 1 && vx === 0) {
          const waitLen = Math.max(dtGround * 2, phaseStep)
          if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 0, waitLen, false)) foundNew = true
        }
      }
    } else {
      const canCut = bouncing === 0 && vy < -36 && prevJump !== 0
      if (canCut) {
        if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 14, dtAir, false)) foundNew = true
        if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 13, dtAir, false)) foundNew = true
        if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 4, dtAir, false)) foundNew = true
        if (vx > 18) {
          if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 6, dtAir, false)) foundNew = true
        }
        if (vx < -18) {
          if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 5, dtAir, false)) foundNew = true
        }
        if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 10, dtAir, false)) foundNew = true
        if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 9, dtAir, false)) foundNew = true
        if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 0, dtAir, false)) foundNew = true
      } else {
        if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 10, dtAir, false)) foundNew = true
        if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 9, dtAir, false)) foundNew = true
        if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 0, dtAir, false)) foundNew = true
        if (vx > 18) {
          if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 2, dtAir, false)) foundNew = true
        }
        if (vx < -18) {
          if (tryAction(cur, sid, f, x, y, vx, vy, grounded, bouncing, prevJump, mask, 1, dtAir, false)) foundNew = true
        }
      }
    }

    if (foundNew && cfg.exitOnFirst) {
      break
    }
    if (nodeCount >= maxNodes) break
  }

  return { foundNew, nodeCount, minH, masksSeen, bestProgressNode }
}

// Extract diverse top-progress frontier seeds (plus backtracking ancestors) for staged continuation
function extractContinuationSeeds(
  pool: SearchPool,
  nodeCount: number,
  oldSeeds: SeedState[],
  bestProgressNode: number,
  maxSeeds: number
): SeedState[] {
  const chosenIds: number[] = []
  const seenCellMask = new Set<number>()

  const addNode = (id: number, requireUniqueCell: boolean): boolean => {
    if (id < 0 || id >= nodeCount) return false
    const fl = pool.flags[id]
    const mask = fl >> 3
    const cellKey = (((pool.x[id] + 96) >> 8) & 0x7f) | ((((pool.y[id] + 128) >> 8) & 0x3f) << 7) | (mask << 13)
    if (requireUniqueCell && seenCellMask.has(cellKey)) return false
    seenCellMask.add(cellKey)
    chosenIds.push(id)
    return true
  }

  // 1) Best progress node and grounded ancestors along its path (safe runway before tricky jumps!)
  if (bestProgressNode > 0 && bestProgressNode < nodeCount) {
    const chain: number[] = []
    let cur = bestProgressNode
    while (cur >= 0 && chain.length < 2000) {
      chain.push(cur)
      cur = pool.parent[cur]
    }
    addNode(chain[0], false)
    // Add the nearest grounded ancestors behind the tip (gives full sprint runway!)
    let gAdded = 0
    for (let i = 1; i < chain.length && gAdded < 6; i++) {
      const nid = chain[i]
      if (((pool.flags[nid] >> 2) & 1) !== 0) {
        if (addNode(nid, true)) gAdded++
        i += 3 // space them out along the runway
      }
    }
    if (chain.length > 25) addNode(chain[Math.floor(chain.length * 0.25)], true)
    if (chain.length > 50) addNode(chain[Math.floor(chain.length * 0.5)], true)
  }

  // 2) Best grounded and air states per discovered mask (ranked by pace-weighted score: h*16 + frame*10)
  const perMaskBest: { id: number; score: number }[][] = Array.from({ length: 8 }, () => [])
  // Single pass over pool to find top candidates per mask (keep top 16 per mask by scanning)
  for (let i = 0; i < nodeCount; i++) {
    const hv = pool.hVal[i]
    if (hv >= INF_DIST) continue
    const mask = pool.flags[i] >> 3
    const grounded = (pool.flags[i] >> 2) & 1
    // Slightly prefer grounded states (easier to branch from) and fast pace
    // Score by estimated total time (frame + h) with small progress bias to preserve fast sprint pace
    const score = hv * 18 + pool.frame[i] * 16 - grounded * 35
    const bucket = perMaskBest[mask]
    if (bucket.length < 16) {
      bucket.push({ id: i, score })
      if (bucket.length === 16) bucket.sort((a, b) => a.score - b.score)
    } else if (score < bucket[15].score) {
      bucket[15] = { id: i, score }
      let k = 15
      while (k > 0 && bucket[k].score < bucket[k - 1].score) {
        const tmp = bucket[k]
        bucket[k] = bucket[k - 1]
        bucket[k - 1] = tmp
        k--
      }
    }
  }

  // Global top across all masks, focused near the current frontier so continuation doesn't re-flood old floors
  const bestHOverall = bestProgressNode >= 0 && bestProgressNode < nodeCount ? pool.hVal[bestProgressNode] : INF_DIST
  const allTop: { id: number; score: number }[] = []
  for (let m = 0; m < 8; m++) {
    const b = perMaskBest[m]
    b.sort((a, b2) => a.score - b2.score)
    let added = 0
    for (let j = 0; j < b.length && added < 2 && chosenIds.length < maxSeeds; j++) {
      if (pool.hVal[b[j].id] <= bestHOverall + 180) {
        if (addNode(b[j].id, true)) added++
      }
    }
    for (let j = 0; j < b.length; j++) {
      if (pool.hVal[b[j].id] <= bestHOverall + 220) allTop.push(b[j])
    }
  }

  allTop.sort((a, b) => a.score - b.score)
  for (let i = 0; i < allTop.length && chosenIds.length < maxSeeds; i++) {
    addNode(allTop[i].id, true)
  }

  const out: SeedState[] = []
  for (let i = 0; i < chosenIds.length; i++) {
    const id = chosenIds[i]
    const fl = pool.flags[id]
    out.push({
      state: {
        frame: pool.frame[id],
        x: pool.x[id],
        y: pool.y[id],
        vx: pool.vx[id],
        vy: pool.vy[id],
        grounded: (fl >> 2) & 1,
        bouncing: (fl >> 1) & 1,
        prevJump: fl & 1,
        mask: fl >> 3,
        status: STATUS_PLAYING,
      },
      prefixMoves: reconstructMoves(pool, oldSeeds, id),
    })
  }
  return out
}

function runStagedSearch(
  map: CompiledMap,
  pool: SearchPool,
  baseSeed: SeedState,
  cfg: SearchConfig,
  maxRounds: number,
  bestFramesRef: { best: number; moves: Move[] | null }
): boolean {
  let seeds: SeedState[] = [baseSeed]
  let prevBestH = INF_DIST
  let prevMasks = 0

  for (let round = 0; round < maxRounds; round++) {
    if (performance.now() >= cfg.endTimeMs) break
    const res = runSearchWave(map, pool, seeds, cfg, bestFramesRef)
    if (res.foundNew) return true
    // If search exhausted all reachable states naturally (didn't hit node limit), no need to continue
    if (res.nodeCount < cfg.maxNodes) break
    // Check if we made meaningful progress (lower h or new mask)
    const improved = res.minH < prevBestH - 12 || (res.masksSeen & ~prevMasks) !== 0
    if (!improved && round > 0) break
    prevBestH = Math.min(prevBestH, res.minH)
    prevMasks |= res.masksSeen
    seeds = extractContinuationSeeds(pool, res.nodeCount, seeds, res.bestProgressNode, 48)
    if (seeds.length === 0) break
  }
  return false
}

function trimSolution(map: CompiledMap, moves: Move[], endTimeMs: number): Move[] {
  let best = moves.map((m) => [m[0], m[1]] as Move)
  let bestLen = verifyMoves(map, best)
  if (bestLen <= 0) return moves

  for (let pass = 0; pass < 2; pass++) {
    let improved = false
    for (let i = 0; i < best.length; i++) {
      if (performance.now() >= endTimeMs) return best
      const segLen = best[i][0]
      let step = segLen >= 8 && best[i][1] === 0 ? 4 : 1
      while (step >= 1) {
        if (performance.now() >= endTimeMs) return best
        if (best[i][0] < step) {
          step >>= 1
          continue
        }
        const cand: Move[] = []
        for (let j = 0; j < best.length; j++) {
          const l = j === i ? best[j][0] - step : best[j][0]
          if (l > 0) appendMove(cand, l, best[j][1])
        }
        const v = verifyMoves(map, cand)
        if (v > 0 && v < bestLen) {
          best = cand
          bestLen = v
          improved = true
          if (i >= best.length) break
        } else {
          step >>= 1
        }
      }
    }
    if (!improved) break
  }
  return best
}

export function solve(map: Level, budget: { timeMs: number }): Move[] {
  const startTime = performance.now()
  const totalBudget = Math.max(1000, (budget?.timeMs ?? 30000) - 1200)
  const hardDeadline = startTime + totalBudget

  const cmap = compileMap(map)
  const pool = new SearchPool(1400000, 22) // 1.4M nodes, 4M hash slots (~68 MB RAM)

  const bestRef: { best: number; moves: Move[] | null } = {
    best: MAX_FRAMES + 1,
    moves: null,
  }

  const rootSeed: SeedState = {
    state: {
      frame: 0,
      x: cmap.startX,
      y: cmap.startY,
      vx: 0,
      vy: 0,
      grounded: 1,
      bouncing: 0,
      prevJump: 0,
      mask: 0,
      status: STATUS_PLAYING,
    },
    prefixMoves: [],
  }

  const pPeriod = cmap.phasePeriod
  const basePhaseStep = pPeriod <= 1 ? 1 : pPeriod <= 120 ? 6 : pPeriod <= 240 ? 8 : pPeriod <= 360 ? 10 : 12

  // Wave 0: Ultra-fast Ballistic-First speedrun wave (near-optimal pace on corridors, marathons, switch puzzles!)
  if (performance.now() < hardDeadline) {
    runStagedSearch(
      cmap,
      pool,
      rootSeed,
      {
        weightNum: 19, // weight 1.1875
        dtGround: 3,
        dtAir: 3,
        xShift: 4, // 16u precision
        yShift: 4,
        vxMode: 1, // safe 21-bucket
        vyDiv: 10,
        phaseStep: Math.min(6, basePhaseStep),
        phaseMode: 0, // near BFS (r=10)
        improveMargin: 0,
        multiMaskQueue: true,
        frontierQueue: false,
        groundSprintMacro: true,
        ballisticOnly: true,
        useTightExtra: true,
        exitOnFirst: true,
        maxNodes: 800000,
        endTimeMs: Math.min(hardDeadline, startTime + totalBudget * 0.14),
      },
      12,
      bestRef
    )
  }

  // Wave 1: Compact Global-Phase Wave (crushes multi-mover phase-sync like 60/120/180/240 LCM=720 & fast rebounds!)
  if (bestRef.moves === null && performance.now() < hardDeadline) {
    runSearchWave(
      cmap,
      pool,
      [rootSeed],
      {
        weightNum: 36, // weight 2.25
        dtGround: 4,
        dtAir: 4,
        xShift: 5, // 32u compact
        yShift: 5,
        vxMode: 0, // compact 11-bucket
        vyDiv: 14,
        phaseStep: basePhaseStep,
        phaseMode: 2, // global phase
        improveMargin: 0,
        multiMaskQueue: true,
        frontierQueue: false,
        groundSprintMacro: false,
        ballisticOnly: false,
        useTightExtra: false,
        exitOnFirst: true,
        maxNodes: 1100000,
        endTimeMs: Math.min(hardDeadline, startTime + totalBudget * 0.30),
      },
      bestRef
    )
  }

  // Wave 2: Full Air-Steering + Ballistic Macros (handles precision air weaves, towers, switches, mixed movers)
  if (bestRef.moves === null && performance.now() < hardDeadline) {
    runStagedSearch(
      cmap,
      pool,
      rootSeed,
      {
        weightNum: 24, // weight 1.5
        dtGround: 3,
        dtAir: 3,
        xShift: 4,
        yShift: 4,
        vxMode: 1,
        vyDiv: 10,
        phaseStep: Math.max(4, ((basePhaseStep * 2) / 3) | 0),
        phaseMode: 0,
        improveMargin: 2,
        multiMaskQueue: true,
        frontierQueue: true,
        groundSprintMacro: true,
        ballisticOnly: false,
        useTightExtra: true,
        exitOnFirst: true,
        maxNodes: 1000000,
        endTimeMs: Math.min(hardDeadline, startTime + totalBudget * 0.54),
      },
      14,
      bestRef
    )
  }

  // Wave 3: Fine dt=2/2 Pixel-Precision Search (tight low ceilings, micro air-braking, delicate bounce gauntlets)
  if (bestRef.moves === null && performance.now() < hardDeadline) {
    runStagedSearch(
      cmap,
      pool,
      rootSeed,
      {
        weightNum: 22, // weight 1.375
        dtGround: 2,
        dtAir: 2,
        xShift: 4,
        yShift: 4,
        vxMode: 1,
        vyDiv: 8,
        phaseStep: Math.max(4, basePhaseStep >> 1),
        phaseMode: 1, // wide BFS (r=18)
        improveMargin: 2,
        multiMaskQueue: true,
        frontierQueue: true,
        groundSprintMacro: false,
        ballisticOnly: false,
        useTightExtra: true,
        exitOnFirst: true,
        maxNodes: 1100000,
        endTimeMs: Math.min(hardDeadline, startTime + totalBudget * 0.78),
      },
      10,
      bestRef
    )
  }

  // Wave 4: Staged Global-Phase Fallback (deep multi-floor global phase alignment)
  if (bestRef.moves === null && performance.now() < hardDeadline) {
    runStagedSearch(
      cmap,
      pool,
      rootSeed,
      {
        weightNum: 30,
        dtGround: 3,
        dtAir: 3,
        xShift: 5,
        yShift: 5,
        vxMode: 1,
        vyDiv: 12,
        phaseStep: Math.max(6, basePhaseStep),
        phaseMode: 2, // global phase
        improveMargin: 4,
        multiMaskQueue: true,
        frontierQueue: true,
        groundSprintMacro: true,
        ballisticOnly: false,
        useTightExtra: false,
        exitOnFirst: true,
        maxNodes: 1200000,
        endTimeMs: hardDeadline,
      },
      12,
      bestRef
    )
  }

  // Anytime speed optimization waves once a valid solution is already secured!
  // Opt Wave 1: Tight ballistic speedrun optimizer (great for corridors, switch puzzles, marathons!)
  if (bestRef.moves !== null && performance.now() < hardDeadline - 1000) {
    const rem = hardDeadline - performance.now()
    const optEnd = Math.min(hardDeadline - 700, performance.now() + Math.min(4000, rem * 0.25))
    if (bestRef.best >= 1500) {
      // For very long solutions, use staged tight ballistic search to shave 100+ frames
      runStagedSearch(
        cmap,
        pool,
        rootSeed,
        {
          weightNum: 18, // weight 1.125
          dtGround: 3,
          dtAir: 3,
          xShift: 4,
          yShift: 4,
          vxMode: 1,
          vyDiv: 10,
          phaseStep: Math.max(4, ((basePhaseStep * 2) / 3) | 0),
          phaseMode: 0,
          improveMargin: 0,
          multiMaskQueue: false,
          frontierQueue: false,
          groundSprintMacro: true,
          ballisticOnly: true,
          useTightExtra: true,
          exitOnFirst: true,
          maxNodes: 900000,
          endTimeMs: optEnd,
        },
        10,
        bestRef
      )
    } else {
      runSearchWave(
        cmap,
        pool,
        [rootSeed],
        {
          weightNum: 17, // weight 1.0625
          dtGround: 3,
          dtAir: 3,
          xShift: 4,
          yShift: 4,
          vxMode: 1,
          vyDiv: 10,
          phaseStep: Math.max(4, ((basePhaseStep * 2) / 3) | 0),
          phaseMode: 0,
          improveMargin: 0,
          multiMaskQueue: false,
          frontierQueue: false,
          groundSprintMacro: false,
          ballisticOnly: true,
          useTightExtra: true,
          exitOnFirst: false,
          maxNodes: 1000000,
          endTimeMs: optEnd,
        },
        bestRef
      )
    }
  }

  // Opt Wave 2: Balanced full air-steering optimizer (dt=3/3, weight 1.1875, local BFS phase)
  if (bestRef.moves !== null && performance.now() < hardDeadline - 800) {
    const rem = hardDeadline - performance.now()
    runSearchWave(
      cmap,
      pool,
      [rootSeed],
      {
        weightNum: 19, // weight 1.1875
        dtGround: 3,
        dtAir: 3,
        xShift: 4,
        yShift: 4,
        vxMode: 1,
        vyDiv: 10,
        phaseStep: Math.max(4, ((basePhaseStep * 2) / 3) | 0),
        phaseMode: 0,
        improveMargin: 0,
        multiMaskQueue: false,
        frontierQueue: false,
        groundSprintMacro: false,
        ballisticOnly: false,
        useTightExtra: true,
        exitOnFirst: false,
        maxNodes: 1200000,
        endTimeMs: Math.min(hardDeadline - 500, performance.now() + Math.min(4000, rem * 0.35)),
      },
      bestRef
    )
  }

  // Opt Wave 3: Ultra-fine dt=2/2 near-optimal optimizer (weight 1.0625, branch-and-bound)
  if (bestRef.moves !== null && performance.now() < hardDeadline - 600) {
    const rem = hardDeadline - performance.now()
    runSearchWave(
      cmap,
      pool,
      [rootSeed],
      {
        weightNum: 17, // weight 1.0625
        dtGround: 2,
        dtAir: 2,
        xShift: 4,
        yShift: 4,
        vxMode: 1,
        vyDiv: 8,
        phaseStep: Math.max(4, basePhaseStep >> 1),
        phaseMode: cmap.movers.length >= 4 && cmap.h <= 20 ? 2 : 0,
        improveMargin: 0,
        multiMaskQueue: false,
        frontierQueue: false,
        groundSprintMacro: false,
        ballisticOnly: false,
        useTightExtra: false,
        exitOnFirst: false,
        maxNodes: 1300000,
        endTimeMs: Math.min(hardDeadline - 350, performance.now() + Math.min(4500, rem * 0.65)),
      },
      bestRef
    )
  }

  // Final verified greedy frame-trimming pass
  if (bestRef.moves !== null && performance.now() < hardDeadline - 100) {
    bestRef.moves = trimSolution(cmap, bestRef.moves, hardDeadline - 50)
  }

  return bestRef.moves ?? []
}
