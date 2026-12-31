import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 4。先对照 22 和 33，再改变同一数字的长度，辨认阈值和连锁。
// 2122 同步删 1 和 22 后留下 2，若先删最左边再扫描会误得空串。
// 11 次可试四种阈值、超长段、两端接合、不同轮次与左右次序。
export default definePuzzle<string>({
  title: '四种数字',
  tags: ['auto-generate', 'process'],
  author: { model: 'gpt-6.3-astra', effort: 'high', date: '2026-12-31' },
  kind: 'json',
  level: 4,
  limit: 11,
  description: '输入一个由 1、2、3、4 组成的字符串，长度为 1～16。输出由这四种字符组成的字符串，可以为空。',
  schema: z.string().regex(/^[1-4]{1,16}$/),
  initial: '34411224432',
  samples: ['234432', '331224', '42224', '32123'],
  tests: ['21224', '43443333443', '433212334', '44221342212'],
  extra: [
    '1',
    '2',
    '3',
    '4',
    '22',
    '33',
    '444',
    '4444',
    '3333',
    '22222',
    '2122',
    '2212',
    '34343',
    '4433344',
    '33133',
    '323232',
    '233132',
    '43212234',
    '33212233',
    '33212344',
    '4444222331122333',
    '1111111111111111',
    '4444444444444444',
  ],
  alternates: ['42212', '34433334434', '43321233', '21224312244', '332122334', '24333342'],
  generate: (r) => {
    let s = ''
    const n = 5 + r(12)
    while (s.length < n) s += String(1 + r(4)).repeat(1 + r(3))
    return s.slice(0, n)
  },
  features: (s, out) => [s.length, new Set(s).size, String(out).length, (s.match(/(.)\1*/g) ?? []).length],
  solve: (s) => {
    while (true) {
      const next = s.replace(/(.)\1*/g, (block) => (block.length >= Number(block[0]) ? '' : block))
      if (next === s) return s
      s = next
    }
  },
  rule: '每轮按数字相同且连续分成尽可能长的段，同时删掉所有长度至少为段内数字的段，拼合余串，重复直到不变。',
  checks: [
    ['444', '444'],
    ['3333', ''],
    ['2122', '2'],
    ['2212', '2'],
    ['32123', '33'],
    ['433212334', '44'],
    ['331224', '334'],
    ['33212233', '33233'],
  ],
})
