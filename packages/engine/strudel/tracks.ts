import { STRUDEL_CATALOG } from './catalog.ts'
import type { StrudelTrackSpec } from './dsl.ts'

// Only the generator and local judge import reference programs.
const references: Record<(typeof STRUDEL_CATALOG)[number]['id'], string> = {
  'demo-00': `setcpm(120/4)
stack(
  s("bd ~ bd ~, ~ sd ~ sd, hh*8").gain(0.55),
  note("c2 c2 g1 a1").s("bass").gain(0.42),
  note("<[c4,e4,g4] [g3,b3,d4] [a3,c4,e4] [f3,a3,c4]>").s("epiano").gain(0.36)
)`,
  'track-01': `setcpm(120/4)
stack(
  s("bd ~ [bd ~] bd, ~ sd ~ sd, hh*8").gain(0.55),
  note("a1 a1 a2 g1 e1 e1 g1 g2").s("bass").gain(0.45)
)`,
  'track-02': `setcpm(110/4)
stack(
  s("bd ~ ~ bd, ~ sd ~ [sd rim], hh*8").gain(0.55),
  note("<[d3,f3,a3,c4] [g2,b2,d3,f3] [c3,e3,g3,b3] [a2,c3,e3,g3]>").s("epiano").room(0.25).gain(0.42),
  note("<[a4 f4 d4 e4] [b4 g4 d4 f4] [g4 e4 c4 d4] [e4 c4 a3 g4]>").s("pluck").delay(0.2).gain(0.34)
)`,
  'track-03': `setcpm(128/4)
stack(
  s("bd*4, ~ cp ~ cp, [~ oh]*4, hh*16").gain(0.58),
  note("c2 c2 eb2 c2 f2 eb2 g1 bb1").s("sawtooth").lpf(sine.range(280, 2200).slow(2)).lpq(6).gain(0.45),
  note("~ c4 ~ eb4 g4 ~ f4 eb4").s("square").lpf(1800).delay(0.35).delaytime(0.234).gain(0.28)
)`,
  'track-04': `setcpm(124/4)
stack(
  s("bd(3,8), cp(2,8,2), hh(11,16), cb(5,16)").gain(0.52),
  note("e2 ~ e2 g2 a2 ~ b1 d2").s("bass").gain(0.42),
  note("e4 g4 b4 d5").s("pluck").every(4, fast(2)).lpf(2800).delay(0.25).gain(0.34)
)`,
  'track-05': `setcpm(116/4)
stack(
  s("bd ~ bd [~ bd], ~ sd ~ sd, hh*8, [~ ~ ~ oh]").every(4, (x) => stack(x, s("~ ~ ht mt lt ~"))).gain(0.5),
  note("<f1 f1 db1 eb1>*4").s("bass").gain(0.4),
  note("<[f3,ab3,c4] [c3,eb3,g3] [db3,f3,ab3] [eb3,g3,bb3]>").s("pad").room(0.45).gain(0.28),
  note("c4 eb4 f4 ab4").s("epiano").pan(sine.slow(2)).delay(0.25).gain(0.28),
  note("<[ab4 ~ g4 f4] [g4 ~ f4 eb4] [f4 ~ ab4 bb4] [c5 ~ bb4 g4]>").s("supersaw").lpf(2200).delay(0.28).room(0.4).gain(0.24)
)`,
}

export const STRUDEL_TRACKS: StrudelTrackSpec[] = STRUDEL_CATALOG.map((track) => ({
  ...track,
  referenceCode: references[track.id],
}))

export const STRUDEL_TEST_TRACKS = STRUDEL_TRACKS.filter((t) => !t.demo)
export const STRUDEL_DEMO_TRACK = STRUDEL_TRACKS.find((t) => t.demo)!
