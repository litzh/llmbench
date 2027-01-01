import { useMemo, useState } from 'react'
import { createReplay } from 'poker-rogue-engine/replay'
import { PokerReplay } from 'poker-rogue-engine/ui'
import { PlayCircle, Trophy } from 'lucide-react'
import { scoreChallenge, type PokerAttempt } from '@llmbench/poker/challenge'
import { Dialog } from '../ui'
import type { PlayView } from './play'
import type { ChallengeRecord } from '../../lib/pokerChallenge'
import { challengeRanks } from '../../lib/pokerChallenge'
import { useModelLabels } from '../../lib/model'
import 'poker-rogue-engine/ui/replay.css'

const status = {
  playing: '进行中',
  abandoned: '已放弃',
  win: '通关',
  loss: '未通过',
  limit: '步数用尽',
}
function Replay({ attempt, id }: { attempt: PokerAttempt; id: string }) {
  const data = useMemo(() => {
    try {
      return createReplay({
        challenge: id,
        seed: attempt.seed,
        actions: attempt.actions,
        strategy: '玩家视角',
      })
    } catch {
      return null
    }
  }, [attempt, id])
  return data ? (
    <PokerReplay data={data} view="left" />
  ) : (
    <p role="alert">无法复盘该局，请检查操作记录。</p>
  )
}

export function Rankings({
  records,
  disabled,
  select,
}: {
  records: ChallengeRecord[]
  disabled: boolean
  select: (record: ChallengeRecord) => void
}) {
  const rows = challengeRanks(records)
  const { modelLabel } = useModelLabels()
  return (
    <section className="panel pc-log">
      <h3>
        <Trophy />
        本机通关排名
      </h3>
      <p>只列出随机局已通关的配置。总次数包含所有练习，次数相同并列。</p>
      {rows.length ? (
        <div className="pc-scroll">
          <table aria-label="通关排名">
            <thead>
              <tr>
                <th>排名</th>
                <th>模型</th>
                <th>总次数</th>
                <th>随机</th>
                <th>练习</th>
                <th>记录</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ rank, record, count, random, practice }) => (
                <tr key={record.id}>
                  <td>{rank}</td>
                  <td>
                    {modelLabel(record.config)}
                    <small>
                      {record.config.api} · {record.id.slice(-6)}
                    </small>
                  </td>
                  <td>
                    <strong>{count}</strong>
                  </td>
                  <td>{random}</td>
                  <td>{practice}</td>
                  <td>
                    <button className="text" disabled={disabled} onClick={() => select(record)}>
                      查看
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="pc-empty">这项挑战还没有模型通关。</p>
      )}
    </section>
  )
}

export default function AttemptHistory({ view, demo }: { view: PlayView; demo: boolean }) {
  const { progress, turns, input, output } = view
  const [watch, setWatch] = useState<number>()
  const { count, random, practice, passed } = scoreChallenge(progress)
  const watched = watch === undefined ? undefined : progress.attempts[watch]
  return (
    <>
      <div className="pc-stats panel">
        {(
          [
            ['总次数', count],
            ['随机局', random],
            ['练习局', practice],
            ['交互轮数', turns],
          ] as const
        ).map(([name, value]) => (
          <div key={name}>
            <small>{name}</small>
            <strong>{value}</strong>
          </div>
        ))}
        {!demo && (input > 0 || output > 0) && (
          <small className="pc-usage">
            服务已报告的用量 · 输入 {input.toLocaleString('zh-CN')} Token · 输出{' '}
            {output.toLocaleString('zh-CN')} Token
          </small>
        )}
      </div>
      <section className="panel pc-log">
        <div className="row">
          <h3>逐局记录</h3>
          <span className={'pill ' + (passed ? 'teal' : 'warm')}>
            {demo ? '离线演示 · 不排名' : passed ? '已通关' : '未通关'}
          </span>
        </div>
        {!count ? (
          <p className="pc-empty">等待模型开局</p>
        ) : (
          <div className="pc-scroll">
            <table className="pc-rounds" aria-label="逐局记录">
              <thead>
                <tr>
                  <th>次数</th>
                  <th>模式</th>
                  <th>种子</th>
                  <th>结果</th>
                  <th>底注</th>
                  <th>步数</th>
                  <th>回放</th>
                </tr>
              </thead>
              <tbody>
                {progress.attempts
                  .map((a, i) => (
                    <tr key={i}>
                      <td data-label="第 ">{i + 1}</td>
                      <td>{a.kind === 'practice' ? '练习' : '随机'}</td>
                      <td>
                        <code>
                          {a.kind === 'random' && a.status === 'playing' ? '局末公开' : a.seed}
                        </code>
                      </td>
                      <td>
                        {a.status === 'win' && a.kind === 'practice'
                          ? '练习胜利'
                          : status[a.status]}
                      </td>
                      <td data-label="底注 ">{a.ante}</td>
                      <td data-label="步数 ">{a.actions.length}</td>
                      <td>
                        {a.status !== 'playing' && a.actions.length > 0 ? (
                          <button
                            className="text"
                            aria-label={'回放第 ' + (i + 1) + ' 局'}
                            onClick={() => setWatch(i)}
                          >
                            <PlayCircle />
                            回放
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))
                  .reverse()}
              </tbody>
            </table>
          </div>
        )}
        {(progress.note || progress.summary) && (
          <details>
            <summary>模型笔记与阶段小结</summary>
            {progress.note && <p>{progress.note}</p>}
            {progress.summary && <p>{progress.summary}</p>}
          </details>
        )}
      </section>
      {watch !== undefined && watched && (
        <Dialog
          title={'第 ' + (watch + 1) + ' 局 · ' + watched.seed}
          kind="wide"
          close={() => setWatch(undefined)}
        >
          <Replay attempt={watched} id={progress.challenge} />
        </Dialog>
      )}
    </>
  )
}
