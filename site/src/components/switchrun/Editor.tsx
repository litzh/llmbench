import { useEffect, useEffectEvent, useMemo, useRef, useState, type PointerEvent } from 'react'
import {
  Bot,
  Brush,
  Check,
  ClipboardPaste,
  Copy,
  Download,
  FolderOpen,
  Grid2x2,
  Pause,
  Play,
  Redo2,
  Save,
  ZoomIn,
  Square,
  SquareDashed,
  Undo2,
  Upload,
  X,
} from 'lucide-react'
import {
  BUDGET,
  COST,
  FPS,
  HEIGHT,
  LEGACY_MAP_VERSION,
  PERIODS,
  VERSION,
  WIDTH,
  compile,
  draftWorld,
  initial,
  toLevel,
  validate,
  validSize,
  type Level,
  type Motion,
  type World,
} from '../../../../packages/engine/switchrun/game'
import Board from './Board'
import { colors } from './paint'
import './editor.css'

const tools = [
  ['#', '岩石'],
  ['=', '单向台'],
  ['^', '尖刺'],
  ['*', '弹簧'],
  ['<', '移动台'],
  ['>', '巡逻怪'],
  ['S', '起点'],
  ['G', '终点'],
  ['.', '擦除'],
  ['1', '红开关'],
  ['R', '红 −'],
  ['r', '红 +'],
  ['2', '蓝开关'],
  ['B', '蓝 −'],
  ['b', '蓝 +'],
  ['3', '黄开关'],
  ['Y', '黄 −'],
  ['y', '黄 +'],
]
const draftKey = 'llmbench.switchrun.draft.' + VERSION
type Point = { x: number; y: number }
type Area = Point & { width: number; height: number }
type Mode = 'pen' | 'fill' | 'select' | 'paste'
type Settings = Pick<Motion, 'axis' | 'period'>
type Patch = Point & { tile: string; config?: Settings }
type Drag = { tool: Mode; start: Point; last: Point; tile: string; preview: Level; pointer: number }

function sameLevel(a: Level, b: Level) {
  // Ignore ordering of movement parameters and explicit defaults on freshly painted tiles.
  return (
    a === b ||
    (a.name === b.name &&
      a.rows.length === b.rows.length &&
      a.rows.every((row, i) => row === b.rows[i]) &&
      JSON.stringify(draftWorld(a).motion) === JSON.stringify(draftWorld(b).motion))
  )
}

function bounds(a: Point, b: Point): Area {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x) + 1,
    height: Math.abs(a.y - b.y) + 1,
  }
}

function region(area: Area, tile: string, source?: Level): Patch[] {
  const patches: Patch[] = []
  for (let y = 0; y < area.height; y++)
    for (let x = 0; x < area.width; x++) {
      const ax = x + area.x,
        ay = y + area.y
      if (source) {
        const t = source.rows[ay][ax]
        if (t !== 'S' && t !== 'G')
          patches.push({
            x,
            y,
            tile: t,
            config: source.motion?.find((m) => m.x === ax && m.y === ay),
          })
      } else patches.push({ x: ax, y: ay, tile })
    }
  return patches
}

// Interpolate the cells skipped when the pointer moves quickly.
function line(a: Point, b: Point, tile: string): Patch[] {
  const steps = Math.max(1, Math.abs(b.x - a.x), Math.abs(b.y - a.y))
  return Array.from({ length: steps }, (_, i) => ({
    x: Math.round(a.x + ((b.x - a.x) * (i + 1)) / steps),
    y: Math.round(a.y + ((b.y - a.y) * (i + 1)) / steps),
    tile,
  }))
}

function paint(level: Level, patches: Patch[], settings: Settings): Level {
  const grid = level.rows.map((row) => row.split(''))
  const stride = grid[0].length
  const motion = new Map(level.motion?.map((m) => [m.y * stride + m.x, m]))
  for (const { x, y, tile, config } of patches) {
    if ('SG'.includes(grid[y][x])) continue
    if (tile === 'S' || tile === 'G') {
      for (const row of grid) {
        const index = row.indexOf(tile)
        if (index !== -1) row[index] = '.'
      }
    }
    grid[y][x] = tile
    const id = y * stride + x
    motion.delete(id)
    if (tile === '<' || tile === '>') {
      const { axis, period } = config ?? settings
      motion.set(id, { x, y, axis, period })
    }
  }
  return { ...level, rows: grid.map((row) => row.join('')), motion: [...motion.values()] }
}

