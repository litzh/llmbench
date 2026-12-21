import { compile, UNIT, type World } from '../game.ts'

export type Side = 0 | 1
export type Pair<T> = [T, T]
export type Arena = {
  id: string
  name: string
  theme: number
  hint: string
  lanes: Pair<World>
}

// T is the second start. Without H both players race for G.
export function arena(
  id: string,
  name: string,
  theme: number,
  hint: string,
  rows: string[],
): Arena {
  const separate = rows.some((row) => row.includes('H'))
  const lanes = ([0, 1] as const).map((side) =>
    compile({
      name,
      rows: rows.map((row) =>
        row
          .replaceAll(side ? 'S' : 'T', '.')
          .replaceAll('T', 'S')
          .replaceAll(side && separate ? 'G' : 'H', '.')
          .replaceAll('H', 'G'),
      ),
    }),
  ) as Pair<World>
  for (const world of lanes) {
    const x = Math.floor(world.spawn.x / UNIT),
      y = Math.floor(world.spawn.y / UNIT)
    if (!'#='.includes(world.rows[y + 1][x])) throw Error('复活点需要固定支撑')
  }
  return { id, name, theme, hint, lanes }
}

function grid(pieces: [x: number, y: number, tiles: string][]) {
  const rows = Array.from({ length: 17 }, () => '.'.repeat(42))
  for (const [x, y, s] of pieces) rows[y] = rows[y].slice(0, x) + s + rows[y].slice(x + s.length)
  return rows
}

const rock = '#'.repeat(42)
export const arenas = [
  arena(
    'bridges',
    '交错悬桥',
    0,
    '上下两条赛道各有一座悬桥。跳起碰到高处的开关，可以撤掉对方脚下的桥。',
    grid([
      [0, 7, rock],
      [0, 15, rock],
      [0, 16, rock],
      [2, 6, 'S'],
      [2, 14, 'T'],
      [39, 6, 'G'],
      [39, 14, 'H'],
      [10, 7, 'RRRRRR'],
      [10, 8, '^^^^^^'],
      [13, 12, '1'],
      [23, 15, 'BBBBBB'],
      [23, 16, '^^^^^^'],
      [26, 4, '2'],
      [5, 4, '==='],
      [18, 5, '=='],
      [31, 3, '==='],
      [33, 6, '^^'],
      [7, 11, '==='],
      [18, 14, '^^'],
      [30, 12, '==='],
      [35, 14, '#'],
    ]),
  ),
  arena(
    'harbor',
    '汇流港',
    2,
    '从高架和港底同时出发。黄色开关可以截断高架，两条路线在终点前汇合。',
    grid([
      [0, 15, rock],
      [0, 16, rock],
      [0, 7, '#########RRRRR######YYYYYY###'],
      [2, 6, 'S'],
      [1, 14, 'T'],
      [39, 10, 'G'],
      [9, 6, '^'],
      [6, 4, '==='],
      [12, 14, '1'],
      [18, 14, '^^'],
      [22, 11, '3'],
      [9, 11, '==='],
      [21, 13, '####'],
      [26, 14, '*'],
      [27, 12, '==='],
      [29, 13, '####'],
      [31, 11, '###BBB#####'],
      [34, 14, '^^^'],
      [30, 9, '2'],
      [37, 8, '==='],
    ]),
  ),
  arena(
    'locks',
    '回声闸门',
    1,
    '同色开关可以反复翻转。抢先开启闸门，也要提防对手在你穿过时反向操作。',
    grid([
      [0, 7, rock],
      [0, 15, rock],
      [0, 16, rock],
      [1, 6, 'S'],
      [2, 14, 'T'],
      [39, 6, 'G'],
      [39, 14, 'H'],
      [6, 6, '1'],
      [10, 6, 'RR'],
      [10, 5, 'RR'],
      [14, 6, 'bb'],
      [14, 5, 'bb'],
      [8, 14, '2'],
      [12, 14, 'BB'],
      [12, 13, 'BB'],
      [16, 14, 'rr'],
      [16, 13, 'rr'],
      [16, 4, '1'],
      [18, 12, '2'],
      [20, 6, '3'],
      [22, 14, '3'],
      [24, 7, 'yyyyy'],
      [24, 8, '^^^^^'],
      [26, 15, 'YYYYY'],
      [26, 16, '^^^^^'],
      [26, 4, '3'],
      [28, 12, '3'],
      [32, 6, '^^'],
      [34, 14, '^^'],
      [35, 4, '==='],
      [37, 11, '==='],
    ]),
  ),
]
