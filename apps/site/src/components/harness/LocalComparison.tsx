import { useState } from 'react'
import { usage } from '@llmbench/engine/score'
import { summarizePoker } from '@llmbench/poker'
import { scoreChallenge } from '@llmbench/poker/challenge'
import { type Benchmark, pct, sec } from '../../lib/data'
import { complete, type Library, type Local } from '../../lib/local'
import { useModelLabels } from '../../lib/model'
import { spatialId } from '../../lib/spatial'
import { Preview } from '../Works'

type ItemResult = { hash: string; label: string; passed: boolean }
type Summary = { data: Record<string, string | number>; answers: Map<string, ItemResult> }

function describe(r: Local, now: number, project?: Benchmark): Summary {
  const answers = new Map<string, ItemResult>()
  if (r.kind === 'blackbox') {
    const scored = r.trials.filter((t) => r.questions.find((q) => q.id === t.id)?.group !== 'tool')
    for (const t of scored) {
      const label = t.error
        ? '异常'
        : '预测 ' +
          (t.grading?.passed ?? 0) +
          '/4' +
          (t.code ? ' · 程序 ' + t.code.passed + '/64' : '')
      answers.set('B' + t.id, {
        hash: r.puzzleHashes[t.id],
        label,
        passed: t.grading?.passed === 4,
      })
    }
    return {
      answers,
      data: {
        作答进度: r.trials.length + ' / ' + r.ids.length,
        预测全对: scored.filter((t) => t.grading?.passed === 4).length + ' / ' + scored.length,
        程序全对: scored.filter((t) => t.code?.passed === 64).length + ' / ' + scored.length,
        查询次数: r.trials.reduce((n, t) => n + t.log.length, 0),
        总用时: sec(r.trials.reduce((n, t) => n + t.seconds, 0)),
      },
    }
  }
  if (r.kind === 'poker') {
    const stats = summarizePoker(r.results)
    return {
      answers,
      data: {
        测试局数: stats.count,
        通关局数: stats.wins,
        通关率: pct(stats.wins, stats.count),
        平均底注: stats.meanAnte?.toFixed(2) ?? '—',
      },
    }
  }
  if (r.kind === 'poker-challenge') {
    const score = scoreChallenge(r.progress)
    return {
      answers,
      data: {
        挑战: r.progress.challenge,
        随机种子通关: score.passed ? '是' : '否',
        累计尝试: score.count,
        其中固定种子练习: score.practice,
        模型轮数: r.turns,
        Tokens: (r.input + r.output).toLocaleString(),
      },
    }
  }
  if (r.kind === 'html')
    return { answers, data: { 题号: r.caseId, 文件大小: new Blob([r.html]).size + ' B' } }
  const ids = r.kind === 'live' ? r.experiment.ids : r.ids
  const completed =
    r.kind === 'live' ? r.experiment.predictions.map((q) => q.id) : ids.slice(0, complete(r, now))
  for (const id of completed) {
    const v = (r.kind === 'live' ? r.scored.results : r.values)[id]
    // MRBench stores each input format under its own variant ID. The task,
    // protocol and time limit are matched before comparing structure IDs.
    const key = r.kind === 'live' && r.benchmark === spatialId ? id.split('-')[0] : id
    if (v)
      answers.set(key, {
        hash: (r.kind === 'live' && r.experiment.structureHashes?.[key]) || r.hash,
        label: (v.correct ? '正确' : v.valid ? '错误' : '无效') + ' · ' + sec(v.seconds),
        passed: v.correct,
      })
  }
  const n = [...answers.values()].filter((x) => x.passed).length
  const stats = r.kind === 'live' ? usage(r.experiment) : undefined
  return {
    answers,
    data: {
      ...(r.kind === 'live' && {
        题组: project?.suites.find((s) => s.id === r.experiment.suite)?.title ?? r.experiment.suite,
        单题限时: sec(r.experiment.config.timeout),
      }),
      协议: r.kind === 'live' ? r.experiment.config.protocol : '回放',
      作答进度: completed.length + ' / ' + ids.length,
      已答正确率: pct(n, answers.size),
      请求次数: stats?.requests ?? '—',
      Tokens: stats?.total_tokens?.toLocaleString() ?? '—',
      总用时: stats ? sec(stats.elapsed_seconds) : '—',
    },
  }
}

