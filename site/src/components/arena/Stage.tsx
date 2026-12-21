import { useEffect, useMemo, useRef } from 'react'
import { painter, TILE, colors } from '../switchrun/paint'
import { UNIT, PLAYER_WIDTH, FPS } from '../../../../packages/engine/switchrun/game'
import { RESPAWN, sides, type replay } from '../../../../packages/engine/switchrun/duel/battle'

export type Race = ReturnType<typeof replay>
const accents = ['#73f7dc', '#ffd063']
const px = (value: number) => Math.round((value * TILE) / UNIT)

export default function Stage({
  race,
  frame,
  trail,
}: {
  race: Race
  frame: number
  trail: boolean
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const draw = useRef<ReturnType<typeof painter>>(undefined)
  const { arena, history, events } = race
  const world = useMemo(() => {
    const [a, b] = arena.lanes
    return {
      ...a,
      rows: a.rows.map((r, y) =>
        Array.from(r, (c, x) => (b.rows[y][x] === 'G' ? 'G' : c)).join(''),
      ),
    }
  }, [arena])
  useEffect(() => {
    draw.current = painter(canvas.current!, arena.theme)
  }, [arena])
  useEffect(() => {
    const ctx = canvas.current!.getContext('2d')!
    const state = history[frame]
    const [one, two] = state.players
    const path = (side: 0 | 1) =>
      trail
        ? history
            .slice(Math.max(0, frame - 65), frame + 1)
            .filter((s) => !s.revive[side])
            .map((s) => s.players[side])
        : undefined
    draw.current!(world, one, {
      hideFirst: !!state.revive[0],
      path: path(0),
      second: state.revive[1] ? undefined : { state: two, path: path(1) },
    })
    ctx.save()
    const close =
      Math.abs(one.x - two.x) < UNIT * 1.65 &&
      Math.abs(one.y - two.y) < UNIT * 1.7 &&
      !state.revive.some(Boolean)
    for (const event of events) {
      const age = frame - event.frame
      if (age < 0 || age > 24 || event.kind !== 'switch') continue
      const progress = age / 24
      ctx.globalAlpha = 1 - progress
      ctx.lineWidth = 2
      ctx.strokeStyle = colors[event.channel!]
      for (const i of sides) {
        if (event.side !== 'both' && event.side !== i) continue
        const p = history[event.frame].players[i]
        ctx.beginPath()
        ctx.arc(px(p.x + PLAYER_WIDTH / 2), px(p.y) + 12, 14 + progress * 34, 0, Math.PI * 2)
        ctx.stroke()
      }
      ctx.globalAlpha = 1
    }
    for (const side of sides) {
      const s = state.players[side]
      const countdown = state.revive[side] - frame
      const color = accents[side]
      const xx = px(s.x + PLAYER_WIDTH / 2),
        yy = px(s.y)
      const offset = close ? (side ? 1 : -1) * (one.x <= two.x ? 1 : -1) * 16 : 0
      const label =
        countdown > 0
          ? 'P' + (side + 1) + '  ' + (countdown / FPS).toFixed(1) + 's'
          : 'P' + (side + 1)
      const radius = countdown > 0 ? 36 : 15
      const x = Math.min(canvas.current!.width - radius, Math.max(radius, xx + offset))
      const y = Math.max(20, Math.min(canvas.current!.height - 12, yy - 16))
      if (countdown > 0) {
        const age = frame + RESPAWN - state.revive[side]
        for (let j = 0; j < 10 && age < 30; j++) {
          const ang = (j * Math.PI) / 5
          const d = age * 1.1 + 6
          ctx.fillStyle = j % 2 ? '#fff' : color
          ctx.fillRect(
            Math.round(xx + Math.cos(ang) * d),
            Math.round(yy + 8 + Math.sin(ang) * d + age * age * 0.025),
            4,
            4,
          )
        }
      }
      ctx.fillStyle = '#111627'
      ctx.fillRect(x - radius, y - 17, radius * 2, 18)
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.moveTo(x - 4, y + 2)
      ctx.lineTo(x + 4, y + 2)
      ctx.lineTo(x, y + 6)
      ctx.fill()
      ctx.font = 'bold 14px monospace'
      ctx.textAlign = 'center'
      ctx.fillText(label, x, y - 3)
    }
    ctx.restore()
  }, [world, history, frame, trail, events])
  return (
    <canvas
      ref={canvas}
      width={world.width * TILE}
      height={world.height * TILE}
      aria-label={arena.name + ' 双人对战回放'}
    />
  )
}
