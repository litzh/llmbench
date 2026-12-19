import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { strToU8, zipSync } from 'fflate'
import {
  ArrowLeft,
  Crosshair,
  Scan,
  GitCompareArrows,
  ArrowRight,
  Blocks,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Download,
  FileJson,
  Flag,
  Gamepad2,
  Keyboard,
  Maximize,
  Minimize,
  Pause,
  Play,
  Repeat2,
  RotateCcw,
  Route,
  SkipBack,
  StepBack,
  StepForward,
  Timer,
  Trophy,
  Upload,
  X,
} from 'lucide-react'
import {
  COLORS,
  toLevel,
  FPS,
  LEFT,
  RIGHT,
  JUMP,
  RUN,
  compile,
  compress,
  initial,
  step,
  verify,
  type Level,
  type Move,
  type State,
  type World,
} from '../../../../packages/engine/switchrun/game'
import { levels } from '../../../../packages/engine/switchrun/levels'
import { bind, judge, mapId, eventsOf } from '../../../../packages/engine/switchrun/judge'
import { certify } from '../../../../packages/engine/switchrun/publish'
import { decodeMapPackage, zipLimit } from '../../../../packages/engine/switchrun/map-package'
import SolverPanel, { useMatchup, useTrials, type RouteChoice } from './SolverPanel'
import { PlaybackInfo, saveBest, loadBest, playbackRates } from './PlaybackInfo'
import { solutions, sprint } from '../../../../packages/engine/switchrun/solutions'
import { colors } from './paint'
import Board from './Board'
import Editor, { blankMap } from './Editor'

type Course = {
  world: World
  moves?: Move[]
  reference?: number
  other?: Move[]
  author?: Move[]
  source?: string
}
function withProof(level: Level, solution: unknown): Course {
  const {
    map: { referenceFrames, ...map },
    proof,
  } = certify(level, solution)
  return {
    world: compile(map),
    moves: proof.moves,
    author: proof.moves,
    reference: referenceFrames,
    source: '作者解法',
  }
}
const examples: Course[] = levels.map((level, i) => ({
  world: compile(level),
  moves: solutions[i],
  author: solutions[i],
  other: i === 0 ? sprint : undefined,
}))
const time = (f: number) =>
  String(Math.floor(f / (FPS * 60))).padStart(2, '0') +
  ':' +
  ((f / FPS) % 60).toFixed(3).padStart(6, '0')
