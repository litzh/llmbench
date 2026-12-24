import type { StrudelTrackSpec } from './dsl.ts'

export const STRUDEL_TRACKS: StrudelTrackSpec[] = [
  {
    id: 'demo-00',
    title: '示范曲 · 晴空节拍',
    level: 1,
    demo: true,
    bpm: 120,
    cps: 0.5,
    durationSec: 8,
    renderLimit: 6,
    maxChars: 420,
    maxLines: 20,
    description: '公开示范曲（附完整参考代码与目标音频），用于校准速度、音色库响度基准与 Strudel 写法。',
    focus: '基础四拍鼓组 + 合成贝斯 + 电钢和弦',
    referenceCode: `setcpm(120/4)
stack(
  s("bd ~ bd ~, ~ sd ~ sd, hh*8").gain(0.55),
  note("c2 c2 g1 a1").s("bass").gain(0.42),
  note("<[c4,e4,g4] [g3,b3,d4] [a3,c4,e4] [f3,a3,c4]>").s("epiano").gain(0.36)
)`,
  },
  {
    id: 'track-01',
    title: '霓虹脉冲',
    level: 1,
    bpm: 120,
    cps: 0.5,
    durationSec: 8,
    renderLimit: 6,
    maxChars: 380,
    maxLines: 18,
    description: '4/4 拍基础电子律动与八度跳动低音线（120 BPM，4 个完整循环）。',
    focus: 'BPM 识别、基础鼓组定位与单声部低音音高提取',
    referenceCode: `setcpm(120/4)
stack(
  s("bd ~ [bd ~] bd, ~ sd ~ sd, hh*8").gain(0.55),
  note("a1 a1 a2 g1 e1 e1 g1 g2").s("bass").gain(0.45)
)`,
  },
  {
    id: 'track-02',
    title: '午夜电钢',
    level: 2,
    bpm: 110,
    cps: 110 / 240,
    durationSec: 8.73,
    renderLimit: 8,
    maxChars: 560,
    maxLines: 24,
    description: '110 BPM 的爵士电钢四和弦进行、轻柔鼓边律动与拨弦主旋律（4 个完整循环）。',
    focus: '多声部音高分离（四和弦进行 + 旋律线）与柔鼓编排',
    referenceCode: `setcpm(110/4)
stack(
  s("bd ~ ~ bd, ~ sd ~ [sd rim], hh*8").gain(0.55),
  note("<[d3,f3,a3,c4] [g2,b2,d3,f3] [c3,e3,g3,b3] [a2,c3,e3,g3]>").s("epiano").room(0.25).gain(0.42),
  note("<[a4 f4 d4 e4] [b4 g4 d4 f4] [g4 e4 c4 d4] [e4 c4 a3 g4]>").s("pluck").delay(0.2).gain(0.34)
)`,
  },
  {
    id: 'track-03',
    title: '酸液扫频',
    level: 3,
    bpm: 128,
    cps: 128 / 240,
    durationSec: 7.5,
    renderLimit: 8,
    maxChars: 680,
    maxLines: 26,
    description: '128 BPM Acid 风格舞曲，包含四拍底鼓、反拍开镲、高共振低通滤波扫频与方波延迟动机。',
    focus: '时变 LFO 滤波扫频（lpf + lpq）与延迟回声参数还原',
    referenceCode: `setcpm(128/4)
stack(
  s("bd*4, ~ cp ~ cp, [~ oh]*4, hh*16").gain(0.58),
  note("c2 c2 eb2 c2 f2 eb2 g1 bb1").s("sawtooth").lpf(sine.range(280, 2200).slow(2)).lpq(6).gain(0.45),
  note("~ c4 ~ eb4 g4 ~ f4 eb4").s("square").lpf(1800).delay(0.35).delaytime(0.234).gain(0.28)
)`,
  },
  {
    id: 'track-04',
    title: '欧几里得脉冲',
    level: 4,
    bpm: 124,
    cps: 124 / 240,
    durationSec: 7.74,
    renderLimit: 10,
    maxChars: 820,
    maxLines: 30,
    description: '124 BPM 复节奏片段，融合欧几里得打击乐与每 4 小节触发一次的双倍速加花变奏。',
    focus: '欧几里得切分节奏（euclid）与跨小节宏结构变化（every）',
    referenceCode: `setcpm(124/4)
stack(
  s("bd(3,8), cp(2,8,2), hh(11,16), cb(5,16)").gain(0.52),
  note("e2 ~ e2 g2 a2 ~ b1 d2").s("bass").gain(0.42),
  note("e4 g4 b4 d5").s("pluck").every(4, fast(2)).lpf(2800).delay(0.25).gain(0.34)
)`,
  },
  {
    id: 'track-05',
    title: '星际合成交响',
    level: 5,
    bpm: 116,
    cps: 116 / 240,
    durationSec: 8.28,
    renderLimit: 12,
    maxChars: 1150,
    maxLines: 36,
    description: '116 BPM 五轨完整电子编曲，包含通鼓过门、厚重贝斯、失谐铺底和弦、左右声像摆动电钢琶音与超级锯齿主音。',
    focus: '五轨立体声编曲、声部音量平衡、声像摆动（pan）与空间混响/延迟',
    referenceCode: `setcpm(116/4)
stack(
  s("bd ~ bd [~ bd], ~ sd ~ sd, hh*8, [~ ~ ~ oh]").every(4, (x) => stack(x, s("~ ~ ht mt lt ~"))).gain(0.5),
  note("<f1 f1 db1 eb1>*4").s("bass").gain(0.4),
  note("<[f3,ab3,c4] [c3,eb3,g3] [db3,f3,ab3] [eb3,g3,bb3]>").s("pad").room(0.45).gain(0.28),
  note("c4 eb4 f4 ab4").s("epiano").pan(sine.slow(2)).delay(0.25).gain(0.28),
  note("<[ab4 ~ g4 f4] [g4 ~ f4 eb4] [f4 ~ ab4 bb4] [c5 ~ bb4 g4]>").s("supersaw").lpf(2200).delay(0.28).room(0.4).gain(0.24)
)`,
  },
]

export const STRUDEL_TEST_TRACKS = STRUDEL_TRACKS.filter((t) => !t.demo)
export const STRUDEL_DEMO_TRACK = STRUDEL_TRACKS.find((t) => t.demo)!
