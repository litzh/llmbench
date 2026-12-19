import { useState } from 'react'
import { ChevronRight, Trophy } from 'lucide-react'
import { baselines, type Baseline } from '../../../../packages/engine/switchrun/arena'
import {
  standings,
  type Game,
  type Pool,
  type Results,
} from '../../../../packages/engine/switchrun/league'
import type { Benchmark } from '../../lib/data'

const status = { ok: '通关', unsolved: '未解', timeout: '超时', invalid: '无效', error: '异常' }
const solverName = (id: string) => (Object.hasOwn(baselines, id) ? baselines[id as Baseline] : id)
const passes = (games: Game[]) => games.filter((g) => g.status === 'ok').length
const group = { public: '公开地图', private: '保密地图' }
const groups = Object.keys(group) as Pool[]

export function ScoreRule() {
  return (
    <p className="sr-score-rule">
      先比通关数，再比组内均分。速度分 = 100 × 作者通关帧数 ÷ 求解器通关帧数，最高 120
      分。未通关计零分。
      <a href="#rules">评测说明</a>
    </p>
  )
}

export function Matrix({
  results,
  info,
  showMap,
}: {
  results: Results
  showMap: (id: string) => void
  info: NonNullable<Benchmark['switchrun']>
}) {
  const pools = groups.filter((pool) => results.maps.some((m) => m.pool === pool))
  const [pool, setPool] = useState<Pool>(pools.includes('private') ? 'private' : 'public')
  const [time, setTime] = useState(false)
  const [partial, setPartial] = useState(false)
  const maps = results.maps.filter((m) => m.pool === pool)
  const ranking = standings(results, pool)
  const places: number[] = []
  for (const [i, row] of ranking.entries()) {
    const prev = ranking[i - 1]
    places.push(
      prev && prev.solved === row.solved && prev.score === row.score ? places[i - 1] : i + 1,
    )
  }
  const n = ranking.length
  const counts = maps.map((m) => passes(m.games))
  const mixed = counts.filter((c) => c > 0 && c < n).length
  const all = counts.filter((c) => c === n).length
  const none = counts.filter((c) => !c).length

  return (
    <>
      <div className="sr-line">
        {pools.length > 1 ? (
          <div className="switch" role="group" aria-label="成绩分组">
            {pools.map((p) => (
              <button
                key={p}
                aria-pressed={p === pool}
                className={p === pool ? 'active' : ''}
                onClick={() => {
                  setPool(p)
                  setPartial(false)
                }}
              >
                {group[p]}
              </button>
            ))}
          </div>
        ) : (
          <h3>
            <Trophy />
            {group[pool]}
          </h3>
        )}
        <span>
          {n} 个求解器 × {maps.length} 张图　·　{results.sandbox === 'docker' ? 'Docker' : '本机'}
          　·　每图 {results.timeoutMs / 1000} 秒
        </span>
      </div>
      <div className="sr-standings">
        {ranking.map(({ solver, solved, total, score }, i) => (
          <div key={solver.id} className="panel sr-rank">
            <div className="sr-rank-name">
              <b>{String(places[i]).padStart(2, '0')}</b>
              <strong>{solverName(solver.id)}</strong>
              {solver.pool === 'private' && <small>保密</small>}
            </div>
            <div className="sr-line">
              <div>
                <strong>{solved}</strong> / {total} 通关
              </div>
              <span>均分 {score.toFixed(2)}</span>
            </div>
            <div className="sr-meter">
              <div style={{ width: (solved / total) * 100 + '%' }} />
            </div>
          </div>
        ))}
      </div>
      <ScoreRule />
      <section className="panel sr-grid">
        <div className="sr-line">
          <h3>逐图对抗</h3>
          <div className="switch" role="group" aria-label="单元格内容">
            <button
              className={time ? '' : 'active'}
              aria-pressed={!time}
              onClick={() => setTime(false)}
            >
              速度分
            </button>
            <button
              className={time ? 'active' : ''}
              aria-pressed={time}
              onClick={() => setTime(true)}
            >
              计算耗时
            </button>
          </div>
        </div>
        <div className="sr-line sr-tally">
          <span>
            全部通过 {all}　·　部分通过 {mixed}　·　无人通过 {none}
          </span>
          <label>
            <input
              type="checkbox"
              checked={partial}
              disabled={!mixed}
              onChange={(e) => setPartial(e.target.checked)}
            />
            只看部分通过
          </label>
        </div>
        <div className="sr-scroll">
          <table aria-label="逐图对抗">
            <thead>
              <tr>
                <th>地图</th>
                <th>通过数</th>
                {ranking.map(({ solver }) => (
                  <th key={solver.id}>{solverName(solver.id)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {maps.map((map, index) => {
                const count = counts[index]
                if (partial && (count === 0 || count === n)) return null
                const example = pool === 'public' && info.examples.find((m) => m.id === map.id)
                return (
                  <tr key={map.id}>
                    <th scope="row">
                      {example ? (
                        <a
                          onClick={(e) => {
                            if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
                              e.preventDefault()
                              showMap(example.id)
                            }
                          }}
                          href={'?example=' + example.id + '#maps'}
                        >
                          {example.name}
                          <ChevronRight />
                        </a>
                      ) : (
                        map.id
                      )}
                    </th>
                    <td>
                      <span className={count > 0 && count < n ? 'sr-partial' : ''}>
                        {count} / {n}
                      </span>
                    </td>
                    {ranking.map(({ solver, games }) => {
                      const g = games[index]
                      return (
                        <td key={solver.id}>
                          <span
                            className={'sr-cell sr-' + g.status}
                            title={
                              status[g.status] +
                              ' · ' +
                              g.elapsedMs +
                              ' ms · ' +
                              g.points.toFixed(2) +
                              ' 分'
                            }
                          >
                            {time
                              ? (g.status === 'ok' ? '' : status[g.status] + ' ') +
                                g.elapsedMs +
                                ' ms'
                              : g.status === 'ok'
                                ? g.points.toFixed(2)
                                : status[g.status]}
                          </span>
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p>筛选只影响表格，计算耗时不计分。</p>
      </section>
    </>
  )
}
