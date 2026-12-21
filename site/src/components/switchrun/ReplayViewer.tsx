import { useEffect, useState } from 'react'
import { baselineIds, baselines, type Baseline } from '../../../../packages/engine/switchrun/arena'
import { compile, FPS, type Level, type World } from '../../../../packages/engine/switchrun/game'
import { judge, mapId, type Report } from '../../../../packages/engine/switchrun/judge'
import { assets, load, type Benchmark } from '../../lib/data'
import { Dialog } from '../ui'
import { runBaseline } from './browserSolver'
import type { Submission } from './Submission'
import Trace from './Trace'

type MapInfo = NonNullable<Benchmark['switchrun']>['examples'][number]
type Watch = { id: string; compare: string; auto: boolean }

function route(b: Benchmark, run: Submission, map: MapInfo) {
  const snapshot = b.switchrun!.mapSets[run.switchrun.mapSet]
  if (snapshot.public[map.id] !== map.mapId) return
  return run.switchrun.replays?.find((r) => r.id === map.id)
}

async function readReplay(b: Benchmark, run: Submission, entry: MapInfo, world: World) {
  const proof = await load(assets(b, 'runs/' + run.id + '/replays/' + entry.id + '.json'))
  const report = judge(world, proof)
  if (Array.isArray(proof) || !report.valid || report.frames !== route(b, run, entry)?.frames)
    throw Error('解法与公开地图或通关帧数不符，请刷新页面。')
  return report
}

function Legend({ name, report }: { name: string; report: Report }) {
  return (
    <div>
      <strong>{name}</strong>
      <span>
        {report.frames} 帧 · {(report.frames / FPS).toFixed(2)} 秒
      </span>
    </div>
  )
}

function label(run: Submission) {
  return [run.name, run.effort].filter(Boolean).join(' · ')
}

function Player({
  b,
  run,
  entry,
  rival,
  baseline,
  auto,
}: {
  b: Benchmark
  run: Submission
  entry: MapInfo
  rival?: Submission
  baseline?: Baseline
  auto: boolean
}) {
  const [data, setData] = useState<{ map: Level; main: Report; second?: Report }>()
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function prepare() {
      const map = await load<Level>(assets(b, 'maps/' + entry.id + '.json'))
      if (signal.aborted) return
      const world = compile(map)
      if (mapId(world) !== entry.mapId) throw Error('地图版本不符，请刷新页面。')
      const main = await readReplay(b, run, entry, world)
      if (signal.aborted) return
      let second: Report | undefined
      try {
        if (rival) second = await readReplay(b, rival, entry, world)
        if (baseline) {
          const trial = await runBaseline(baseline, map, signal)
          if (trial.status !== 'ok')
            throw Error(trial.error || (trial.status === 'timeout' ? '试跑超时' : '本次未解'))
          second = judge(world, trial.moves)
        }
      } catch (e) {
        if (!signal.aborted)
          setError('仅播放主路线。对比解法不可用，' + (e as Error).message.replace(/。?$/, '。'))
      }
      if (!signal.aborted) setData({ map, main, second })
    }
    prepare().catch((e) => {
      if (!signal.aborted) setError('无法播放解法，' + e.message)
    })
    return () => controller.abort()
  }, [b, entry, run, rival, baseline])
  const other = rival ? label(rival) : baseline ? '内置 · ' + baselines[baseline] : ''
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {!data && !error && (
        <div className="empty" role="status">
          {baseline
            ? '正在本机试跑' + baselines[baseline] + '，最多 30 秒。切换选项可取消。'
            : '正在复验解法…'}
        </div>
      )}
      {data && (
        <>
          <div className="sr-replay-legend">
            <Legend name={label(run)} report={data.main} />
            {data.second && <Legend name={other} report={data.second} />}
          </div>
          <Trace map={data.map} report={data.main} second={data.second} autoPlay={auto} />
        </>
      )}
    </>
  )
}

export default function ReplayViewer({
  b,
  run,
  submissions,
  watch,
  change,
  close,
}: {
  b: Benchmark
  run: Submission
  submissions: Submission[]
  watch: Watch
  change: (id: string, compare?: string) => void
  close: () => void
}) {
  const maps = b.switchrun!.examples.filter((entry) => route(b, run, entry))
  const entry = maps.find((m) => m.id === watch.id)
  const others = submissions.filter((r) => r !== run && entry && route(b, r, entry))
  const rival = others.find((r) => r.id === watch.compare)
  const baseline = baselineIds.find((id) => watch.compare === 'builtin:' + id)
  return (
    <Dialog title="公开图解法回放" kind="sr-replay" close={close}>
      {entry ? (
        <>
          <div className="sr-replay-select">
            <label>
              回放地图
              <select aria-label="回放地图" value={entry.id} onChange={(e) => change(e.target.value)}>
                {maps.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              同屏对比
              <select
                aria-label="同屏对比"
                value={rival || baseline ? watch.compare : ''}
                onChange={(e) => change(entry.id, e.target.value)}
              >
                <option value="">单独回放</option>
                {!!others.length && (
                  <optgroup label="其他正式提交">
                    {others.map((r) => (
                      <option key={r.id} value={r.id}>
                        {[label(r), r.tool, r.date].filter(Boolean).join(' · ')}
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="内置求解器 · 本机试跑">
                  {baselineIds.map((id) => (
                    <option key={id} value={'builtin:' + id}>
                      {baselines[id]}
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>
          </div>
          <Player
            key={run.id + '/' + entry.id + '/' + watch.compare}
            b={b}
            run={run}
            entry={entry}
            rival={rival}
            baseline={baseline}
            auto={watch.auto}
          />
        </>
      ) : (
        <p role="alert">这份提交没有该地图的公开回放。</p>
      )}
    </Dialog>
  )
}