export function blankMap(width = WIDTH, height = HEIGHT): Level {
  const rows = Array<string>(height).fill('.'.repeat(width))
  rows[height - 3] = '.S' + '.'.repeat(width - 4) + 'G.'
  rows.fill('#'.repeat(width), height - 2)
  return { name: '自制关卡', version: VERSION, rows }
}

// Keep the bottom left fixed so adding headroom preserves ground and moving tracks.
function resize(level: Level, width: number, height: number): Level {
  const dy = height - level.rows.length
  const rows = Array.from({ length: height }, (_, y) =>
    (level.rows[y - dy] ?? '').slice(0, width).padEnd(width, '.'),
  )
  const motion = level.motion
    ?.filter((m) => m.x < width && m.y + dy >= 0)
    .map((m) => ({ ...m, y: m.y + dy }))
  return { name: level.name, version: VERSION, rows, motion }
}

export default function Editor({
  source,
  theme,
  save,
  cancel,
}: {
  source: World
  theme: number
  save: (world: World, solve?: boolean) => void
  cancel: () => void
}) {
  const [history, setHistory] = useState(() => [toLevel(source)])
  const [index, setIndex] = useState(0)
  const [saved, setSaved] = useState(history[0])
  const dirty = useMemo(() => !sameLevel(history[index], saved), [history, index, saved])
  const renaming = useRef(false)
  const [preview, setPreview] = useState<Level>()
  const level = preview ?? history[index]
  const world = useMemo(() => draftWorld(level), [level])
  const { width, height } = world
  const report = useMemo(() => validate(level), [level])
  const [w, setW] = useState(String(width))
  const [h, setH] = useState(String(height))
  const [mode, setMode] = useState<Mode>('pen')
  const [brush, setBrush] = useState('#')
  const [settings, setSettings] = useState<Settings>({ axis: 'x', period: 240 })
  const [selection, setSelection] = useState<Area>()
  const [clipboard, setClipboard] = useState<{ area: Area; patches: Patch[] }>()
  const [cursor, setCursor] = useState<Point>()
  const [grid, setGrid] = useState(true)
  const [zoom, setZoom] = useState(false)
  const [mask, setMask] = useState(0)
  const [frame, setFrame] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const canvasBox = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const invalidSize = !validSize(+w, +h)
  const moving = brush === '<' || brush === '>'
  const marks = useMemo(
    () =>
      report.errors.flatMap(({ x, y }) => (x !== undefined && y !== undefined ? [{ x, y }] : [])),
    [report],
  )
  useEffect(() => {
    if (!dirty) return
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    let raf = requestAnimationFrame(tick)
    function tick(now: number) {
      const advance = Math.floor(((now - last) * FPS) / 1000)
      if (advance > 0) {
        setFrame((f) => (f + Math.min(advance, 9)) % 720)
        last += (advance * 1000) / FPS
      }
      raf = requestAnimationFrame(tick)
    }
    return () => cancelAnimationFrame(raf)
  }, [playing])

  function notice(text = '', bad = false) {
    setError(bad ? text : '')
    setMessage(bad ? '' : text)
  }
  function cancelDrag() {
    setSelection(undefined)
    setPreview(undefined)
    drag.current = null
  }
  function clearSelection() {
    cancelDrag()
    setMode('pen')
  }
  function commit(next: Level, rename = false) {
    setPreview(undefined)
    if (sameLevel(history[index], next)) return
    const end = rename && renaming.current ? index : index + 1
    const steps = history.slice(Math.max(0, end - 50), end)
    // Coalesce consecutive input events until blur. Returning to the old name undoes the edit.
    if (sameLevel(steps.at(-1)!, next)) renaming.current = false
    else {
      renaming.current = rename
      steps.push(next)
    }
    setHistory(steps)
    setIndex(steps.length - 1)
  }
  function replace(next: Level) {
    clearSelection()
    setPlaying(false)
    setMask(0)
    setFrame(0)
    setCursor(undefined)
    setW(String(next.rows[0].length))
    setH(String(next.rows.length))
    commit(next)
  }
  function jump(to: number) {
    if (!history[to]) return
    clearSelection()
    setPlaying(false)
    setW(String(history[to].rows[0].length))
    setH(String(history[to].rows.length))
    setCursor(undefined)
    setIndex(to)
    notice()
  }
  function copy() {
    if (!selection) return
    setClipboard({ area: selection, patches: region(selection, '.', level) })
    setMode('paste')
    notice('已复制选区，点击粘贴位置的左上角。起点与终点保留在原位。')
  }
  function selectTool(tile: string) {
    setBrush(tile)
    if (mode !== 'fill' || tile === 'S' || tile === 'G') clearSelection()
    notice()
  }
  function draw(e: PointerEvent<HTMLCanvasElement>) {
    if (e.type === 'pointercancel' || e.type === 'lostpointercapture') {
      if (drag.current?.pointer === e.pointerId) cancelDrag()
      return
    }
    if (!e.isPrimary) return
    const rect = e.currentTarget.getBoundingClientRect()
    const x = Math.max(
      0,
      Math.min(width - 1, Math.floor(((e.clientX - rect.left) / rect.width) * width)),
    )
    const y = Math.max(
      0,
      Math.min(height - 1, Math.floor(((e.clientY - rect.top) / rect.height) * height)),
    )
    const p = { x, y }
    if (!cursor || cursor.x !== x || cursor.y !== y) setCursor(p)
    if (e.type === 'pointerdown') {
      if (e.button !== 0 && e.button !== 2) return
      setPlaying(false)
      notice()
      if (e.altKey) {
        selectTool(level.rows[y][x])
        const m = world.movers.find((m) => m.x === x && m.y === y)
        if (m) setSettings({ axis: m.axis, period: m.period })
        return
      }
      if (mode === 'paste' && clipboard && e.button === 0) {
        const area = { ...clipboard.area, x, y }
        if (x + area.width > width || y + area.height > height) {
          notice('选区超出画布，请换一个位置。', true)
          return
        }
        commit(
          paint(
            level,
            clipboard.patches.map((t) => ({ ...t, x: x + t.x, y: y + t.y })),
            { axis: 'x', period: 240 },
          ),
        )
        setSelection(area)
        setMode('select')
        return
      }
      e.currentTarget.setPointerCapture(e.pointerId)
      setSelection(undefined)
      drag.current = {
        tool: e.button === 2 ? 'pen' : mode,
        start: p,
        last: p,
        tile: e.button === 2 ? '.' : brush,
        preview: level,
        pointer: e.pointerId,
      }
    }
    const d = drag.current
    if (!d || d.pointer !== e.pointerId) return
    if (e.type === 'pointermove' && x === d.last.x && y === d.last.y) return
    const area = bounds(d.start, p)
    if (d.tool === 'pen') {
      const marker = d.tile === 'S' || d.tile === 'G'
      const patches = marker ? [{ ...p, tile: d.tile }] : line(d.last, p, d.tile)
      d.preview = paint(marker ? history[index] : d.preview, patches, settings)
      setPreview(d.preview)
    } else setSelection(area)
    d.last = p
    if (e.type === 'pointerup') {
      drag.current = null
      if (d.tool === 'pen') commit(d.preview)
      if (d.tool === 'fill') {
        commit(paint(level, region(area, d.tile), settings))
        setSelection(undefined)
      }
    }
  }

  const key = useEffectEvent((e: KeyboardEvent) => {
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLSelectElement ||
      document.querySelector('dialog[open]')
    )
      return
    if (e.key === 'Escape') {
      clearSelection()
      notice()
      return
    }
    if (!(e.metaKey || e.ctrlKey) || drag.current) return
    const code = e.key.toLowerCase()
    if (code === 'z') jump(index + (e.shiftKey ? 1 : -1))
    else if (code === 'y') jump(index + 1)
    else if (code === 'c' && selection) copy()
    else if (code === 'v' && clipboard) setMode('paste')
    else return
    e.preventDefault()
  })
  useEffect(() => {
    function blur() {
      if (drag.current) cancelDrag()
      setPlaying(false)
    }
    window.addEventListener('keydown', key)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('blur', blur)
    }
  }, [])

  async function upload(file: File) {
    try {
      if (file.size > 128 * 1024) throw new Error('文件超过 128 KiB')
      const parsed = compile(JSON.parse(await file.text()))
      replace(toLevel(parsed))
      notice('地图已导入。编辑副本不保留参考成绩。')
    } catch (e) {
      notice(e instanceof SyntaxError ? '无法读取 JSON 文件' : (e as Error).message, true)
    }
  }
  function download() {
    const data = toLevel(compile(level))
    const a = document.createElement('a')
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
    )
    a.download = data.name.replace(/[\\/:*?"<>|]/g, '-') + '.json'
    a.click()
    setSaved(level)
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    notice('已导出地图草稿。点击「应用并试玩」，通关后可导出包含解法的地图包。')
  }
  function local(save: boolean) {
    try {
      if (save) {
        const prior = localStorage.getItem(draftKey)
        const raw = JSON.stringify(level)
        if (prior && prior !== raw && !window.confirm('保存后将覆盖本机已有草稿，继续保存吗？'))
          return
        localStorage.setItem(draftKey, raw)
        setSaved(level)
        notice('草稿已保存在当前浏览器。')
      } else {
        const raw =
          localStorage.getItem(draftKey) ??
          localStorage.getItem('llmbench.switchrun.draft.' + LEGACY_MAP_VERSION)
        if (!raw) {
          notice('本机还没有草稿。')
          return
        }
        const data: Level = JSON.parse(raw)
        // An unfinished local draft can still have a missing start or exceed the budget.
        if (
          (data.version !== VERSION && data.version !== LEGACY_MAP_VERSION) ||
          !Array.isArray(data.rows) ||
          !validSize(data.rows[0]?.length, data.rows.length) ||
          !data.rows.every((row) => typeof row === 'string' && row.length === data.rows[0].length)
        )
          throw new Error()
        const next = toLevel(draftWorld(data))
        if (
          dirty &&
          !sameLevel(level, next) &&
          !window.confirm('当前修改尚未保存，确定打开本地草稿吗？')
        )
          return
        replace(next)
        setSaved(next)
        notice('已打开本地草稿。')
      }
    } catch {
      notice('无法访问本地草稿，请检查浏览器存储权限和草稿格式。', true)
    }
  }
  function locate(p: Point) {
    setCursor(p)
    setSelection({ ...p, width: 1, height: 1 })
    const box = canvasBox.current
    if (!box) return
    box.scrollIntoView({ block: 'nearest' })
    box.scrollTo({
      left: ((p.x + 0.5) / width) * box.scrollWidth - box.clientWidth / 2,
      top: ((p.y + 0.5) / height) * box.scrollHeight - box.clientHeight / 2,
    })
  }
  const selectionBox =
    mode === 'paste' && clipboard && cursor ? { ...clipboard.area, ...cursor } : selection
  const state = useMemo(() => ({ ...initial(world), mask, frame }), [world, mask, frame])
  const valid = report.errors.length === 0
  return (
    <main className="wrap editor">
      <div className="titlebar">
        <input
          className="name"
          aria-label="地图名称"
          value={level.name}
          maxLength={24}
          placeholder="地图名称"
          onChange={(e) => {
            commit({ ...level, name: e.target.value }, true)
            notice()
          }}
          onBlur={() => {
            renaming.current = false
          }}
        />
        <div className="actions">
          <label className="ed-file">
            <Upload />
            导入
            <input
              type="file"
              accept=".json,application/json"
              aria-label="导入地图 JSON"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void upload(file)
                e.target.value = ''
              }}
            />
          </label>
          <button onClick={download} disabled={!valid} aria-label="导出地图 JSON">
            <Download />
            导出
          </button>
          <button
            onClick={() => {
              if (!dirty || window.confirm('有尚未保存的修改，确定放弃并退出编辑器吗？')) cancel()
            }}
          >
            <X />
            取消
          </button>
          <button className="outlined" disabled={!valid} onClick={() => save(compile(level), true)}>
            <Bot />
            求解器试玩
          </button>
          <button className="primary" disabled={!valid} onClick={() => save(compile(level))}>
            <Check />
            应用并试玩
          </button>
        </div>
      </div>
      <div className="ed-work">
        <div className="ed-main">
          <section className="stage">
            <div className="ed-bar">
              <div className="ed-tools">
                <button aria-pressed={mode === 'pen'} onClick={clearSelection}>
                  <Brush />
                  画笔
                </button>
                <button
                  disabled={brush === 'S' || brush === 'G'}
                  aria-pressed={mode === 'fill'}
                  onClick={() => {
                    setMode('fill')
                    setSelection(undefined)
                  }}
                >
                  <Square />
                  矩形
                </button>
                <button aria-pressed={mode === 'select'} onClick={() => setMode('select')}>
                  <SquareDashed />
                  选区
                </button>
                <button aria-label="复制选区" title="复制选区" disabled={!selection} onClick={copy}>
                  <Copy />
                </button>
                <button
                  aria-label="粘贴选区"
                  title="粘贴选区"
                  aria-pressed={mode === 'paste'}
                  disabled={!clipboard}
                  onClick={() => setMode('paste')}
                >
                  <ClipboardPaste />
                </button>
              </div>
              <div className="ed-tools">
                <button
                  aria-label="撤销"
                  title="撤销"
                  disabled={!index}
                  onClick={() => jump(index - 1)}
                >
                  <Undo2 />
                </button>
                <button
                  aria-label="重做"
                  title="重做"
                  disabled={index === history.length - 1}
                  onClick={() => jump(index + 1)}
                >
                  <Redo2 />
                </button>
                <button
                  aria-label="放大画布"
                  title="放大画布"
                  aria-pressed={zoom}
                  onClick={() => setZoom(!zoom)}
                >
                  <ZoomIn />
                </button>
                <button aria-pressed={grid} onClick={() => setGrid(!grid)}>
                  <Grid2x2 />
                  网格
                </button>
              </div>
            </div>
            <div className="ed-scroll" ref={canvasBox} onPointerLeave={() => setCursor(undefined)}>
              <div
                style={{
                  width: zoom ? Math.max(width * 32, 960) : '100%',
                  maxWidth: zoom ? 'none' : 'calc(var(--ed-height) * ' + width / height + ')',
                }}
              >
                <Board
                  world={world}
                  state={state}
                  theme={theme}
                  draw={draw}
                  end={draw}
                  grid={grid}
                  marks={marks}
                  selection={selectionBox}
                />
              </div>
            </div>
            <div className="ed-status">
              <span>
                {width} × {height}
              </span>
              <span>{cursor ? 'X ' + cursor.x + '　Y ' + cursor.y : 'X —　Y —'}</span>
              <span>
                {selectionBox
                  ? selectionBox.width + ' × ' + selectionBox.height + ' 格'
                  : mode === 'fill'
                    ? '拖动填充矩形'
                    : mode === 'select'
                      ? '拖动框选区域'
                      : mode === 'paste'
                        ? '点击左上角粘贴'
                        : '拖动绘制 · 右键擦除 · Alt 取样'}
              </span>
            </div>
            <div className="ed-palette">
              {tools.map(([tile, label], i) => (
                <button
                  key={tile}
                  aria-label={label}
                  title={label + ' · ' + (COST[tile] ?? 0) + ' 点'}
                  aria-pressed={brush === tile && (mode === 'pen' || mode === 'fill')}
                  onClick={() => selectTool(tile)}
                >
                  <b style={{ color: i < 9 ? '#8be4d1' : colors[Math.floor((i - 9) / 3)] }}>
                    {tile}
                  </b>
                  <span>{label}</span>
                  <small>{COST[tile] || '免费'}</small>
                </button>
              ))}
            </div>
            {moving && (
              <div className="ed-motion">
                <label>
                  移动方向
                  <select
                    aria-label="移动方向"
                    value={settings.axis}
                    onChange={(e) =>
                      setSettings({ ...settings, axis: e.target.value as Motion['axis'] })
                    }
                  >
                    <option value="x">向右往返</option>
                    <option value="y">向下往返</option>
                  </select>
                </label>
                <label>
                  周期
                  <select
                    aria-label="移动周期"
                    value={settings.period}
                    onChange={(e) => setSettings({ ...settings, period: +e.target.value })}
                  >
                    {PERIODS.map((t) => (
                      <option key={t} value={t}>
                        {t} 帧
                      </option>
                    ))}
                  </select>
                </label>
                <small>
                  点已有物件更新。
                  {brush === '>'
                    ? '沿路径留空 3 格。'
                    : settings.axis === 'x'
                      ? '右侧需留空 4 格。'
                      : '平台宽 2 格，下方需留空 3 行。'}
                </small>
              </div>
            )}
          </section>
          <div className="ed-preview">
            <span>机关预览</span>
            {['红', '蓝', '黄'].map((color, i) => (
              <button
                key={color}
                aria-label={color + '色机关预览'}
                aria-pressed={!!(mask & (1 << i))}
                onClick={() => setMask(mask ^ (1 << i))}
              >
                <i style={{ background: colors[i] }} />
                {color} {mask & (1 << i) ? '+' : '−'}
              </button>
            ))}
            <label>
              动态预览
              <input
                type="range"
                aria-label="动态预览帧"
                min="0"
                max="720"
                value={frame}
                onChange={(e) => {
                  setPlaying(false)
                  setFrame(+e.target.value)
                }}
              />
              <span>{frame} 帧</span>
            </label>
            <button
              aria-label={playing ? '暂停动态预览' : '播放动态预览'}
              onClick={() => setPlaying(!playing)}
            >
              {playing ? <Pause /> : <Play />}
            </button>
            <button
              onClick={() => {
                setPlaying(false)
                setMask(0)
                setFrame(0)
              }}
            >
              复位
            </button>
          </div>
        </div>
        <aside className="ed-side">
          <section>
            <h2>画布尺寸</h2>
            <div className="ed-size">
              <input
                aria-label="地图宽度"
                type="number"
                min="16"
                max="64"
                value={w}
                onChange={(e) => setW(e.target.value)}
              />
              ×
              <input
                aria-label="地图高度"
                type="number"
                min="10"
                max="32"
                value={h}
                onChange={(e) => setH(e.target.value)}
              />
              <button
                className="outlined"
                aria-label="应用尺寸"
                disabled={invalidSize || (+w === width && +h === height)}
                onClick={() => {
                  replace(resize(level, +w, +h))
                  notice(
                    +w < width || +h < height ? '已裁剪画布，点击「撤销」可恢复原尺寸和地块。' : '',
                  )
                }}
              >
                调整
              </button>
            </div>
            <small className={invalidSize ? 'ed-bad' : ''}>
              宽 16–64，高 10–32，最多 1024 格。缩小时裁剪上方和右侧。
            </small>
            <div className="ed-row">
              <button
                disabled={invalidSize}
                onClick={() => {
                  replace(blankMap(+w, +h))
                  notice('已新建空白地图，点击「撤销」可恢复上一步。')
                }}
              >
                空白地图
              </button>
              <button
                onClick={() => {
                  replace(toLevel(source))
                  notice('已还原原图，点击「撤销」可恢复上一步。')
                }}
              >
                还原原图
              </button>
            </div>
          </section>
          <section>
            <div className="between">
              <h2>制图资源</h2>
              <b className={report.cost > BUDGET ? 'ed-bad' : ''} aria-label="已使用资源">
                {report.cost} / {BUDGET}
              </b>
            </div>
            <progress
              value={report.cost}
              max={BUDGET}
              className={report.cost > BUDGET ? 'ed-over' : ''}
              aria-label="制图资源"
            />
            <small>
              {report.cost > BUDGET
                ? '超出 ' + (report.cost - BUDGET) + ' 点'
                : '剩余 ' + (BUDGET - report.cost) + ' 点'}{' '}
              · 元素标价按单格或单件计算
            </small>
          </section>
          <section>
            <div className="between">
              <h2>静态检查</h2>
              <b className={valid ? '' : 'ed-bad'}>
                {valid ? '通过' : report.errors.length + ' 项错误'}
              </b>
            </div>
            <div className="ed-issues">
              {[...report.errors, ...report.warnings].map(({ x, y, message }, i) => {
                const problem = i < report.errors.length
                const text = (
                  <>
                    <strong className={problem ? 'ed-bad' : 'ed-warn'}>
                      {problem ? '错误' : '提醒'}
                    </strong>{' '}
                    {message}
                  </>
                )
                return x !== undefined && y !== undefined ? (
                  <button key={i} onClick={() => locate({ x, y })}>
                    <span>
                      {text} ({x}, {y})
                    </span>
                  </button>
                ) : (
                  <div key={i}>{text}</div>
                )
              })}
            </div>
            {valid && (
              <small>手动通关，或用「求解器试玩」验证难度。找到路线后可导出完整地图包。</small>
            )}
          </section>
          <section>
            <h2>本地草稿</h2>
            <div className="ed-row">
              <button onClick={() => local(true)}>
                <Save />
                保存草稿
              </button>
              <button onClick={() => local(false)}>
                <FolderOpen />
                打开草稿
              </button>
            </div>
            <small>仅保存在此浏览器，再次保存会覆盖。</small>
          </section>
        </aside>
      </div>
      {(message || error) && (
        <div role={error ? 'alert' : 'status'} className={'ed-message ' + (error ? 'ed-bad' : '')}>
          {error || message}
          <button aria-label="关闭提示" onClick={() => notice()}>
            <X />
          </button>
        </div>
      )}
    </main>
  )
}
