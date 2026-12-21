type Level = {
  version: string
  name: string
  rows: string[]
  motion?: { x: number; y: number; axis: 'x' | 'y'; period: number }[]
}
type Move = [frames: number, keys: number]

type State = {
  x: number; y: number; vx: number; vy: number
  input: number; grounded: boolean; bouncing: boolean; mask: number
  frame: number; status: string
}
type Node = State & { parent: Node | null; keys: number; duration: number; depth: number; visited: number; hits: number }

const W = 256
const PW = 192
const ACTIONS = [0, 1, 2, 4, 5, 6, 9, 10, 13, 14]

export function solve(map: Level, budget: { timeMs: number }): Move[] {
  const started = performance.now()
  const deadline = started + Math.max(100, budget.timeMs - 900)
  const rows = map.rows
  const height = rows.length
  const width = rows[0].length
  const cells = rows.join('')
  let sx = 0, sy = 0, gx = 0, gy = 0
  const switches: { x: number; y: number; bit: number }[] = []
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const c = rows[y][x]
    if (c === 'S') { sx = x * W + 32; sy = y * W }
    if (c === 'G') { gx = x * W + 128; gy = y * W + 128 }
    if (c === '1' || c === '2' || c === '3') switches.push({ x: x * W + 128, y: y * W + 128, bit: 1 << (c.charCodeAt(0) - 49) })
  }
  const motions = (map.motion || []).map(m => ({ ...m })).sort((a, b) => a.y - b.y || a.x - b.x)
  // '<' and '>' are ordered by their anchors, independently of the motion list.
  const movers: { x: number; y: number; axis: string; period: number; enemy: boolean }[] = []
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const c = rows[y][x]
    if (c !== '<' && c !== '>') continue
    const m = motions.find(q => q.x === x && q.y === y)
    movers.push({ x, y, axis: m?.axis || 'x', period: m?.period || 240, enemy: c === '>' })
  }
  let cycle = movers.length ? 60 : 1
  for (const m of movers) {
    const p = m.period
    let a = cycle, b = p
    while (b) { const t = a % b; a = b; b = t }
    cycle = cycle / a * p
  }
  const mx: number[][] = [], my: number[][] = []
  for (let f = 0; f <= cycle; f++) {
    mx[f] = []; my[f] = []
    for (let i = 0; i < movers.length; i++) {
      const m = movers[i]
      const t = f % m.period
      const d = Math.floor(Math.min(t, m.period - t) * 1536 / m.period)
      mx[f][i] = m.x * W + (m.axis === 'x' ? d : 0)
      my[f][i] = m.y * W + (m.axis === 'y' ? d : 0)
    }
  }

  function solid(c: string, mask: number): boolean {
    if (c === '#') return true
    if (c === 'R') return (mask & 1) === 0
    if (c === 'B') return (mask & 2) === 0
    if (c === 'Y') return (mask & 4) === 0
    if (c === 'r') return (mask & 1) !== 0
    if (c === 'b') return (mask & 2) !== 0
    if (c === 'y') return (mask & 4) !== 0
    return false
  }
  function at(x: number, y: number): string {
    return x < 0 || x >= width || y < 0 || y >= height ? '.' : cells[y * width + x]
  }
  function overlap(x: number, y: number, tx: number, ty: number): boolean {
    return x < tx + 232 && x + PW > tx + 24 && y < ty + W && y + W > ty + 32
  }
  function contacts(x: number, y: number): number {
    let bits = 0
    const c0 = Math.max(0, Math.floor((x - 232 + 1) / W))
    const c1 = Math.min(width - 1, Math.floor((x + PW - 24 - 1) / W))
    const r0 = Math.max(0, Math.floor((y - W + 1) / W))
    const r1 = Math.min(height - 1, Math.floor((y + W - 32 - 1) / W))
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const ch = at(c, r)
      if ((ch === '1' || ch === '2' || ch === '3') && overlap(x, y, c * W, r * W)) {
        bits |= 1 << (ch.charCodeAt(0) - 49)
      }
    }
    return bits
  }
  function headSafe(s: State, y: number): boolean {
    if (y < 0) return false
    const row = Math.floor(y / W)
    const c0 = Math.floor(s.x / W), c1 = Math.floor((s.x + PW - 1) / W)
    for (let c = c0; c <= c1; c++) if (solid(at(c, row), s.mask)) return false
    return true
  }

  function step(old: State, input: number): State {
    const s: State = {
      x: old.x, y: old.y, vx: old.vx, vy: old.vy, input,
      grounded: false, bouncing: old.bouncing, mask: old.mask,
      frame: old.frame + 1, status: 'playing'
    }
    const dir = (input & 1) ? -1 : (input & 2) ? 1 : 0
    const target = dir * ((input & 8) ? 32 : 18)
    if (old.grounded) {
      if (dir) {
        const change = dir * s.vx < 0 ? 3 : 1
        s.vx = s.vx < target ? Math.min(target, s.vx + change) : Math.max(target, s.vx - change)
      } else s.vx -= Math.sign(s.vx) * Math.min(2, Math.abs(s.vx))
    } else if (dir) {
      s.vx = s.vx < target ? Math.min(target, s.vx + 1) : Math.max(target, s.vx - 1)
    }
    if (old.grounded && (input & 4) && !(old.input & 4)) s.vy = Math.abs(s.vx) >= 25 ? -67 : -59
    if (s.vy < -36 && !old.bouncing && !(input & 4)) s.vy = -36
    s.vy = Math.min(80, s.vy + (s.vy < 0 ? 2 : 3))
    let extraX = 0, extraY = 0
    const pf = old.frame % cycle, nf = s.frame % cycle
    if (old.grounded) {
      for (let i = 0; i < movers.length; i++) {
        if (movers[i].enemy) continue
        if (old.y + W === my[pf][i] && old.x < mx[pf][i] + 512 && old.x + PW > mx[pf][i]) {
          extraX = mx[nf][i] - mx[pf][i]
          extraY = my[nf][i] - my[pf][i]
          break
        }
      }
    }
    const dx = s.vx + extraX, dy = s.vy + extraY
    const oldX = old.x, oldY = old.y
    s.x += dx
    if (dx !== 0) {
      const col = Math.floor((dx > 0 ? s.x + PW - 1 : s.x) / W)
      const r0 = Math.floor(oldY / W), r1 = Math.floor((oldY + W - 1) / W)
      for (let r = r0; r <= r1; r++) {
        if (col < 0 || col >= width || solid(at(col, r), old.mask)) {
          if (dx > 0) s.x = col * W - PW
          else s.x = (col + 1) * W
          s.vx = 0
          break
        }
      }
    }
    s.y += dy
    if (dy < 0) {
      if (s.y < 0) { s.y = 0; s.vy = 0 }
      else {
        const row = Math.floor(s.y / W)
        const c0 = Math.floor(s.x / W), c1 = Math.floor((s.x + PW - 1) / W)
        for (let c = c0; c <= c1; c++) if (solid(at(c, row), old.mask)) {
          s.y = (row + 1) * W; s.vy = 0; break
        }
      }
    } else {
      const row = Math.floor((s.y + W - 1) / W)
      const top = row * W
      const c0 = Math.floor(s.x / W), c1 = Math.floor((s.x + PW - 1) / W)
      for (let c = c0; c <= c1; c++) {
        const ch = at(c, row)
        let hit = solid(ch, old.mask)
        if (!hit && oldY + W <= top && (ch === '=' || ch === '*')) hit = true
        if (hit) {
          s.y = top - W
          if (ch === '*' && oldY + W <= top) {
            s.vy = -92; s.grounded = false; s.bouncing = true
            break
          }
          s.vy = 0; s.grounded = true; s.bouncing = false
        }
      }
    }
    for (let i = 0; i < movers.length; i++) {
      const m = movers[i]
      const prevAbove = oldY + W <= my[pf][i]
      const horizontal = s.x < mx[nf][i] + (m.enemy ? W : 512) && s.x + PW > mx[nf][i]
      if (!m.enemy) {
        if (horizontal && prevAbove && s.y + W >= my[nf][i] && s.vy >= 0) {
          const yy = my[nf][i] - W
          if (!headSafe(s, yy)) { s.status = 'crushed'; return s }
          s.y = yy; s.vy = 0; s.grounded = true; s.bouncing = false
        }
      } else if (horizontal && s.y < my[nf][i] + W && s.y + W > my[nf][i]) {
        if (prevAbove && s.vy >= 0) {
          const yy = my[nf][i] - W
          if (!headSafe(s, yy)) { s.status = 'crushed'; return s }
          s.y = yy; s.vy = -68; s.grounded = false; s.bouncing = true
        } else { s.status = 'enemy'; return s }
      }
    }
    if (s.y >= height * W) { s.status = 'pit'; return s }
    const c0 = Math.max(0, Math.floor(s.x / W) - 1)
    const c1 = Math.min(width - 1, Math.floor((s.x + PW - 1) / W) + 1)
    const r0 = Math.max(0, Math.floor(s.y / W) - 1)
    const r1 = Math.min(height - 1, Math.floor((s.y + W - 1) / W) + 1)
    let goal = false, spikes = false, toggle = 0
    const previousContacts = contacts(oldX, oldY)
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const ch = at(c, r)
      if (!overlap(s.x, s.y, c * W, r * W)) continue
      if (ch === '^') spikes = true
      else if (ch === 'G') goal = true
      else if (ch === '1' || ch === '2' || ch === '3') {
        const bit = 1 << (ch.charCodeAt(0) - 49)
        if (!(previousContacts & bit)) toggle |= bit
      }
    }
    if (toggle) {
      s.mask ^= toggle
      if (s.grounded) {
        const row = Math.floor(s.y / W) + 1
        let support = false
        const a = Math.floor(s.x / W), b = Math.floor((s.x + PW - 1) / W)
        for (let c = a; c <= b; c++) {
          const ch = at(c, row)
          if (ch === '=' || solid(ch, s.mask)) support = true
        }
        for (let i = 0; i < movers.length; i++) if (!movers[i].enemy && s.y + W === my[nf][i] && s.x < mx[nf][i] + 512 && s.x + PW > mx[nf][i]) support = true
        s.grounded = support
      }
      const a = Math.floor(s.x / W), b = Math.floor((s.x + PW - 1) / W)
      const r = Math.floor(s.y / W), q = Math.floor((s.y + W - 1) / W)
      for (let yy = r; yy <= q; yy++) for (let xx = a; xx <= b; xx++) {
        if (solid(at(xx, yy), s.mask)) { s.status = 'crushed'; return s }
      }
    }
    if (spikes) { s.status = 'spikes'; return s }
    if (goal) { s.status = 'won'; return s }
    if (s.frame >= 3600) s.status = 'timeout'
    return s
  }

  function run(s: State, keys: number, duration: number, stopSwitch: boolean): State {
    let n = s
    for (let i = 0; i < duration && n.status === 'playing'; i++) {
      n = step(n, keys)
      if (stopSwitch && contacts(n.x, n.y)) break
    }
    return n
  }
  function path(n: Node): Move[] {
    const a: Move[] = []
    while (n.parent) { a.push([n.duration, n.keys]); n = n.parent }
    a.reverse()
    const out: Move[] = []
    for (const m of a) {
      const last = out[out.length - 1]
      if (last && last[1] === m[1]) last[0] += m[0]
      else out.push(m)
    }
    return out
  }
  function distance(s: State, tx: number, ty: number): number {
    const dx = Math.abs(s.x + 96 - tx) / W
    const dy = Math.abs(s.y + 128 - ty) / W
    return (dx + dy * 1.15) * 7
  }
  let allColors = 0
  for (const q of switches) allColors |= q.bit
  let allPlatforms = 0
  for (let i = 0; i < movers.length; i++) if (!movers[i].enemy) allPlatforms |= 1 << i
  // Coarse connectivity is used only to choose switch subgoals. It deliberately
  // ignores jumps and hazards; the exact simulator remains the sole authority.
  const navMaps: Int16Array[][] = []
  const navTargets = [...switches, { x: gx, y: gy, bit: 0 }]
  for (let mask = 0; mask < 8; mask++) {
    navMaps[mask] = []
    for (const target of navTargets) {
      const dist = new Int16Array(width * height); dist.fill(-1)
      const queue = new Int32Array(width * height)
      let head = 0, tail = 0
      const start = Math.floor(target.y / W) * width + Math.floor(target.x / W)
      dist[start] = 0; queue[tail++] = start
      while (head < tail) {
        const cell = queue[head++], x = cell % width, y = Math.floor(cell / width)
        for (const next of [x > 0 ? cell - 1 : -1, x + 1 < width ? cell + 1 : -1, y > 0 ? cell - width : -1, y + 1 < height ? cell + width : -1]) {
          if (next < 0 || dist[next] >= 0 || cells[next] === '^' || solid(cells[next], mask)) continue
          dist[next] = dist[cell] + 1; queue[tail++] = next
        }
      }
      navMaps[mask].push(dist)
    }
  }
  function switchDistance(s: State, index: number): number {
    const x = Math.max(0, Math.min(width - 1, (s.x + 96) >> 8))
    const y = Math.max(0, Math.min(height - 1, (s.y + 128) >> 8))
    const d = navMaps[s.mask][index][y * width + x]
    return d >= 0 ? d * 7 : Infinity
  }
  function heuristic(s: State, visited: number, mode: number, hits = 0): number {
    if (mode === 6) return Math.floor(Math.abs(s.x + 96 - gx) / W * 7 + Math.abs(s.y + 128 - gy) / W)
    let h = distance(s, gx, gy)
    if (mode === 7) {
      const positions = s.frame % cycle
      if ((hits & allPlatforms) !== allPlatforms) {
        h = Infinity
        for (let i = 0; i < movers.length; i++) if (!movers[i].enemy && !(hits & (1 << i))) {
          h = Math.min(h, distance(s, mx[positions][i] + W, my[positions][i]))
        }
      }
      let ridden = 0
      for (let i = 0; i < movers.length; i++) if (!movers[i].enemy && (hits & (1 << i))) ridden++
      h -= ridden * 512
    }
    let repeated = false, advanced = false, seenFirstColor = false
    if (mode === 8) for (const bit of [1, 2, 4]) if (allColors & bit) {
      const k = bit === 1 ? 0 : bit === 2 ? 1 : 2
      if (!seenFirstColor) {
        repeated = ((hits >> (k * 4)) & 15) > 0
        seenFirstColor = true
      } else {
        advanced = ((hits >> (k * 4)) & 15) > 0
        break
      }
    }
    if (mode === 8 && (visited & allColors) === allColors && !repeated) {
      h = Infinity
      let fallback = Infinity
      let designated = 0
      for (const bit of [1, 2, 4]) if (allColors & bit) {
        designated = bit === 1 ? 0 : bit === 2 ? 1 : 2
        break
      }
      for (let i = 0; i < switches.length; i++) {
        const k = switches[i].bit === 1 ? 0 : switches[i].bit === 2 ? 1 : 2
        if (k !== designated) continue
        const geometric = distance(s, switches[i].x, switches[i].y)
        h = Math.min(h, Math.min(switchDistance(s, i), geometric < 24 ? geometric : Infinity))
        fallback = Math.min(fallback, geometric)
      }
      if (!Number.isFinite(h)) h = fallback + 100
    }
    if (mode === 2) {
      let minimum = 15, maximum = 0
      for (const bit of [1, 2, 4]) if (allColors & bit) {
        const k = bit === 1 ? 0 : bit === 2 ? 1 : 2
        const count = (hits >> (k * 4)) & 15
        minimum = Math.min(minimum, count)
        maximum = Math.max(maximum, count)
      }
      let designated = 0
      for (const bit of [1, 2, 4]) if (allColors & bit) {
        const k = bit === 1 ? 0 : bit === 2 ? 1 : 2
        if ((hits >> (k * 4)) & 15) { designated = k; break }
      }
      const designatedCount = (hits >> (designated * 4)) & 15
      if (minimum === 0 || (maximum > 0 && designatedCount < 2)) {
        h = Infinity
        for (const q of switches) {
          const k = q.bit === 1 ? 0 : q.bit === 2 ? 1 : 2
          const count = (hits >> (k * 4)) & 15
          if ((minimum === 0 && count === 0) || (minimum > 0 && k === designated)) h = Math.min(h, distance(s, q.x, q.y))
        }
      }
    } else if ((mode === 1 || mode === 4 || mode === 8) && (visited & allColors) !== allColors) {
      if (mode === 4 && visited === 0) return Math.floor(h)
      h = Infinity
      let fallback = Infinity
      for (let i = 0; i < switches.length; i++) if (!(visited & switches[i].bit)) {
        const geometric = distance(s, switches[i].x, switches[i].y)
        h = Math.min(h, mode === 4 ? geometric : Math.min(switchDistance(s, i), geometric < 24 ? geometric : Infinity))
        fallback = Math.min(fallback, geometric)
      }
      if (!Number.isFinite(h)) h = fallback + 100
      // Once every present colour has been explored, the goal is the sole target.
      let remaining = 0
      for (const bit of [1, 2, 4]) if ((allColors & bit) && !(visited & bit)) remaining++
      h += remaining * 10
    }
    if (mode === 8 && (visited & allColors) === allColors && repeated && !advanced) {
      h = Infinity
      let fallback = Infinity
      let color = 0, first = true
      for (const bit of [1, 2, 4]) if (allColors & bit) {
        const k = bit === 1 ? 0 : bit === 2 ? 1 : 2
        if (first) { color = k; first = false }
        else { color = k; break }
      }
      for (let i = 0; i < switches.length; i++) {
        const k = switches[i].bit === 1 ? 0 : switches[i].bit === 2 ? 1 : 2
        if (k !== color) continue
        h = Math.min(h, switchDistance(s, i))
        fallback = Math.min(fallback, distance(s, switches[i].x, switches[i].y))
      }
      if (!Number.isFinite(h)) h = fallback + 100
    }
    if (mode === 1 || mode === 4 || mode === 8) {
      const v = visited & allColors
      h -= ((v & 1) + ((v >> 1) & 1) + ((v >> 2) & 1)) * 512
    }
    if (mode === 8 && repeated) h -= 1024
    if (mode === 8 && advanced) h -= 2048
    return Math.floor(h)
  }

  function signature(s: State, visited: number, hits = 0): string {
    return (s.x >> 4) + ',' + (s.y >> 4) + ',' + s.vx + ',' + s.vy + ',' + (s.input & 4) + ',' + (+s.grounded) + ',' + (+s.bouncing) + ',' + s.mask + ',' + visited + ',' + hits + ',' + (s.frame % cycle)
  }
  function advanceHits(n: Node, s: State, hits: number): number {
    const entered = contacts(s.x, s.y) & ~contacts(n.x, n.y)
    for (let k = 0; k < 3; k++) if (entered & (1 << k)) {
      if (((hits >> (k * 4)) & 15) < 15) hits += 1 << (k * 4)
      hits = (hits & 0xfff) | ((k + 1) << 12)
    }
    return hits
  }
  function cellKey(s: State): number {
    return (((s.mask * height + Math.max(0, Math.min(height - 1, s.y >> 8))) * width + Math.max(0, Math.min(width - 1, s.x >> 8))) * 2 + (+s.grounded))
  }

  let checkpoint: Node | null = null
  let beamCheckpoint = false
  let navCheckpoint = false
  // Weighted A* with a novelty term. Macro actions reduce corridor cost; one-frame
  // actions remain available at every node for precise jumps and switch timing.
  function search(mode: number, stop: number): Move[] {
  const initial: Node = (mode === 4 || mode === 8) && checkpoint && (checkpoint.mask || checkpoint.visited) ? { ...checkpoint, visited: checkpoint.visited | checkpoint.mask } : {
    x: sx, y: sy, vx: 0, vy: 0, input: 0, grounded: true, bouncing: false,
    mask: 0, frame: 0, status: 'playing', parent: null, keys: 0, duration: 0, depth: 0, visited: 0, hits: 0
  }
  const heap: Node[] = []
  const priority = new Map<Node, number>()
  function push(n: Node, p: number) { priority.set(n, p); heap.push(n); let i = heap.length - 1
    while (i) { const j = (i - 1) >> 1; if ((priority.get(heap[j])! - priority.get(n)!) <= 0) break; heap[i] = heap[j]; i = j }
    heap[i] = n
  }
  function pop(): Node {
    const root = heap[0], n = heap.pop()!
    if (heap.length) { let i = 0
      while (true) { let c = i * 2 + 1; if (c >= heap.length) break
        if (c + 1 < heap.length && priority.get(heap[c + 1])! < priority.get(heap[c])!) c++
        if (priority.get(n)! <= priority.get(heap[c])!) break
        heap[i] = heap[c]; i = c
      }
      heap[i] = n
    }
    priority.delete(root)
    return root
  }
  const seen = new Set<string>()
  const visits = new Map<number, number>()
  seen.add(signature(initial, initial.visited, initial.hits))
  push(initial, heuristic(initial, initial.visited, mode, initial.hits))
  let expansions = 0
  let best: Node | null = null
  let bestSafe: Node | null = null
  const expansionLimit = mode === 8 ? 400000 : 180000
  while (heap.length && performance.now() < stop && expansions < expansionLimit) {
    const n = pop()
    expansions++
    if (!best || heuristic(n, n.visited, mode, n.hits) < heuristic(best, best.visited, mode, best.hits)) best = n
    if (n.grounded && (!bestSafe || heuristic(n, n.visited, mode, n.hits) < heuristic(bestSafe, bestSafe.visited, mode, bestSafe.hits))) bestSafe = n
    const ck = cellKey(n)
    const nv = (visits.get(ck) || 0) + 1
    visits.set(ck, nv)
    const durations = n.grounded ? [1, 2, 4, 8, 16, 32] : [1, 2, 4, 8, 16, 32]
    for (const keys of ACTIONS) {
      // Holding an already-held jump on the ground is equivalent to its non-jump action.
      if (n.grounded && (n.input & 4) && (keys & 4)) continue
      for (const duration of durations) {
        if (n.frame + duration > 3600) continue
        if (!movers.length && keys === 0 && duration > 2) continue
        const s = run(n, keys, duration, mode === 1 || mode === 2 || mode === 4 || mode === 8)
        if (s.status === 'won') {
          return path({ ...s, parent: n, keys, duration: s.frame - n.frame, depth: n.depth + 1, visited: n.visited })
        }
        if (s.status !== 'playing') continue
        const visited = n.visited | contacts(s.x, s.y)
        let hits = mode === 2 || (mode === 8 && (n.visited & allColors) === allColors) ? advanceHits(n, s, n.hits) : n.hits
        if (mode === 7 && s.grounded) {
          const phase = s.frame % cycle
          for (let i = 0; i < movers.length; i++) if (!movers[i].enemy && s.y + W === my[phase][i] && s.x < mx[phase][i] + 512 && s.x + PW > mx[phase][i]) hits |= 1 << i
        }
        const sk = signature(s, mode === 0 || mode === 3 || mode === 5 || mode === 7 ? 0 : visited, mode === 2 || mode === 7 || mode === 8 ? hits : 0)
        if (seen.has(sk)) continue
        seen.add(sk)
        const child: Node = { ...s, parent: n, keys, duration: s.frame - n.frame, depth: n.depth + 1, visited, hits }
        const v = visits.get(cellKey(s)) || 0
        const novelty = Math.min(50, v * 3)
        const jitter = ((child.x * 13 + child.y * 7 + child.frame * 17 + keys * 23) & 15) / 16
        const weight = mode === 3 ? 1 : mode === 5 ? 8 : mode === 2 ? 2 : 4
        push(child, child.frame + heuristic(child, visited, mode, hits) * weight + novelty + jitter)
      }
    }
    if ((expansions & 4095) === 0 && performance.now() >= deadline) break
  }
  if ((mode === 0 || mode === 1 || mode === 4 || mode === 5 || mode === 7 || mode === 8) && best) {
    checkpoint = bestSafe || best
    navCheckpoint = mode === 8
  }
  return []
  }
  function beam(mode: number, stop: number): Move[] {
    let layer: Node[] = [{
      x: sx, y: sy, vx: 0, vy: 0, input: 0, grounded: true, bouncing: false,
      mask: 0, frame: 0, status: 'playing', parent: null, keys: 0, duration: 0, depth: 0, visited: 0, hits: 0
    }]
    const archive = new Map<number, number>()
    const widthBeam = 1400
    while (layer.length && performance.now() < stop) {
      const candidates: { n: Node; p: number }[] = []
      const dedup = new Set<string>()
      for (const n of layer) for (const keys of ACTIONS) {
        const s = step(n, keys)
        if (s.status === 'won') return path({ ...s, parent: n, keys, duration: 1, depth: n.depth + 1, visited: n.visited })
        if (s.status !== 'playing') continue
        const visited = n.visited | contacts(s.x, s.y)
        const hits = mode === 2 ? advanceHits(n, s, n.hits) : n.hits
        const sk = signature(s, mode === 0 || mode === 3 ? 0 : visited, mode === 2 ? hits : 0)
        if (dedup.has(sk)) continue
        dedup.add(sk)
        const child: Node = { ...s, parent: n, keys, duration: 1, depth: n.depth + 1, visited, hits }
        const cell = (cellKey(s) * 8 + visited) * 16 + (mode === 2 ? hits & 15 : 0)
        const count = archive.get(cell) || 0
        archive.set(cell, count + 1)
        const jitter = ((s.x * 11 + s.y * 7 + s.vx * 17 + s.vy * 13 + keys * 31 + s.frame * 19) & 31) / 8
        const weight = mode === 3 ? 1 : 4
        candidates.push({ n: child, p: heuristic(s, visited, mode, hits) * weight + (mode === 2 ? 0 : Math.min(100, count * 4)) + jitter })
      }
      candidates.sort((a, b) => a.p - b.p)
      layer = []
      const perCell = new Map<number, number>()
      // A small per-region cap prevents the whole beam from entering one pit.
      for (let pass = 0; pass < 2 && layer.length < widthBeam; pass++) {
        for (const c of candidates) {
          if (layer.length >= widthBeam) break
          const key = (c.n.mask * 8 + c.n.visited) * width * height + Math.max(0, Math.min(height - 1, c.n.y >> 8)) * width + Math.max(0, Math.min(width - 1, c.n.x >> 8))
          const count = perCell.get(key) || 0
          if (pass === 0 && count >= 5) continue
          perCell.set(key, count + 1)
          layer.push(c.n)
        }
      }
      if ((layer[0]?.frame || 0) >= 3600) break
    }
    if (mode === 2 && layer.length) {
      const count = (v: number) => (v & 1) + ((v >> 1) & 1) + ((v >> 2) & 1)
      const candidate = layer.reduce((a, b) => {
        const ca = count(a.visited | a.mask), cb = count(b.visited | b.mask)
        return ca > cb || (ca === cb && heuristic(a, a.visited, 4) < heuristic(b, b.visited, 4)) ? a : b
      })
      if (!checkpoint || count(candidate.visited | candidate.mask) > count(checkpoint.visited | checkpoint.mask)) {
        checkpoint = candidate
        beamCheckpoint = true
      }
    }
    return []
  }
  const richSwitches = switches.length >= 4
  let result: Move[] = []
  if (richSwitches) {
    result = search(8, Math.min(deadline, performance.now() + 14000))
    if (result.length) return result
    result = beam(0, Math.min(deadline, performance.now() + 4000))
    if (result.length) return result
  } else {
    result = beam(0, Math.min(deadline, performance.now() + 5000))
    if (result.length) return result
  }
  const platformRoute = movers.filter(m => !m.enemy).length >= 2
  if (!richSwitches) {
    result = search(platformRoute ? 7 : 0, Math.min(deadline, performance.now() + (switches.length ? 3500 : 11000)))
    if (result.length) return result
  }
  if (switches.length && performance.now() < deadline) {
    const lowWeightRide = !richSwitches && switches.length === 1 && movers.length > 0
    result = search(lowWeightRide ? 3 : navCheckpoint ? 8 : checkpoint && (checkpoint.mask || checkpoint.visited) ? 4 : richSwitches ? 8 : 1, Math.min(deadline, performance.now() + (richSwitches ? 4000 : 6000)))
    if (result.length) return result
    const coveredBeforeBeam = checkpoint ? (checkpoint.visited | checkpoint.mask) & allColors : 0
    const coveredCount = (coveredBeforeBeam & 1) + ((coveredBeforeBeam >> 1) & 1) + ((coveredBeforeBeam >> 2) & 1)
    if (!navCheckpoint) {
      result = beam(2, Math.min(deadline, performance.now() + 7000))
      if (result.length) return result
    }
    const covered = checkpoint ? (checkpoint.visited | checkpoint.mask) & allColors : 0
    const repeatAfterColors = richSwitches && checkpoint && covered === allColors
    const finalCoveredCount = (covered & 1) + ((covered >> 1) & 1) + ((covered >> 2) & 1)
    const useFinalNav = navCheckpoint || (richSwitches && (beamCheckpoint || repeatAfterColors || finalCoveredCount >= 2))
    result = search(useFinalNav ? 8 : lowWeightRide ? 3 : checkpoint && (checkpoint.mask || checkpoint.visited) ? 4 : 1, deadline)
    if (result.length) return result
  } else if (performance.now() < deadline) {
    result = beam(6, deadline)
    if (result.length) return result
  }
  return []
}
