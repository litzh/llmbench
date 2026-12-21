import { useEffect, useState } from 'react'
import { ArrowRight, Check, Dices, LockKeyhole, Play, Send, X } from 'lucide-react'
import {
  advance,
  fresh,
  needsQuery,
  type Session,
} from '../../../../packages/engine/blackbox/protocol.ts'
import {
  gradeAnswers,
  type SavedQuestion,
  type SavedTrial,
} from '../../../../packages/engine/blackbox/record.ts'
import type { Puzzle, Value } from '../../../../packages/engine/blackbox/puzzles.ts'
import { Dialog } from '../ui'
import { Display, Editor, Pair, parseText, editorValue, type Draft } from './Board'

export function Log({ state }: { state: Session }) {
  if (!state.log.length) return null
  return (
    <section className="bx-log">
      <div className="row">
        <h3>
          查询记录 <small>{state.log.length}</small>
        </h3>
        <small>最新在前</small>
      </div>
      <div aria-live="polite">
        {state.log
          .slice()
          .reverse()
          .map((pair, i) => (
            <Pair pair={pair} key={state.log.length - i} index={state.log.length - i} />
          ))}
      </div>
    </section>
  )
}
function CaseNumber({ index }: { index: number }) {
  return <span className="bx-case-number">#{String(index + 1).padStart(2, '0')}</span>
}
function Result({
  rule,
  answers,
  paper,
  grading,
  trial,
}: {
  rule: string
  answers: unknown[]
  paper: NonNullable<Session['paper']>
  grading: NonNullable<SavedTrial['grading']>
  trial?: SavedTrial
}) {
  return (
    <section className="bx-result">
      <div className="bx-scores" role="status">
        <strong>
          答案正确 {grading.passed} / {paper.tests.length}
        </strong>
        {trial?.code && (
          <strong>
            程序复测 {trial.code.passed} / {paper.hidden.length}
          </strong>
        )}
        {!trial && <small>手动试玩 · 仅核对答案</small>}
      </div>
      {trial?.code?.error && <p role="alert">{trial.code.error}</p>}
      <div className="bx-eval head">
        <span aria-hidden="true" />
        <span>测试输入</span>
        <span>提交答案</span>
        <span>正确答案</span>
      </div>
      {grading.items.map((t, i) => {
        return (
          <div className="bx-eval" key={i}>
            <CaseNumber index={i} />
            <Display value={paper.tests[i]} />
            <Display value={answers[i]} />
            <Display value={t.output} />
            {t.correct ? <Check aria-label="正确" /> : <X className="miss" aria-label="错误" />}
          </div>
        )
      })}
      {trial?.submission && (
        <>
          <h3>模型推断</h3>
          <p>{trial.submission.rule}</p>
          <details>
            <summary>查看提交代码</summary>
            <pre>{trial.submission.solution}</pre>
          </details>
        </>
      )}
      <h3>实际规律</h3>
      <p>{rule}</p>
    </section>
  )
}
export function TrialView({ p, trial }: { p: Pick<SavedQuestion, 'rule'>; trial: SavedTrial }) {
  const tokens = trial.attempts.reduce((sum, v) => sum + (v.input ?? 0) + (v.output ?? 0), 0)
  return (
    <>
      <small>
        {trial.seconds.toFixed(1)} 秒 · {trial.attempts.length} 次请求 · {trial.log.length} 次查询 ·{' '}
        {tokens ? tokens.toLocaleString() + ' 个已计量 Token' : 'Token 未计量'}
      </small>
      {trial.error && <p role="alert">{trial.error}</p>}
      {trial.raw && (
        <details>
          <summary>模型原文</summary>
          <pre>{trial.raw}</pre>
        </details>
      )}
      {trial.error && trial.paper && (
        <details>
          <summary>已发放的试卷</summary>
          <pre>{JSON.stringify(trial.paper.tests, null, 2)}</pre>
        </details>
      )}
      {trial.submission && trial.grading && trial.paper && (
        <Result
          rule={p.rule}
          answers={trial.submission.answers}
          paper={trial.paper}
          grading={trial.grading}
          trial={trial}
        />
      )}
      <Log state={trial} />
    </>
  )
}
export interface Play extends Session {
  input: Draft
  drafts: Draft[]
  answers?: Value[]
}
export function newPlay(p: Puzzle): Play {
  return {
    ...fresh(),
    input: editorValue(p),
    drafts: p.tests.map(() => (p.kind === 'tiles' ? Array(4).fill('....') : '')),
  }
}
export function Practice({
  p,
  play,
  set,
  next,
}: {
  p: Puzzle
  play: Play
  set: (v: Play) => void
  next: () => void
}) {
  const [warn, warning] = useState(false)
  const [error, fail] = useState('')
  useEffect(() => fail(''), [play])
  const remain = p.limit - play.log.length
  const mustQuery = needsQuery(p, play)
  function query() {
    try {
      const input = typeof play.input === 'string' ? parseText(play.input, p.kind) : play.input
      const state = advance(p, play, { name: 'query', input })
      set({ ...play, ...state })
      fail('')
    } catch (e) {
      fail((e as Error).message)
    }
  }
  function grade() {
    try {
      const answers = play.drafts.map((d) => {
        if (typeof d !== 'string') return d
        const kind = p.kind === 'grid' ? 'number' : p.kind
        const answer = parseText(d, kind)
        if (kind === 'digits' && !/^[1-9]+$/.test(String(answer))) throw new Error()
        return answer
      })
      set({ ...play, answers })
      fail('')
    } catch {
      fail(
        p.kind === 'json'
          ? '请用 JSON 填写全部答案，字符串需要双引号。'
          : '请先按题面格式填写全部答案。数组可以用逗号分隔。',
      )
    }
  }
  return (
    <>
      {play.answers && play.paper ? (
        <>
          <Result
            rule={p.rule}
            answers={play.answers}
            paper={play.paper}
            grading={gradeAnswers(p, play, play.answers)}
          />
          <button className="primary bx-next" onClick={next}>
            下一题 <ArrowRight />
          </button>
        </>
      ) : play.paper ? (
        <section>
          <div className="bx-sealed">
            <LockKeyhole />
            已关闭工具 · 请预测以下 {play.paper.tests.length} 个输出
          </div>
          <form
            className="bx-sheet"
            onSubmit={(e) => {
              e.preventDefault()
              grade()
            }}
          >
            {play.paper.tests.map((input, i) => (
              <div className="bx-answer" key={i}>
                <CaseNumber index={i} />
                <Display value={input} />
                <ArrowRight />
                <Editor
                  json={p.kind === 'json'}
                  value={play.drafts[i]}
                  label={'第 ' + (i + 1) + ' 个答案'}
                  set={(value) =>
                    set({ ...play, drafts: play.drafts.map((d, j) => (j === i ? value : d)) })
                  }
                />
              </div>
            ))}
            <button className="primary">
              <Send />
              提交答案
            </button>
          </form>
        </section>
      ) : (
        <section className="bx-input">
          <div className="row">
            <h3>探索黑盒</h3>
            <small>
              剩余{' '}
              <b>
                {remain} / {p.limit}
              </b>{' '}
              次查询
            </small>
          </div>
          <div className="bx-ticks">
            {Array.from({ length: p.limit }, (_, i) => (
              <span key={i} className={i < remain ? 'left' : ''} />
            ))}
          </div>
          <form
            className="bx-controls"
            onSubmit={(e) => {
              e.preventDefault()
              query()
            }}
          >
            <div className="bx-edit">
              <Editor
                json={p.kind === 'json'}
                value={play.input}
                label="查询输入"
                set={(input) => set({ ...play, input })}
              />
              <button
                type="button"
                aria-label="随机输入"
                title="随机输入"
                className="square"
                onClick={() => set({ ...play, input: editorValue(p, true) })}
              >
                <Dices />
              </button>
            </div>
            <button className="primary">
              <Play />
              调用 F
            </button>
            <button type="button" disabled={mustQuery} onClick={() => warning(true)}>
              领取试卷
              <ArrowRight />
            </button>
          </form>
          <small>
            {mustQuery
              ? '这是工具测试题，请先调用一次 F，再领取试卷。'
              : remain === 1
                ? '最后一次查询将自动领取试卷。'
                : (p.kind === 'grid' || p.kind === 'tiles'
                    ? '点击格子可切换颜色。'
                    : p.kind === 'json'
                      ? '用 JSON 输入，字符串需要双引号。'
                      : '') + '可随时领卷，领卷后不能再调用 F。'}
          </small>
        </section>
      )}
      {error && <p role="alert">{error}</p>}
      <Log state={play} />
      {warn && (
        <Dialog title="领取试卷" close={() => warning(false)}>
          <p>
            还剩 {remain} 次查询机会。领卷后本局的黑盒将关闭，你仍然能查看已有记录、思考并提交答案。
          </p>
          <div className="bottomActions row">
            <button onClick={() => warning(false)}>继续探索</button>
            <button
              className="primary"
              onClick={() => {
                set({ ...play, ...advance(p, play, { name: 'get_tests' }) })
                fail('')
                warning(false)
              }}
            >
              确认领卷
            </button>
          </div>
        </Dialog>
      )}
    </>
  )
}
