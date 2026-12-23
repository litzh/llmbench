import { useEffect, useState, type ReactNode } from 'react'
import { ChevronRight, Download, LockKeyhole, Map as MapIcon, Timer, Coins, Play } from 'lucide-react'
import {
  download,
  fmt,
  pct,
  runData,
  type Benchmark,
  type ExternalRun,
  type ReviewData,
} from '../../lib/data'
import { parseResults, type Pool, type Results } from '../../../../packages/engine/switchrun/league'
import { Badge } from '../ui'
import Review from '../Review'
import { elapsedDuration, WorkDetails } from '../RunDetails'
import { ScoreRule } from './Matrix'

export type Submission = ExternalRun & { switchrun: NonNullable<ExternalRun['switchrun']> }
type Detail = ReviewData & { results: Results }
const filters = { all: '全部', private: '保密图', public: '公开图' }
const statuses = { ok: '通关', unsolved: '未解', invalid: '无效', timeout: '超时', error: '异常' }

function Breakdowns({
  results,
  info,
  mapSet,
  showMap,
  replays,
  replay,
}: {
  results: Results
  info: NonNullable<Benchmark['switchrun']>
  mapSet: string
  showMap: (id: string) => void
  replays: Submission['switchrun']['replays']
  replay: (id: string) => void
}) {
  const [filter, setFilter] = useState<Pool | 'all'>('all')
  const rows = ['private', 'public'].flatMap((pool) => results.maps.filter((m) => m.pool === pool))
  const visible = rows.filter((m) => filter === 'all' || m.pool === filter)
  return (
    <section className="panel sr-grid sr-breakdown">
      <div className="sr-line">
        <h3>逐图成绩</h3>
        <div className="switch" role="group" aria-label="筛选逐图成绩">
          {(Object.keys(filters) as (keyof typeof filters)[]).map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={filter === key}
              className={filter === key ? 'active' : ''}
              onClick={() => setFilter(key)}
            >
              {filters[key]}
            </button>
          ))}
        </div>
      </div>
      <div className="sr-scroll">
        <table aria-label="逐图成绩">
          <thead>
            <tr>
              <th>地图</th>
              <th>结果</th>
              <th>速度分</th>
              <th>计算耗时</th>
              {!!replays?.length && <th>解法</th>}
            </tr>
          </thead>
          <tbody>
            {visible.map(({ id, pool, games: [g] }) => {
              const map =
                pool === 'public' &&
                info.examples.find(
                  (m) => m.id === id && m.mapId === info.mapSets[mapSet].public[id],
                )
              const route = map && g.status === 'ok' && replays?.find((r) => r.id === id)
              return (
                <tr key={id}>
                  <th scope="row">
                    {map ? (
                      <a
                        href={'?example=' + id + '#maps'}
                        onClick={(e) => {
                          if (!e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
                            e.preventDefault()
                            showMap(id)
                          }
                        }}
                      >
                        {map.name}
                        <ChevronRight />
                      </a>
                    ) : pool === 'public' ? (
                      <span title="当前版本已更新或下线此图">{id} · 历史图</span>
                    ) : (
                      <span className="sr-anon">
                        <LockKeyhole aria-hidden="true" />
                        {id}
                      </span>
                    )}
                  </th>
                  <td>
                    <span className={'sr-cell sr-' + g.status}>{statuses[g.status]}</span>
                  </td>
                  <td>{g.points.toFixed(2)}</td>
                  <td>
                    <div className="sr-runtime">
                      <div className="sr-meter">
                        <div
                          style={{
                            width: Math.min(100, (g.elapsedMs / results.timeoutMs) * 100) + '%',
                          }}
                        />
                      </div>
                      {(g.elapsedMs / 1000).toFixed(3)} 秒
                    </div>
                  </td>
                  {!!replays?.length && (
                    <td>
                      {route && map ? (
                        <button
                          className="sr-watch"
                          aria-label={'播放' + map.name + '解法'}
                          onClick={() => replay(id)}
                        >
                          <Play fill="currentColor" />
                          <span>{route.frames} 帧</span>
                        </button>
                      ) : (
                        <span className="sr-no-replay">—</span>
                      )}
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p>
        每图限时 {results.timeoutMs / 1000}{' '}
        秒，条形长度表示已用时间。未解表示程序在时限内返回空按键序列。
      </p>
    </section>
  )
}

export default function SubmissionView({
  b,
  run,
  showMap,
  replay,
  actions,
}: {
  b: Benchmark
  run: Submission
  showMap: (id: string) => void
  replay: (id: string) => void
  actions: ReactNode
}) {
  const [detail, setDetail] = useState<Detail>()
  const [error, setError] = useState(false)
  useEffect(() => {
    let active = true
    setError(false)
    setDetail(undefined)
    runData<Detail>(b, run.id)
      .then((data) => {
        if (active) setDetail({ ...data, results: parseResults(data.results) })
      })
      .catch(() => {
        if (active) setError(true)
      })
    return () => {
      active = false
    }
  }, [b, run.id])
  const { usage, switchrun: stats } = run
  const cached = usage?.cached_input_tokens
  const input = usage?.input_tokens
  return (
    <div className="sr-submission" data-run={run.id}>
      <div className="sr-line sr-subject">
        <div className="sr-model">
          <Badge name={run.name} />
          <div>
            <h2>
              {run.name}
              <span className="pill teal">正式提交 · 评测集 {stats.mapSet}</span>
            </h2>
            <p>
              {run.tool}
              <time dateTime={run.date}>
                {run.tool && '　·　'}
                {run.date}
              </time>
            </p>
          </div>
        </div>
        <div className="sr-links">
          {!!stats.replays?.length && (
            <button className="primary" onClick={() => replay(stats.replays![0].id)}>
              <Play fill="currentColor" />
              解法回放 · {stats.replays.length}
            </button>
          )}
          <button
            disabled={!detail}
            onClick={() =>
              detail && download('results.json', JSON.stringify(detail.results, null, 2))
            }
          >
            <Download />
            导出成绩
          </button>
          {actions}
        </div>
      </div>
      <div className="panel sr-stats">
        {(['private', 'public'] as const).map((pool) => (
          <div key={pool}>
            <span>
              {pool === 'private' ? <LockKeyhole /> : <MapIcon />}
              {filters[pool]}通关
            </span>
            <div>
              <strong>{stats[pool].solved}</strong> / {stats[pool].total}
            </div>
            <small>平均速度分 {stats[pool].score.toFixed(2)}</small>
          </div>
        ))}
        <div>
          <span>
            <Timer />
            开发耗时
          </span>
          <div className="sr-elapsed">
            <strong>{elapsedDuration(run)}</strong>
          </div>
          <small>
            {detail
              ? (detail.results.sandbox === 'local' ? '本机复测' : 'Docker 复测') +
                ' · 每图 ' +
                detail.results.timeoutMs / 1000 +
                ' 秒'
              : '单图独立运行'}
          </small>
        </div>
        <div>
          <span>
            <Coins />总 Token
          </span>
          <div>
            <strong>{usage?.total_tokens == null ? '—' : fmt(usage.total_tokens)}</strong>
          </div>
          {cached != null && input != null && (
            <small>缓存命中率 {pct(cached, input + cached)}</small>
          )}
        </div>
      </div>
      <ScoreRule />
      {error ? (
        <p role="alert">读取提交详情失败，请刷新重试。</p>
      ) : detail ? (
        <div className="sr-detail">
          <Breakdowns
            results={detail.results}
            info={b.switchrun!}
            mapSet={stats.mapSet}
            showMap={showMap}
            replays={stats.replays}
            replay={replay}
          />
          <aside>
            <section className="panel">
              <WorkDetails run={run} title="开发用量" />
            </section>
            {detail.review && (
              <section className="panel">
                <h3>解法分析</h3>
                <Review data={detail} judge={run.judge} />
              </section>
            )}
          </aside>
        </div>
      ) : (
        <div className="empty">正在加载逐图成绩…</div>
      )}
    </div>
  )
}
