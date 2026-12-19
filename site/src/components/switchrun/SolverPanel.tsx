import { useEffect, useRef, useState } from 'react'
import {
  Bot,
  CircleCheck,
  Download,
  GitCompareArrows,
  LoaderCircle,
  Play,
  RotateCw,
  Square,
  Upload,
} from 'lucide-react'
import {
  baselineIds,
  baselines,
  challengeTarget,
  TIME_LIMIT,
  type Baseline,
} from '../../../../packages/engine/switchrun/arena'
import { toLevel, type Move, type World } from '../../../../packages/engine/switchrun/game'
import { runBaseline, type Trial } from './browserSolver'
import './solver.css'

export type RouteChoice = { id: string; label: string; moves: Move[] }
type Results = Partial<Record<Baseline, Trial>>
const statuses = {
  ok: '通关',
  unsolved: '未解',
  timeout: '超时',
  cancelled: '已停止',
  error: '异常',
  invalid: '无效',
}
const elapsed = (ms: number) => (ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(2) + ' 秒')

// Game is keyed by the open level. Never transfer results between levels.
export function useTrials(world: World, start: boolean, editing: boolean) {
  const [results, setResults] = useState<Results>({})
  const [queue, setQueue] = useState<Baseline[]>([])
  const [interrupted, setInterrupted] = useState(false)
  const current = useRef<AbortController | null>(null)
  function stop() {
    current.current?.abort()
  }
  async function run(ids = baselineIds) {
    if (current.current) return
    setInterrupted(false)
    const controller = new AbortController()
    current.current = controller
    const level = toLevel(world)
    setResults((prev) => {
      const next = { ...prev }
      for (const id of ids) delete next[id]
      return next
    })
    // Start the next worker only after the previous one has terminated.
    for (const [i, id] of ids.entries()) {
      setQueue(ids.slice(i))
      const trial = await runBaseline(id, level, controller.signal)
      if (current.current !== controller) return
      setResults((prev) => ({ ...prev, [id]: trial }))
      if (controller.signal.aborted) break
    }
    current.current = null
    setQueue([])
  }
  useEffect(() => {
    if (start && !editing) void run()
    return () => {
      current.current?.abort()
      current.current = null
    }
  }, [])
  useEffect(() => {
    if (editing && current.current) {
      setInterrupted(true)
      stop()
    }
  }, [editing])
  const solved: RouteChoice[] = []
  for (const id of baselineIds) {
    const trial = results[id]
    if (trial?.status === 'ok') solved.push({ id, label: baselines[id], moves: trial.moves })
  }
  return { results, queue, run, stop, solved, interrupted }
}

export function useMatchup(solved: RouteChoice[], originals: RouteChoice[]) {
  const choices = [...solved.slice(0, 1), ...originals, ...solved.slice(1)]
  const [white, setWhite] = useState('')
  const [gold, setGold] = useState('')
  const first = choices.find((c) => c.id === white) ?? choices[0]
  const second =
    choices.find((c) => c.id === gold && c !== first) ?? choices.find((c) => c !== first)
  function pickWhite(id: string) {
    if (second?.id === id) setGold(first.id)
    setWhite(id)
  }
  function pickGold(id: string) {
    if (first.id === id && second) setWhite(second.id)
    setGold(id)
  }
  function pickPair(main: string, other: string) {
    setWhite(main)
    setGold(other)
  }
  return { choices, first, second, pickWhite, pickGold, pickPair }
}

