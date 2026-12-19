import type { Move } from './game.ts'

// Each pair holds [duration in frames, input bitmask]. No keyframes or saved positions.
export const solutions: Move[][] = [
  [
    [44, 2],
    [50, 6],
    [21, 2],
    [50, 14],
    [3, 2],
    [50, 6],
    [51, 10],
    [52, 6],
    [3, 2],
    [38, 6],
  ],
  [
    [88, 10],
    [20, 1],
    [40, 5],
    [18, 1],
    [38, 13],
    [169, 2],
    [47, 6],
    [9, 2],
    [45, 14],
    [5, 10],
    [75, 14],
  ],
  [
    [106, 10],
    [9, 6],
    [48, 2],
    [30, 14],
    [44, 10],
    [52, 6],
    [4, 2],
    [38, 6],
  ],
  [
    [30, 10],
    [40, 14],
    [32, 0],
    [14, 10],
    [50, 14],
    [9, 10],
    [42, 6],
    [16, 2],
    [4, 6],
    [37, 2],
  ],
]

// A faster demonstration for the first course, using short jumps and a running start.
export const sprint: Move[] = [
  [31, 10],
  [4, 14],
  [36, 10],
  [12, 14],
  [37, 10],
  [18, 14],
  [56, 10],
  [32, 14],
  [16, 10],
  [12, 14],
  [30, 10],
]
