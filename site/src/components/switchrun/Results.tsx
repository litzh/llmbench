import { useEffect, useState } from 'react'
import { Download, FileJson } from 'lucide-react'
import { FPS } from '../../../../packages/engine/switchrun/game'
import { certify } from '../../../../packages/engine/switchrun/publish'
import {
  assets,
  runData,
  workSettings,
  type Benchmark,
  type ExternalRun,
  type ReviewData,
} from '../../lib/data'
import { WorkDetails } from '../RunDetails'
import Review from '../Review'
import { Badge } from '../ui'
import Race, { type Challenge, type Match } from './Race'

export type Submission = ExternalRun & { switchrun: NonNullable<ExternalRun['switchrun']> }

function difference(reference: number, frames: number) {
  if (reference === frames) return '平局'
  return (reference > frames ? '快 ' : '慢 ') + Math.abs(reference - frames) + ' 帧'
}

export default function Results({
  b,
  challenge,
  example,
  runs,
  current,
}: {
  b: Benchmark
  challenge: Challenge
  example: NonNullable<Benchmark['switchrun']>['examples'][number]
  runs: Submission[]
  current: Submission
}) {
  const [match, setMatch] = useState<Match>()
  const [review, setReview] = useState<ReviewData>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    Promise.all([
      runData(b, current.id),
      current.switchrun.hasReview ? runData<ReviewData>(b, current.id + '/review') : undefined,
    ])
      .then(([input, details]) => {
        const { proof, map, id } = certify(challenge.map, input)
        if (id !== current.switchrun.mapId || map.referenceFrames !== current.switchrun.frames)
          throw new Error('回放与收录成绩不一致，请刷新后重试。')
        if (active) {
          setMatch({ map: challenge.map, author: challenge.author, solver: proof })
          setReview(details)
        }
      })
      .catch((e) => {
        if (active) setError(e.message)
      })
    return () => {
      active = false
    }
  }, [b, current, challenge])
  const url = assets(b, 'examples/' + example.id + '/')
  return (
    <>
      <section
        className={'panel sr-results' + (example.solverFrames == null ? ' sr-no-baseline' : '')}
        aria-label="提交成绩"
      >
        {runs.map((run) => {
          const { frames } = run.switchrun
          return (
            <a
              key={run.id}
              href={'?run=' + run.id}
              aria-current={run === current ? 'page' : undefined}
            >
              <span className="sr-model">
                <Badge name={run.name} />
                <span>
                  <b>{run.name}</b>
                  {run.execution?.reference_frames_visible != null && (
                    <span className="pill teal">
                      {run.execution.reference_frames_visible ? '公开参考成绩' : '隐藏参考成绩'}
                    </span>
                  )}
                  <small>{workSettings(run)}</small>
                </span>
              </span>
              <span>
                <small>通关成绩</small>
                <b>{frames} 帧</b>
              </span>
              <span>
                <small>游戏用时</small>
                <b>{(frames / FPS).toFixed(3)} 秒</b>
              </span>
              <span>
                <small>相对出题者</small>
                <b>{difference(challenge.map.referenceFrames!, frames)}</b>
              </span>
              {example.solverFrames != null && (
                <span>
                  <small>相对示例 B</small>
                  <b>{difference(example.solverFrames, frames)}</b>
                </span>
              )}
            </a>
          )
        })}
      </section>
      {error ? (
        <p role="alert" className="empty">
          {error}
        </p>
      ) : !match ? (
        <div className="empty">正在验证提交解法…</div>
      ) : (
        <Race
          match={match}
          authorName={example.creator?.name}
          solverName={current.name}
          review={
            review && (
              <div className="sr-analysis">
                <h3>解法复盘</h3>
                <Review data={review} />
              </div>
            )
          }
        >
          <section className="panel sr-review">
            <WorkDetails run={current} title={current.name + ' · 解题用量'} />
            <p>
              逐帧复验通过，共起跳 {current.switchrun.jumps} 次，触发开关{' '}
              {current.switchrun.switchActivations} 次。
            </p>
            <div className="sr-files">
              <a href={url + 'map.json'} download="map.json">
                <FileJson />
                地图
              </a>
              <a href={url + 'author.json'} download="author.json">
                <Download />A 的解法
              </a>
              <a href={assets(b, 'runs/' + current.id + '.json')} download="solution.json">
                <Download />
                {current.name} 的解法
              </a>
            </div>
          </section>
        </Race>
      )}
    </>
  )
}