function sameProject(a: Local, b: Local) {
  if (a.id === b.id || a.benchmark !== b.benchmark) return false
  if (a.kind === 'poker-challenge' && b.kind === a.kind)
    return a.hash === b.hash && a.progress.challenge === b.progress.challenge
  if (a.kind === 'poker' && b.kind === a.kind)
    return a.results.suite === b.results.suite && a.results.engine === b.results.engine
  if (a.kind === 'html' && b.kind === a.kind) return a.caseId === b.caseId && a.hash === b.hash
  if (a.kind === 'blackbox') return b.kind === a.kind
  if (a.kind === 'live' && b.kind === 'live') {
    const left = a.experiment
    const right = b.experiment
    return (
      left.config.protocol === right.config.protocol &&
      left.config.timeout === right.config.timeout &&
      (a.benchmark !== spatialId || left.suite.split('-')[0] === right.suite.split('-')[0])
    )
  }
  return a.kind === 'replay' && b.kind === 'replay'
}

export default function LocalComparison({ lib, list }: { lib: Library; list: Benchmark[] }) {
  const { records, now } = lib
  const { localLabels } = useModelLabels()
  const [first, left] = useState('')
  const [second, right] = useState('')
  const a =
    records.find((r) => r.id === first) ??
    records.find((r) => records.some((x) => sameProject(r, x))) ??
    records[0]
  if (!a)
    return (
      <div className="panel empty">暂无专项记录。运行两次相同项目或导入已有试验后即可对比。</div>
    )
  const rest = records.filter((r) => sameProject(a, r))
  const b = rest.find((r) => r.id === second) ?? rest[0]
  const option = (r: Local) => (
    <option key={r.id} value={r.id}>
      {localLabels(r).title} · {new Date(r.created).toLocaleString('zh-CN')}
    </option>
  )
  const project = list.find((x) => x.id === a.benchmark)
  const one = describe(a, now, project)
  const two = b && describe(b, now, project)
  const common = [...one.answers.keys()].filter(
    (id) => two && one.answers.get(id)!.hash === two.answers.get(id)?.hash,
  )
  const count = (record: Summary) => common.filter((id) => record.answers.get(id)!.passed).length
  return (
    <section className="panel lab-box">
      <h2>{project?.title ?? a.benchmark}</h2>
      <div className="lab-pair">
        <label>
          试验 A
          <select
            value={a.id}
            onChange={(e) => {
              left(e.target.value)
              right('')
            }}
          >
            {records.map(option)}
          </select>
        </label>
        <label>
          试验 B
          <select value={b?.id ?? ''} disabled={!b} onChange={(e) => right(e.target.value)}>
            {rest.length ? rest.map(option) : <option value="">暂无可比较的记录</option>}
          </select>
        </label>
      </div>
      {b && two ? (
        <>
          <table className="lab-table">
            <thead>
              <tr>
                <th>指标</th>
                <th>{localLabels(a).title}</th>
                <th>{localLabels(b).title}</th>
              </tr>
            </thead>
            <tbody>
              {Object.keys(one.data).map((key) => (
                <tr key={key}>
                  <th>{key}</th>
                  <td>{one.data[key]}</td>
                  <td>{two.data[key] ?? '—'}</td>
                </tr>
              ))}
              {!!common.length && (
                <tr>
                  <th>共同题目正确率</th>
                  {[one, two].map((r, i) => (
                    <td key={i}>
                      <b>{pct(count(r), common.length)}</b> · {count(r)}/{common.length}
                    </td>
                  ))}
                </tr>
              )}
            </tbody>
          </table>
          {(one.answers.size > 0 || two.answers.size > 0) && (
            <>
              <p>
                只逐题比较两边均已作答且版本相同的题目，共 {common.length} 道。
                {a.kind === 'blackbox' && '按四项预测全部正确计算，工具测试单独计分。'}
              </p>
              {!!common.length && (
                <table className="lab-table">
                  <thead>
                    <tr>
                      <th>题号</th>
                      <th>试验 A</th>
                      <th>试验 B</th>
                    </tr>
                  </thead>
                  <tbody>
                    {common.map((id) => (
                      <tr key={id}>
                        <th>{id.toUpperCase()}</th>
                        <td>{one.answers.get(id)!.label}</td>
                        <td>{two.answers.get(id)!.label}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
          {a.kind === 'html' && b.kind === 'html' && (
            <div className="lab-pair" key={a.id + '/' + b.id}>
              {[a, b].map((r) => (
                <Preview key={r.id} work={{ local: true, html: r.html }} />
              ))}
            </div>
          )}
        </>
      ) : (
        <p>
          请选择有两条可比记录的评测。
          {a.kind === 'poker-challenge' && '直接闯关只比较同一挑战的记录。'}
          {a.kind === 'live' && '同一问题须使用相同协议和单题限时，可以比较不同输入形式。'}
        </p>
      )}
    </section>
  )
}
