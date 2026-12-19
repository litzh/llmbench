// 可用 import type 引用，或将需要的声明复制到提交文件中。
export type Motion = { x: number; y: number; axis: 'x' | 'y'; period: number }
export type Level = {
  version: string
  name: string
  rows: string[]
  motion?: Motion[]
}
export type Move = [frames: number, keys: number]
export type Solve = (map: Level, budget: { timeMs: number }) => Move[] | Promise<Move[]>

export type Frame = {
  frame: number
  input: number
  x: number
  y: number
  vx: number
  vy: number
  grounded: boolean
  bouncing: boolean
  mask: number
  status: 'playing' | 'won' | 'pit' | 'spikes' | 'crushed' | 'enemy' | 'timeout'
}
