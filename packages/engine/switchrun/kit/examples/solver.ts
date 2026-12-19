type Level = {
  version: string
  name: string
  rows: string[]
  motion?: { x: number; y: number; axis: 'x' | 'y'; period: number }[]
}
type Move = [frames: number, keys: number]

export function solve(map: Level, budget: { timeMs: number }): Move[] {
  // 在此实现模拟和求解。尚未找到可通关的操作时返回空数组。
  return []
}