function Versus({ matchup, play }: Pick<Props, 'matchup' | 'play'>) {
  const { choices, first, second, pickWhite, pickGold } = matchup
  if (!second) return null
  return (
    <div className="sr-versus">
      <label>
        <i />白
        <select aria-label="白色路线" value={first.id} onChange={(e) => pickWhite(e.target.value)}>
          {choices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        <i />金
        <select aria-label="金色路线" value={second.id} onChange={(e) => pickGold(e.target.value)}>
          {choices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <button className="outlined" onClick={() => play(first, second)}>
        <GitCompareArrows />
        对比播放
      </button>
    </div>
  )
}

type Props = {
  custom: boolean
  trials: ReturnType<typeof useTrials>
  matchup: ReturnType<typeof useMatchup>
  active?: Move[]
  play: (main: RouteChoice, other?: RouteChoice) => void
  save: (choice: RouteChoice) => void
  openFiles: () => void
}

export default function SolverPanel({
  custom,
  trials,
  matchup,
  active,
  play,
  save,
  openFiles,
}: Props) {
  const { queue, results, run, stop, solved } = trials
  const games = baselineIds.map((id) => results[id])
  const target =
    custom && games.every((g): g is Trial => !!g && g.status !== 'cancelled')
      ? challengeTarget(games)
      : null
  const issues = games.some((g) => g?.status === 'invalid' || g?.status === 'error')
  const needsProof = target?.targetMet && !matchup.choices.length
  return (
    <section className="solver-panel" aria-label="求解器试玩">
      <div className="solver-head">
        <h2>
          <Bot />
          求解器试玩
        </h2>
        {queue.length ? (
          <button className="outlined" onClick={stop}>
            <Square />
            停止
          </button>
        ) : (
          <button className="primary" onClick={() => void run()}>
            <Play fill="currentColor" />
            全部运行
          </button>
        )}
      </div>
      <div className="solver-info">
        <span>浏览器本地运行 · 每项 {TIME_LIMIT / 1000} 秒</span>
        <button onClick={openFiles}>
          <Upload />
          导入地图
        </button>
      </div>
      <div className="solver-rows">
        {baselineIds.map((id, i) => {
          const result = results[id]
          const pending = queue.includes(id)
          const running = queue[0] === id
          const choice = solved.find((c) => c.id === id)
          const name = baselines[id]
          return (
            <div
              className={'solver-row' + (choice && active === choice.moves ? ' selected' : '')}
              key={id}
              data-baseline={id}
            >
              <div className="solver-name">
                <span>{name}</span>
                <small className={pending ? 'pending' : result?.status}>
                  {running && <LoaderCircle />}
                  {running
                    ? '求解中'
                    : pending
                      ? '等待中'
                      : result
                        ? statuses[result.status]
                        : '未运行'}
                </small>
              </div>
              <div className="solver-data">
                {result ? (
                  <>
                    {result.status === 'ok' && (
                      <strong>{result.frames.toLocaleString('en-US')} 帧</strong>
                    )}
                    <span>计算 {elapsed(result.elapsedMs)}</span>
                  </>
                ) : (
                  <span>{['沿目标方向冲刺', '按剩余距离搜索', '保留多条候选路径'][i]}</span>
                )}
              </div>
              <div className="solver-actions">
                {choice && (
                  <>
                    <button
                      className="solver-play"
                      aria-label={'播放' + name + '解法'}
                      onClick={() => play(choice)}
                    >
                      <Play fill="currentColor" />
                      播放
                    </button>
                    <button
                      aria-label={'下载' + name + '解法'}
                      title="下载解法 JSON"
                      onClick={() => save(choice)}
                    >
                      <Download />
                    </button>
                  </>
                )}
                <button
                  disabled={!!queue.length}
                  aria-label={(result ? '重试' : '运行') + name}
                  title={result ? '重新运行' : '单独运行'}
                  className={choice ? '' : 'outlined'}
                  onClick={() => void run([id])}
                >
                  {result ? <RotateCw /> : <Play />}
                  {!choice && (result ? '重试' : '运行')}
                </button>
              </div>
              {result?.error && <p role="alert">{result.error}</p>}
            </div>
          )
        })}
      </div>
      {custom ? (
        <div className="solver-target" role="status">
          <strong className={target?.targetMet && !needsProof ? 'met' : ''}>
            {target?.targetMet && !needsProof && <CircleCheck />}
            {needsProof
              ? '待证明可解'
              : target
                ? target.targetMet
                  ? '难度达标'
                  : issues
                    ? '请复查异常'
                    : '难度未达标'
                : queue.length
                  ? '正在试跑'
                  : '难度目标'}
          </strong>
          <span>{target ? target.defeated + ' / 3 未解或超时' : '至少 2 项未解或超时'}</span>
        </div>
      ) : (
        <div className="solver-target" role="status">
          <strong>{queue.length ? '正在试跑' : '求解器通关'}</strong>
          <span>
            {solved.length} / {baselineIds.length} 项通关
          </span>
        </div>
      )}
      {(solved.length > 0 || matchup.choices.length > 2) && (
        <Versus matchup={matchup} play={play} />
      )}
      <p className="solver-note">
        {trials.interrupted
          ? '打开编辑器时已停止求解，点击「重试」可重新运行。'
          : needsProof
            ? '还没有通关证明，请手动通关或导入有效解法。'
            : issues
              ? '异常或无效操作不计入未解，请重试。'
              : custom
                ? '试跑仅供制图参考，正式成绩由本地裁判复测。'
                : '通关后可播放或下载解法，选择两条路线可同屏对比。'}
      </p>
    </section>
  )
}