const channels = ['红', '蓝', '黄']
const keys = [LEFT, RIGHT, JUMP, RUN]
const keyLabels = ['向左', '向右', '跳跃', '加速']
const keyMap: Record<string, number> = {
  ArrowLeft: LEFT,
  ArrowRight: RIGHT,
  ArrowUp: JUMP,
  KeyA: JUMP,
  Space: JUMP,
  KeyB: RUN,
  ShiftLeft: RUN,
  ShiftRight: RUN,
}
const messages = {
  playing: '',
  won: '通关成功',
  pit: '掉出地图',
  enemy: '撞上巡逻怪',
  crushed: '被砖块夹住',
  spikes: '碰到尖刺',
  timeout: '时间用尽',
}
function saveFile(name: string, file: Blob) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(file)
  a.download = name.replace(/[\\/:*?"<>|]/g, '-')
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
function download(name: string, content: unknown) {
  saveFile(
    name + '.json',
    new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' }),
  )
}

function MapPackage({ world, moves }: { world: World; moves: Move[] }) {
  function pack() {
    // Only the verified main replay belongs in the package, even during a comparison.
    const zip = zipSync({
      'map.json': strToU8(JSON.stringify(toLevel(world), null, 2)),
      'solution.json': strToU8(JSON.stringify(bind(world, moves))),
    })
    saveFile('switchrun-map.zip', new Blob([new Uint8Array(zip)], { type: 'application/zip' }))
  }
  return (
    <button className="primary" onClick={pack}>
      <Download />
      导出地图包
    </button>
  )
}

function Dialog({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const el = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    el.current?.showModal()
  }, [])
  return (
    <dialog
      ref={el}
      onCancel={close}
      onClick={(e) => {
        if (e.target === el.current) close()
      }}
    >
      <article>
        <div className="between">
          <h2>{title}</h2>
          <button aria-label="关闭" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </article>
    </dialog>
  )
}

function Guide() {
  return (
    <>
      <h3>
        <Gamepad2 />
        操作与目标
      </h3>
      <p>
        在 60 秒内碰到终点旗杆底部。用 ← → 移动，按住 B 或 Shift 助跑，按 ↑、A
        或空格跳跃。长按跳得更高，空中也能转向。R 重开。
      </p>
      <h3>
        <Repeat2 />
        双态机关
      </h3>
      <p>
        碰到菱形开关，同色的实心砖和虚线砖互换。初始 − 砖可站立，切到 + 后只有 +
        砖可站立。离开后可再次触发。砖在身上出现会被夹住。
      </p>
      <p>
        从下方可以穿过薄平台，弹簧自动起跳。巡逻怪可以踩头反弹，从侧面碰到会失败。平台或巡逻怪把角色顶入实体砖或地图上边界时会被夹住。移动物沿虚线横向或纵向往返三格，周期为
        1 至 4 秒的整数。
      </p>
      <h3>
        <BookOpen />
        查看解法
      </h3>
      <p>
        回放时用空格播放或暂停，← →
        逐帧查看。时间轴上的彩色标记对应机关切换。按「轨迹」查看整条路线。
      </p>
      <p>
        打开「帧分析」查看位置、速度和关键事件。挑战模式下，前四关可点「查看示例解法」主动载入教学路线。「关卡文件」可载入另一份解法同屏对比。两名角色独立模拟，画面中的机关以白色角色为准。
      </p>
      <h3>
        <Blocks />
        制作保密地图
      </h3>
      <p>
        编辑器检查通过后可手动试玩，或点击「求解器试玩」。也可在「关卡文件」导入 JSON
        地图或含通关证明的
        ZIP。文件只在当前浏览器读取。自制关卡会保留在本次页面的关卡列表中，离开前请保存草稿或导出文件。
      </p>
      <h3>求解器试玩</h3>
      <p>
        单独或全部运行三个内置求解器。通关后点击「播放」查看路线，还可选择两条路线对比。仅自制关卡可在「关卡文件」中导出地图包，使用当前播放的主路线。原解仍可单独播放。
      </p>
    </>
  )
}

function Files({
  world,
  custom,
  moves,
  total,
  load,
  importMoves,
  close,
}: {
  world: World
  custom: boolean
  moves?: Move[]
  total?: number
  load: (s: Course) => void
  importMoves: (moves: Move[], compare: boolean) => void
  close: () => void
}) {
  const [error, setError] = useState('')
  const { name } = world
  const request = useRef(0)
  useEffect(
    () => () => {
      request.current++
    },
    [],
  )
  async function upload(file: File, mode: number) {
    const id = ++request.current
    try {
      if (!mode && /\.zip$/i.test(file.name)) {
        if (file.size > zipLimit) throw new Error('单图 ZIP 不得超过 512 KiB')
        const { map, solution } = decodeMapPackage(new Uint8Array(await file.arrayBuffer()))
        if (request.current !== id) return
        load(withProof(map, solution))
        close()
        return
      }
      if (file.size > 128 * 1024) throw new Error('文件超过 128 KiB')
      const data = JSON.parse(await file.text())
      if (request.current !== id) return
      if (mode) {
        const result = judge(world, data)
        if (!result.valid) throw new Error('第 ' + result.failureFrame + ' 帧 · ' + result.error)
        const accepted = compress(result.history.slice(1).map((s) => s.input))
        importMoves(accepted, mode === 2)
      } else {
        const next = compile(data as Level)
        load({ world: next, reference: next.referenceFrames })
      }
      close()
    } catch (e) {
      if (request.current !== id) return
      setError(e instanceof SyntaxError ? '无法读取 JSON 文件' : (e as Error).message)
    }
  }
  return (
    <>
      <h3>下载当前关卡</h3>
      <p>地图仅附当前主解法的实测帧数。操作序列单独保存。同屏对比时导出白色路线。</p>
      <div className="files">
        <button
          onClick={() =>
            download(name, {
              ...toLevel(world),
              referenceFrames: moves ? total : undefined,
            })
          }
        >
          <Download />
          下载地图
        </button>
        <button
          disabled={!moves}
          onClick={() => moves && download(name + '-解法', bind(world, moves))}
        >
          <Download />
          下载解法
        </button>
      </div>
      {custom && moves && (
        <>
          <h3>交给组织者验收</h3>
          <p>
            ZIP 内含地图和当前主解法。手动打包时请将两个文件命名为 map.json 和
            solution.json。保密地图包只交给组织者。
          </p>
          <MapPackage world={world} moves={moves} />
        </>
      )}
      <h3>导入本地文件</h3>
      <p>
        选择 JSON 地图，或导入含 map.json 和 solution.json 的单图
        ZIP。导入的地图仅保留在本次页面，切换关卡可再次打开。
      </p>
      <div className="files">
        {['导入地图', '验证并回放解法', ...(moves ? ['导入对比解法'] : [])].map((label, i) => (
          <label key={label}>
            <Upload />
            {label}
            <input
              aria-label={label}
              type="file"
              accept={i ? '.json,application/json' : '.json,.zip,application/json,application/zip'}
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void upload(file, i)
                e.target.value = ''
              }}
            />
          </label>
        ))}
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </>
  )
}

