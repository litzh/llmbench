// Named-stream deterministic PRNG (KeyedRng) matching Poker Rogue's per-key queue concept.
// Every stream state is a plain uint32 stored inside RunState.rngState so the entire
// run state is 100% JSON-serializable, undoable, and seed-reproducible.

/** FNV-1a 32-bit string hash */
export function hashString32(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Mulberry32 single step returning [nextState, float in [0, 1)] */
function mulberry32Step(state: number): [number, number] {
  let t = (state + 0x6d2b79f5) >>> 0;
  const nextState = t;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const out = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return [nextState, out];
}

export class KeyedRng {
  private readonly seed: string;
  private readonly streams: Record<string, number>;

  constructor(seed: string, streams: Record<string, number>) {
    this.seed = seed;
    this.streams = streams;
  }

  /** Advance named stream `key` and return uniform float in [0, 1) */
  nextFloat(key: string): number {
    let cur = this.streams[key];
    if (cur === undefined) {
      cur = hashString32(`${this.seed}::${key}`);
    }
    const [next, value] = mulberry32Step(cur);
    this.streams[key] = next;
    return value;
  }

  /** Integer in [min, max] inclusive */
  nextInt(key: string, min: number, max: number): number {
    if (max <= min) return min;
    return min + Math.floor(this.nextFloat(key) * (max - min + 1));
  }

  /** Pick uniformly from non-empty array */
  pick<T>(key: string, items: readonly T[]): T {
    if (items.length === 0) {
      throw new Error(`KeyedRng.pick called with empty array for key=${key}`);
    }
    const idx = Math.floor(this.nextFloat(key) * items.length);
    return items[idx]!;
  }

  /** Weighted pick from items with positive weights */
  pickWeighted<T>(key: string, entries: readonly { item: T; weight: number }[]): T {
    const total = entries.reduce((acc, e) => acc + Math.max(0, e.weight), 0);
    if (total <= 0 || entries.length === 0) {
      throw new Error(`KeyedRng.pickWeighted called with non-positive total weight for key=${key}`);
    }
    let roll = this.nextFloat(key) * total;
    for (const entry of entries) {
      roll -= Math.max(0, entry.weight);
      if (roll <= 0) return entry.item;
    }
    return entries[entries.length - 1]!.item;
  }

  /** Fisher-Yates deterministic shuffle returning a new array */
  shuffle<T>(key: string, items: readonly T[]): T[] {
    const arr = [...items];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.nextFloat(key) * (i + 1));
      const tmp = arr[i]!;
      arr[i] = arr[j]!;
      arr[j] = tmp;
    }
    return arr;
  }

  /** Listed probability roll: `numerator` in `denominator` (with Oops! All 6s factor) */
  rollListed(key: string, numerator: number, denominator: number, probMultiplier = 1): boolean {
    const effective = numerator * probMultiplier;
    if (effective >= denominator) return true;
    if (effective <= 0) return false;
    return this.nextFloat(key) < effective / denominator;
  }
}

/** Generate a Poker Rogue-style 8-char seed (excludes '0' and 'O') */
export function generateSeed(): string {
  const digits = "123456789";
  const lettersAN = "ABCDEFGHIJKLMN";
  const lettersPZ = "PQRSTUVWXYZ";
  let out = "";
  for (let i = 0; i < 8; i++) {
    const r = Math.random();
    if (r < 0.3) {
      out += digits[Math.floor(Math.random() * digits.length)];
    } else if (r < 0.685) {
      out += lettersAN[Math.floor(Math.random() * lettersAN.length)];
    } else {
      out += lettersPZ[Math.floor(Math.random() * lettersPZ.length)];
    }
  }
  return out;
}

/** Normalize manually entered seed per Poker Rogue rules (uppercase, 0->O, max 8 chars) */
export function normalizeSeed(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replaceAll("0", "O")
    .replace(/[^A-Z1-9]/g, "")
    .slice(0, 8);
}
