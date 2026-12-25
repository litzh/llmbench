import { useEffect, useRef, type PointerEventHandler } from 'react'
import { painter, TILE, type View } from '@llmbench/arena-ui/paint'
import type { World, State } from '@llmbench/engine/switchrun/game'

type BoardProps = View & {
  world: World
  state: State
  theme: number
  draw?: PointerEventHandler<HTMLCanvasElement>
  end?: PointerEventHandler<HTMLCanvasElement>
}

export default function Board({
  world,
  state,
  theme,
  draw,
  end,
  follow,
  grid,
  debug,
  marks,
  selection,
  path,
  second,
}: BoardProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const paint = useRef<ReturnType<typeof painter>>(undefined)
  const width = (follow ? Math.min(18, world.width) : world.width) * TILE
  const height = (follow ? Math.min(10, world.height) : world.height) * TILE
  useEffect(() => {
    paint.current = painter(canvas.current!, theme)
  }, [theme, width, height])
  useEffect(() => {
    paint.current!(world, state, { follow, grid, debug, marks, selection, path, second })
  }, [theme, world, state, follow, grid, debug, marks, selection, path, second])
  return (
    <canvas
      width={width}
      height={height}
      aria-label={world.name + ' 游戏地图'}
      ref={canvas}
      onContextMenu={draw ? (e) => e.preventDefault() : undefined}
      onPointerDown={draw}
      onPointerMove={draw}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
    />
  )
}