function Brand() {
  return (
    <div className="brand">
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <path fill="#75efd1" d="M4 2h5v6h12V2h5v6h3v3h3v15h-4v3H4v-3H1V11h3z" />
        <path fill="#111723" d="M8 13h19v2h2v8h-2v2H8v-2H6v-8h2z" />
        <path fill="#8ffff1" d="M12 16h3v6h-3zm10 0h3v6h-3z" />
      </svg>
      <strong>SwitchRun</strong>
      <span>返回 LLMBench 评测</span>
    </div>
  )
}

export default function SwitchRun({
  challenges = [],
  back,
}: {
  challenges?: { id: string; map: Level; solution?: unknown }[]
  back?: string
}) {
  const [options, setOptions] = useState<Course[]>(() => [
    ...examples,
    ...challenges.map(({ map, solution }) =>
      solution === undefined
        ? { world: compile(map), reference: map.referenceFrames }
        : withProof(map, solution),
    ),
  ])
  const presetCount = examples.length + challenges.length
  const [index, setIndex] = useState(0)
  const [editing, setEditing] = useState(false)
  const [dialog, setDialog] = useState<'help' | 'files' | null>(null)
  const course = options[index]
  const idAt = (i: number) =>
    i < examples.length ? 'practice-' + (i + 1) : challenges[i - examples.length]?.id
  const activeId = idAt(index)
  const [version, setVersion] = useState(0)
  const [auto, setAuto] = useState(false)
  const [solve, setSolve] = useState(false)
  const [duel, setDuel] = useState(false)
  const benchmark = useRef(false)
  function updateUrl(i: number) {
    const url = new URL(window.location.href)
    for (const name of ['example', 'level', 'play', 'solve', 'compare', 'files', 'editor', 'blank'])
      url.searchParams.delete(name)
    const id = idAt(i)
    if (id && benchmark.current) url.searchParams.set('example', id)
    else if (id && i > 0) url.searchParams.set('level', String(i + 1))
    window.history.replaceState(window.history.state, '', url)
  }
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const id = params.get('example')
    const practice = examples.findIndex((_, i) => 'practice-' + (i + 1) === id)
    const i = practice >= 0 ? practice : Number(params.get('level')) - 1
    const challenge = challenges.findIndex((c) => c.id === id)
    // Keep standalone tutorial replays out of the benchmark's play and authoring links.
    const editor = params.get('editor') === '1'
    benchmark.current = challenge >= 0 || practice >= 0 || editor
    if (benchmark.current) {
      setOptions((old) =>
        old.map((item, i) => (i < examples.length ? { world: item.world } : item)),
      )
    }
    if (challenge >= 0) setIndex(examples.length + challenge)
    else if (options[i]) setIndex(i)
    if (editor) {
      if (params.get('blank') === '1') {
        setOptions((old) => [...old.slice(0, presetCount), { world: compile(blankMap()) }])
        setIndex(presetCount)
      }
      setEditing(true)
    } else {
      setAuto(params.get('play') === '1')
      if (params.get('files') === '1') setDialog('files')
      setSolve(params.get('solve') === '1')
      setDuel(params.get('compare') === '1')
    }
    if (
      benchmark.current ||
      options[i] ||
      params.has('play') ||
      params.has('compare') ||
      params.has('solve')
    )
      setVersion(1)
  }, [])
  function remember(data: Course) {
    setOptions((old) => old.map((item, i) => (index === i ? data : item)))
  }
  function load(data: Course, run = false) {
    // Keep earlier drafts and verified routes available until the page is closed.
    setOptions((old) => [...old, data])
    select(options.length, run)
    setEditing(false)
  }
  function select(i: number, run = false) {
    updateUrl(i)
    setIndex(i)
    setDuel(false)
    setAuto(false)
    setSolve(run)
    setVersion((v) => v + 1)
  }
  return (
    <>
      <header>
        <div className={editing ? 'wrap between' : 'wrap between sr-game-header'}>
          {back ? (
            <a
              href={back + (activeId ? '?example=' + activeId + '#maps' : '#designer/manual')}
              aria-label="返回 SwitchRun 评测"
              className="bench-back"
            >
              <ArrowLeft aria-hidden="true" />
              <Brand />
            </a>
          ) : (
            <Brand />
          )}
          <nav>
            <button onClick={() => setDialog('help')} aria-label="玩法说明">
              <CircleHelp />
              <span>玩法说明</span>
            </button>
            {!editing && (
              <>
                <button onClick={() => setDialog('files')} aria-label="关卡文件">
                  <FileJson />
                  <span>关卡文件</span>
                </button>
                <button
                  aria-label="地图编辑器"
                  className="outlined"
                  onClick={() => setEditing(true)}
                >
                  <Blocks />
                  <span>地图编辑器</span>
                </button>
              </>
            )}
          </nav>
        </div>
      </header>
      {dialog === 'help' && (
        <Dialog title="玩法说明" close={() => setDialog(null)}>
          <Guide />
        </Dialog>
      )}
      {editing && (
        <Editor
          source={course.world}
          theme={index % 3}
          save={(world, run) => load({ world }, run)}
          cancel={() => {
            updateUrl(index)
            setEditing(false)
          }}
        />
      )}
      <div hidden={editing}>
        <Game
          key={version}
          {...{
            index,
            options,
            course,
            select,
            load,
            auto,
            remember,
            duel,
            presetCount,
            back,
            editing,
            solve,
          }}
          openFiles={() => setDialog('files')}
          blocked={editing || !!dialog}
          files={dialog === 'files'}
          close={() => setDialog(null)}
        />
      </div>
    </>
  )
}

