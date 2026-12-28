import { useState } from 'react'
import { ArrowLeft, Trophy, ListVideo, Play, Flag, CodeXml } from 'lucide-react'
import { Viewer, number, clock, type Race } from 'switch/ui/arena'
import { arenas } from 'switch/run/duel/maps'
import type { RaceReport, SessionView } from '@llmbench/local/store'
import { statuses, version } from './presentation'
import { useResource } from './api'
import { Source } from './Source'

const result = { win: '胜', loss: '负', draw: '平' }
const course = (id: string) => arenas.find((m) => m.id === id)?.name ?? id
const readRace = (r: Response): Promise<Race> => r.json()

function Replay({
  r,
  s,
  i,
  choose,
}: {
  r: RaceReport
  s: SessionView
  i: number
  choose: (i: number) => void
}) {
  const game = r.matches[i]
  const recording = useResource('/' + s.id + game.replay, readRace)
  return (
    <>
      <div className="am-line am-back">
        <button onClick={() => choose(-1)}>
          <ArrowLeft />
          返回战报
        </button>
        <select aria-label="选择场次" value={i} onChange={(e) => choose(+e.target.value)}>
          {r.matches.map((m, j) => (
            <option key={m.id} value={j}>
              {number(j + 1)}　{course(m.map)} · {m.opponent} · P{m.side + 1} · {result[m.result]}
            </option>
          ))}
        </select>
      </div>
      {recording?.value ? (
        <Viewer
          key={game.id}
          race={recording.value}
          index={i}
          count={r.matches.length}
          skip={(n) => choose((i + n + r.matches.length) % r.matches.length)}
        />
      ) : (
        <p>{recording?.error ?? '载入回放…'}</p>
      )}
    </>
  )
}

function Score({ r, choose }: { r: RaceReport; choose: (i: number) => void }) {
  const games = r.matches
  const max = Math.max(0, ...games.map((g) => g.maxMs))
  const deaths = games.reduce((n, g) => n + g.deaths[g.side], 0)
  return (
    <>
      <section className="am-score panel">
        <div>
          <span>
            <Trophy />
            本轮积分
          </span>
          <strong>
            {r.points}
            <small> / {r.total * 3}</small>
          </strong>
        </div>
        <div>
          <span>胜 · 平 · 负</span>
          <strong>
            {r.wins} <small>/</small> {r.draws} <small>/</small> {r.losses}
          </strong>
        </div>
        <div>
          <span>阵亡次数</span>
          <strong>{deaths}</strong>
        </div>
        <div>
          <span>最长决策</span>
          <strong>
            {max.toFixed(2)} <small>ms</small>
          </strong>
        </div>
      </section>
      <section className="am-bots">
        {r.opponents.map((bot) => {
          const played = games.filter((g) => g.opponent === bot)
          return (
            <div key={bot} className="panel">
              <div className="am-line">
                <b>{bot}</b>
                <span>
                  {(['win', 'draw', 'loss'] as const)
                    .map((k) => played.filter((g) => g.result === k).length + result[k])
                    .join('　')}
                </span>
              </div>
              <div className="am-streak">
                {Array.from({ length: r.maps.length * 2 }, (_, i) => (
                  <button
                    key={i}
                    disabled={!played[i]}
                    className={played[i]?.result}
                    title={
                      played[i]
                        ? course(played[i].map) +
                          ' · P' +
                          (played[i].side + 1) +
                          ' · ' +
                          result[played[i].result]
                        : '待测试'
                    }
                    onClick={() => choose(games.indexOf(played[i]))}
                  >
                    {played[i] ? result[played[i].result] : '–'}
                  </button>
                ))}
              </div>
            </div>
          )
        })}
      </section>
      {r.error && <p className="am-error">{r.error}</p>}
      <section className="panel am-table">
        <div className="am-line">
          <h2>
            <ListVideo />
            逐场回放
          </h2>
          <span>
            {statuses[r.status]}　{r.completed} / {r.total} 场
          </span>
        </div>
        <div className="am-scroll">
          <div className="am-row">
            <span>场次</span>
            <span>地图</span>
            <span>对手</span>
            <span>我方</span>
            <span>赛果</span>
            <span>用时</span>
            <span>阵亡¹</span>
            <span>平均决策</span>
            <span></span>
          </div>
          {games.map((g, i) => (
            <button key={g.id} className="am-row" onClick={() => choose(i)}>
              <span>{number(i + 1)}</span>
              <b>{course(g.map)}</b>
              <span>{g.opponent}</span>
              <span>P{g.side + 1}</span>
              <strong className={g.result}>{result[g.result]}</strong>
              <span>{clock(g.frames)}</span>
              <span>
                {g.deaths[g.side]} / {g.deaths[1 - g.side]}
              </span>
              <span>{g.avgMs.toFixed(2)} ms</span>
              <Play />
            </button>
          ))}
        </div>
        <p>
          ¹ 阵亡按我方 / 对手排列。Challenger 为参测策略。决策耗时按
          {r.decisionClock === 'cpu' ? ' CPU 时间' : '实际经过时间'}统计。
        </p>
      </section>
    </>
  )
}

export function ArenaResult({ s, r }: { s: SessionView; r: RaceReport }) {
  const [page, set] = useState<'score' | 'source'>('score')
  const [game, choose] = useState(-1)
  return (
    <>
      <div className="am-line am-tabs">
        <div>
          <button
            aria-pressed={page === 'score'}
            onClick={() => {
              set('score')
              choose(-1)
            }}
          >
            <Flag />
            对战报告
          </button>
          <button aria-pressed={page === 'source'} onClick={() => set('source')}>
            <CodeXml />
            策略源码
          </button>
        </div>
        <span>
          {version(s, r)} · {r.eligible ? '全量测试' : '定向测试'} · 种子 {r.seed}
        </span>
      </div>
      {page === 'source' ? (
        <Source s={s} r={r} />
      ) : game >= 0 ? (
        <Replay r={r} s={s} i={game} choose={choose} />
      ) : (
        <Score r={r} choose={choose} />
      )}
    </>
  )
}