interface GameProps {
  editing: boolean
  solve: boolean
  back?: string
  course: Course
  presetCount: number
  index: number
  options: Course[]
  select: (i: number) => void
  blocked: boolean
  files: boolean
  close: () => void
  load: (s: Course) => void
  auto: boolean
  duel: boolean
  openFiles: () => void
  remember: (s: Course) => void
}
function Game({
  editing,
  solve,
  back,
  course,
  presetCount,
  index,
  options,
  select,
  blocked,
  files,
  close,
  load,
  auto,
  duel,
  openFiles,
  remember,
}: GameProps) {
  const { world } = course
  const trials = useTrials(world, solve, editing)
  const [watch, setWatch] = useState<{
    main: RouteChoice
    other?: RouteChoice
  }>()
  const moves = watch?.main.moves ?? course.moves
  const other = watch ? watch.other?.moves : course.other
  const custom = index >= presetCount
  const label = (i: number) =>
    i < examples.length ? '0' + (i + 1) : i < presetCount ? '挑战' : '自制 ' + (i - presetCount + 1)
  const [manual, setManual] = useState(!course.moves)
  const own = course.moves && course.moves !== examples[index]?.moves
  const originals: RouteChoice[] = []
  const original = course.author && {
    id: 'author',
    label: index < examples.length ? '示例解法' : '作者解法',
    moves: course.author,
  }
  if (course.moves && course.moves !== course.author)
    originals.push({
      id: 'primary',
      label: course.source ?? (own ? '我的回放' : '示例解法'),
      moves: course.moves,
    })
  if (original) originals.push(original)
  if (course.other && course.other !== course.author && course.other !== course.moves) {
    originals.push({ id: 'other', label: '对比解法', moves: course.other })
  }
  // Preserve the previous gold route if it was selected as white before importing a new one.
  for (const route of [watch?.main, watch?.other]) {
    if (route?.id === 'previous') originals.push(route)
  }
  const matchup = useMatchup(trials.solved, originals)
  const replay = useMemo(() => (moves ? verify(world, moves) : [initial(world)]), [world, moves])
  const [compare, setCompare] = useState(duel && !!moves && !!course.other)
  const rival = useMemo(() => (other ? verify(world, other) : []), [world, other])
  const duration = replay.length - 1
  const total = compare ? Math.max(duration, rival.length - 1) : duration
  const reference = course.reference ?? course.moves?.reduce((n, [f]) => n + f, 0)
  const [follow, setFollow] = useState(false)
  const [debug, setDebug] = useState(false)
  const [best, setBest] = useState<Move[]>()
  const key = useMemo(() => mapId(world), [world])
  useEffect(() => {
    setBest(loadBest(world, key))
  }, [key, world])
  const frameAt = (i: number): State => {
    if (i < duration || !compare) return replay[i]
    return {
      ...replay[duration],
      frame: i,
      status: i < total ? 'playing' : 'won',
      input: i === duration ? replay[duration].input : 0,
    }
  }
  const [state, setState] = useState(() => initial(world))
  const [running, setRunning] = useState(auto && !manual)
  const [speed, setSpeed] = useState(1)
  const [route, setRoute] = useState(auto && !manual)
  const [full, setFull] = useState(false)
  const [expandable, setExpandable] = useState(false)
  useEffect(() => setExpandable(document.fullscreenEnabled), [])
  const stage = useRef<HTMLElement>(null)
  const cursor = useRef(state)
  const held = useRef(new Map<string, number>())
  const history = useRef<number[]>([])
  const active = COLORS.map((_, n) => n).filter((n) =>
    world.rows.some((row) => row.includes(String(n + 1))),
  )
  const events = useMemo(() => eventsOf(replay), [replay])
  const markers = useMemo(
    () =>
      events
        .filter((e) => e.kind === 'switch')
        .map(({ frame, color }) => ({
          frame,
          k: color!,
          name: channels[color!],
        })),
    [events],
  )
  function show(s: State) {
    cursor.current = s
    setState(s)
  }
  function reset(human = manual, dual = false) {
    setCompare(dual)
    setRunning(false)
    setManual(human)
    held.current.clear()
    history.current = []
    show(initial(world))
  }
  function play(main: RouteChoice, opponent?: RouteChoice) {
    reset(false, !!opponent)
    if (!opponent) matchup.pickWhite(main.id)
    setWatch({ main, other: opponent })
    setRunning(true)
    stage.current?.scrollIntoView({ block: 'nearest' })
  }
  function chooseMode(human: boolean, dual = false) {
    setWatch(undefined)
    reset(human, dual)
  }
  function revealExample() {
    const demo = solutions[index]
    // Only reveal a tutorial on request. Keep the player's own main and comparison routes.
    remember({
      ...course,
      author: demo,
      moves: course.moves ?? demo,
      other: course.other ?? (course.moves ? demo : examples[index].other),
    })
    if (course.moves) play({ id: 'author', label: '示例解法', moves: demo })
    else {
      chooseMode(false)
      setRunning(true)
      stage.current?.scrollIntoView({ block: 'nearest' })
    }
  }
  function setPrimary(next: Move[], source: string) {
    remember({ ...course, moves: next, source, reference, other: course.moves ?? course.other })
    matchup.pickPair('primary', original?.moves === course.moves ? 'author' : 'other')
    chooseMode(false)
  }
  function importMoves(next: Move[], dual: boolean) {
    if (!dual) return setPrimary(next, '导入解法')
    // A comparison can change the gold route without promoting the preview to the course.
    remember({ ...course, other: next })
    reset(false, true)
    const main =
      watch?.main.id === 'other'
        ? { ...watch.main, id: 'previous', label: '上次对比解法' }
        : watch?.main
    if (main) setWatch({ main, other: { id: 'other', label: '对比解法', moves: next } })
    matchup.pickPair(main?.id ?? (course.moves === course.author ? 'author' : 'primary'), 'other')
  }
  function seek(f: number) {
    setRunning(false)
    show(frameAt(Math.max(0, Math.min(total, Math.trunc(f)))))
  }
  function toggle() {
    if (cursor.current.status !== 'playing') reset(manual, compare)
    setRunning(!running)
  }
  function press(key: string, mask: number) {
    if (!manual || cursor.current.status !== 'playing') return
    held.current.set(key, mask)
    setRunning(true)
  }
  useEffect(() => {
    const fullscreen = () => setFull(!!document.fullscreenElement)
    const blur = () => {
      held.current.clear()
      setRunning(false)
    }
    function down(e: KeyboardEvent) {
      if (
        blocked ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        e.defaultPrevented ||
        (e.target instanceof Element &&
          e.target.closest('button, a, input, textarea, select, [contenteditable="true"]'))
      )
        return
      if (manual && keyMap[e.code]) {
        e.preventDefault()
        if (!e.repeat) press(e.code, keyMap[e.code])
      } else if (manual && e.code === 'KeyR' && !e.repeat) reset()
      else if (!manual && e.code === 'Space') {
        e.preventDefault()
        if (!e.repeat) toggle()
      } else if (!manual && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
        e.preventDefault()
        seek(cursor.current.frame + (e.code === 'ArrowLeft' ? -1 : 1))
      }
    }
    const up = (e: KeyboardEvent) => {
      held.current.delete(e.code)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    document.addEventListener('fullscreenchange', fullscreen)
    if (blocked) blur()
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
      document.removeEventListener('fullscreenchange', fullscreen)
    }
  }, [blocked, manual, running, replay, compare, total])
  useEffect(() => {
    if (!running || blocked) return
    let raf = 0,
      previous = performance.now(),
      debt = 0
    function tick(now: number) {
      debt += (Math.max(0, Math.min(150, now - previous)) * FPS * (manual ? 1 : speed)) / 1000
      previous = now
      let current = cursor.current
      while (debt >= 1 && current.status === 'playing') {
        debt--
        if (manual) {
          let input = 0
          for (const k of held.current.values()) input |= k
          if ((input & 3) === 3) input &= ~3
          history.current.push(input)
          current = step(world, current, input)
        } else current = frameAt(current.frame + 1)
      }
      show(current)
      if (current.status !== 'playing') {
        setRunning(false)
        held.current.clear()
        if (manual && current.status === 'won') {
          const recorded = compress(history.current)
          setBest(saveBest(world, key, recorded))
          remember({
            ...course,
            reference,
            moves: recorded,
            other: course.moves ?? course.other,
            source: '我的回放',
          })
        }
      } else raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [running, manual, speed, replay, blocked, world, compare, total])

  const finished = state.status !== 'playing'
  const victory = state.status === 'won'
  const progress = total ? (state.frame / total) * 100 : 0
  const controls = (
    <div className="inputs">
      {keys.map((key, i) => (
        <button
          key={key}
          aria-label={keyLabels[i]}
          disabled={!manual}
          className={state.input & key ? 'pressed' : ''}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            press('ptr' + e.pointerId, key)
          }}
          onLostPointerCapture={(e) => held.current.delete('ptr' + e.pointerId)}
          onContextMenu={(e) => e.preventDefault()}
        >
          {i === 0 ? (
            <ArrowLeft />
          ) : i === 1 ? (
            <ArrowRight />
          ) : (
            <>
              <b>{i === 2 ? 'A' : 'B'}</b>
              {keyLabels[i]}
            </>
          )}
        </button>
      ))}
    </div>
  )
  return (
    <main
      className="wrap sr-player"
      onClickCapture={(e) => {
        // Pointer users can resume playing immediately. Keep keyboard focus for Tab users.
        if (e.detail > 0 && e.target instanceof Element) e.target.closest('button')?.blur()
      }}
    >
      {files && (
        <Dialog title="关卡文件" close={close}>
          <Files
            world={world}
            custom={custom}
            moves={moves}
            total={duration}
            load={load}
            importMoves={importMoves}
            close={close}
          />
        </Dialog>
      )}
      <div className="titlebar">
        <div className="choose">
          <label className="pick">
            <span className="num">{label(index)}</span>
            <h1>{world.name}</h1>
            <ChevronDown />
            <select
              aria-label="选择关卡"
              value={index}
              onChange={(e) => {
                select(+e.target.value)
                e.target.blur()
              }}
            >
              {options.map((o, i) => (
                <option key={i} value={i}>
                  {label(i)}　{o.world.name}
                </option>
              ))}
            </select>
          </label>
          <div className="change">
            <button
              aria-label="上一关"
              onClick={() => select((index + options.length - 1) % options.length)}
            >
              <ChevronLeft />
            </button>
            <button aria-label="下一关" onClick={() => select((index + 1) % options.length)}>
              <ChevronRight />
            </button>
          </div>
        </div>
        <div className="modes">
          <button
            aria-pressed={!manual && !compare && (!watch || !course.moves)}
            disabled={!course.moves && !matchup.first}
            onClick={() => (course.moves ? chooseMode(false) : play(matchup.first))}
          >
            <Play />
            {course.source ?? (own ? '我的回放' : '解法回放')}
          </button>
          <button
            aria-pressed={compare}
            disabled={!course.moves && !matchup.second}
            onClick={() => {
              if ((trials.solved.length || matchup.choices.length > 2) && matchup.second)
                play(matchup.first, matchup.second)
              else if (course.other) chooseMode(false, true)
              else openFiles()
            }}
          >
            <GitCompareArrows />
            同屏对比
          </button>
          <button aria-pressed={manual} onClick={() => chooseMode(true)}>
            <Gamepad2 />
            手动挑战
          </button>
        </div>
      </div>
      <div className="player-layout">
        <section
          className="stage"
          ref={stage}
          style={
            {
              '--map-ratio': follow ? Math.min(18, world.width) / 10 : world.width / world.height,
            } as CSSProperties
          }
        >
          <div
            className={
              follow || world.rows.slice(0, 3).some((row) => /[^.]/.test(row))
                ? 'screen controls-above'
                : 'screen'
            }
          >
            <Board
              world={world}
              state={state}
              path={!manual && route ? replay : undefined}
              theme={index % 3}
              debug={debug}
              follow={follow}
              second={
                compare
                  ? {
                      state: rival[Math.min(state.frame, rival.length - 1)],
                      path: route ? rival : undefined,
                    }
                  : undefined
              }
            />
            <div className="timer">
              <Timer />
              {time(state.frame)}
            </div>
            <div className="view-tools">
              <button
                className="trail"
                aria-label="切换角色跟随"
                aria-pressed={follow}
                onClick={() => setFollow(!follow)}
              >
                <Crosshair />
                {follow ? '跟随' : '全图'}
              </button>
              {!manual && (
                <button className="trail" aria-pressed={route} onClick={() => setRoute(!route)}>
                  <Route />
                  轨迹
                </button>
              )}
            </div>
            {finished && (
              <div className="result">
                <strong>
                  {victory ? <Trophy /> : <X />}
                  {compare ? '对比结束' : messages[state.status]}
                </strong>
                <span>
                  {compare
                    ? '相差 ' + Math.abs(rival.length - 1 - duration) + ' 帧'
                    : state.frame + ' 帧 · ' + time(state.frame)}
                </span>
                {manual && victory ? (
                  <div className="win-actions">
                    <button onClick={() => reset(false)}>查看我的回放</button>
                    {custom && moves && !files && <MapPackage world={world} moves={moves} />}
                  </div>
                ) : (
                  <button
                    onClick={() => {
                      if (manual) reset()
                      else toggle()
                    }}
                  >
                    {manual ? '再试一次' : '重新播放'}
                  </button>
                )}
              </div>
            )}
          </div>
          {watch && (
            <div className="route-labels" aria-label="回放路线">
              <span>
                {compare && '白色 · '}
                {watch.main.label} <b>{duration} 帧</b>
              </span>
              {compare && watch.other && (
                <span>
                  金色 · {watch.other.label} <b>{rival.length - 1} 帧</b>
                </span>
              )}
            </div>
          )}
          <div className="transport">
            <button className="primary" onClick={toggle}>
              {running ? (
                <Pause fill="currentColor" />
              ) : finished ? (
                <RotateCcw />
              ) : (
                <Play fill="currentColor" />
              )}
              {running
                ? '暂停'
                : finished
                  ? manual
                    ? '重试'
                    : '重播'
                  : state.frame
                    ? '继续'
                    : manual
                      ? '开始挑战'
                      : '播放解法'}
            </button>
            {!manual ? (
              <>
                <div className="steps">
                  <button aria-label="回到开头" onClick={() => seek(0)}>
                    <SkipBack fill="currentColor" />
                  </button>
                  <button aria-label="上一帧" onClick={() => seek(state.frame - 1)}>
                    <StepBack />
                  </button>
                  <button aria-label="下一帧" onClick={() => seek(state.frame + 1)}>
                    <StepForward />
                  </button>
                </div>
                <div className="track">
                  <div className="line">
                    <div style={{ width: progress + '%' }} />
                  </div>
                  <input
                    type="range"
                    min="0"
                    max={total}
                    value={state.frame}
                    aria-label="回放进度"
                    onChange={(e) => seek(+e.target.value)}
                  />
                  {markers.map(({ frame, k, name }) => (
                    <button
                      key={frame + name}
                      aria-label={name + '色切换 · 第 ' + frame + ' 帧'}
                      title={name + '色切换 · 第 ' + frame + ' 帧'}
                      onClick={() => seek(frame)}
                      style={{
                        left: (frame / total) * 100 + '%',
                        color: colors[k],
                      }}
                    />
                  ))}
                </div>
                <span className="frames">
                  <b>{state.frame}</b> / {total} 帧
                </span>
                <label className="speed">
                  {speed}×<ChevronDown />
                  <select
                    aria-label="回放速度"
                    value={speed}
                    onChange={(e) => {
                      setSpeed(+e.target.value)
                      e.target.blur()
                    }}
                  >
                    {playbackRates.map((v) => (
                      <option key={v} value={v}>
                        {v}×
                      </option>
                    ))}
                  </select>
                </label>
              </>
            ) : (
              <>
                <button aria-label="重新开始" onClick={() => reset()}>
                  <RotateCcw />
                </button>
                <span className="hint">
                  {finished
                    ? '按 R 重开'
                    : running
                      ? '长按跳得更高，按 R 重开'
                      : '← → 移动 · ↑ / A / 空格跳跃 · B / Shift 加速'}
                </span>
                <span className="frames">
                  <b>{state.frame}</b> 帧
                </span>
              </>
            )}
            {expandable && (
              <button
                className="expand"
                aria-label={full ? '退出全屏' : '全屏'}
                onClick={() =>
                  full ? document.exitFullscreen() : stage.current?.requestFullscreen()
                }
              >
                {full ? <Minimize /> : <Maximize />}
              </button>
            )}
          </div>
          {manual && <div className="touch">{controls}</div>}
        </section>
        <SolverPanel
          custom={custom}
          trials={trials}
          matchup={matchup}
          active={watch?.main.moves}
          play={play}
          save={(choice) => download(world.name + '-' + choice.label, bind(world, choice.moves))}
          openFiles={openFiles}
        />
        <div className="player-details">
          {custom && moves && back && (
            <p className="map-handoff">
              {watch
                ? '打开「关卡文件」可导出当前主路线的地图包。'
                : '地图包包含当前主解法，请仅交给组织者。'}
              <a href={back + '#designer/zip'} target="_blank" rel="noopener">
                查看本地验收步骤 ↗
              </a>
            </p>
          )}
          <div className="summary">
            <div className="readout keyread">
              <span>
                <Keyboard />
                {manual ? '移动控制' : '实时按键'}
              </span>
              {controls}
            </div>
            {!!active.length && (
              <div className="readout switches">
                <span>
                  <Repeat2 />
                  机关状态
                </span>
                {active.map((k) => (
                  <div className="signal" key={k}>
                    <i style={{ background: colors[k] }} />
                    {channels[k]} <b>{state.mask & (1 << k) ? '+' : '−'}</b>
                  </div>
                ))}
              </div>
            )}
            <div className="readout ref">
              <span>
                <Flag />
                {world.referenceFrames ? '题面时间' : '参考时间'}
              </span>
              <b>{reference ? time(reference) : '暂无'}</b>
            </div>
          </div>
          <section className="inspect">
            <div className="inspect-head">
              <button aria-pressed={debug} onClick={() => setDebug(!debug)}>
                <Scan />
                帧分析
              </button>
              <span>
                {world.width} × {world.height} 格
              </span>
              {compare && (
                <span className="race">
                  <b>白色 {duration} 帧</b>
                  <b>金色 {rival.length - 1} 帧</b>
                </span>
              )}
              {!original && index < examples.length && (
                <button onClick={revealExample}>
                  <Play />
                  查看示例解法
                </button>
              )}
              {original && original.moves !== course.moves && (
                <button onClick={() => play(original)}>
                  <Play />
                  回放{original.label}
                </button>
              )}
              {best && (
                <button onClick={() => setPrimary(best, '我的回放')}>
                  <Trophy />
                  回放最佳 · {best.reduce((n, [f]) => n + f, 0)} 帧
                </button>
              )}
            </div>
            {compare && <p>两条路线分别模拟，场景机关以白色角色为准。</p>}
            {debug && (
              <PlaybackInfo
                state={state}
                events={events}
                manual={manual}
                seek={seek}
                total={total}
                second={compare ? rival[Math.min(state.frame, rival.length - 1)] : undefined}
              />
            )}
          </section>
        </div>
      </div>
    </main>
  )
}
