import { matchesDataset } from '@llmbench/engine/types'
import { projectCards, spatialBanks } from '../lib/spatial'
import { useState, type SubmitEvent } from 'react'
import {
  BookOpen,
  Box,
  Code2,
  Play,
  Upload,
  ChevronRight,
  Pause,
  Trash2,
  Download,
  FlaskConical as Flask,
} from 'lucide-react'
import { base, benchUrl, download, pct, type Benchmark } from '../lib/data'
import { useModelLabels } from '../lib/model'
import { questionLink } from '../lib/questionLinks'
import { boxPayload, complete, type Library, type Local } from '../lib/local'
import { importRecord, matchesPoker, pokerRecord } from '../lib/live'
import { summarizePoker } from '@llmbench/poker'
import { compatible, readable } from '@llmbench/blackbox/version'
import LiveSetup, { Progress } from './Live'
import { Dialog } from './ui'

export type Start = (b?: Benchmark, ids?: string[], run?: string) => void
interface Options {
  b?: Benchmark
  ids?: string[]
  run?: string
}
interface Props {
  list: Benchmark[]
  lib: Library
}

export function NewExperiment({
  config,
  list,
  lib,
  close,
}: Props & { config: Options; close: () => void }) {
  const [b, select] = useState(config.b)
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const [filename, setFilename] = useState('')
  if (!b)
    return (
      <Dialog title="新建试验" close={close}>
        <div className="choices">
          <button onClick={() => window.location.assign(questionLink('all'))}>
            <BookOpen />
            <span>
              <b>从题库选题</b>
              <small className="sub">跨项目勾选题目，统一配置并逐题测试</small>
            </span>
            <ChevronRight />
          </button>
          {projectCards(list).map((item) => (
            <button
              key={item.id}
              onClick={() => {
                if (
                  item.switchrun ||
                  item.scoring === 'blackbox' ||
                  item.scoring === 'poker-challenge'
                ) {
                  close()
                  window.location.assign(benchUrl(item.id) + '#test')
                } else if (
                  item.execution === 'external' &&
                  !item.poker &&
                  item.scoring !== 'manual'
                ) {
                  close()
                  window.location.assign(benchUrl(item.id))
                } else select(list.find((x) => x.id === item.id))
              }}
            >
              {item.execution === 'external' ? <Code2 /> : <Box />}
              <span>
                <b>{item.title}</b>
                <small className="sub">
                  {item.switchrun
                    ? '开发通用求解器，导入整批对抗成绩'
                    : item.scoring === 'poker-challenge'
                      ? 'Web Harness · 模型直接闯关'
                      : item.poker
                        ? '导入策略成绩 JSON'
                        : item.scoring === 'manual'
                          ? '导入本地 HTML 作品'
                          : item.scoring === 'strudel-ear'
                            ? '在线试听 · 本地复现与评分'
                            : item.execution === 'external'
                              ? '查看评测与成绩'
                              : '模型测试 · 连接 API'}
                </small>
              </span>
              <ChevronRight />
            </button>
          ))}
        </div>
      </Dialog>
    )
  if (b.execution === 'browser')
    return (
      <LiveSetup
        b={b}
        spatial={b.id === 'mrbench-structures' ? spatialBanks(list) : undefined}
        ids={config.ids}
        lib={lib}
        close={close}
      />
    )
  if (!b.poker && b.scoring !== 'manual')
    return (
      <Dialog title={b.title} close={close}>
        <a href={benchUrl(b.id)}>前往专项评测</a>
      </Dialog>
    )
  const target = b,
    original = b.suites[0]
  async function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    setError('')
    setBusy(true)
    try {
      const name = String(fd.get('title')).trim()
      let record: Local
      const file = fd.get('file') as File
      if (target.poker) {
        if (!file.size || file.size > 3145728 || !/[.]json$/i.test(file.name))
          throw new Error('请选择不超过 3 MiB 的 JSON 成绩文件')
        record = pokerRecord(JSON.parse(await file.text()), target, name)
      } else {
        if (!file.size || file.size > 3145728 || !/[.]html?$/i.test(file.name))
          throw new Error('请选择不超过 3 MiB 的 HTML 文件')
        record = {
          id: crypto.randomUUID(),
          benchmark: target.id,
          hash: target.hash,
          created: Date.now(),
          name: name || file.name,
          kind: 'html',
          html: await file.text(),
          caseId: String(fd.get('case')),
        }
      }
      await lib.add(record)
      location.assign(benchUrl(target.id) + '?local=' + record.id)
    } catch (err) {
      setError(String(err))
      setBusy(false)
    }
  }
  return (
    <Dialog title={target.poker ? '导入策略成绩' : '导入我的作品'} kind="drawer" close={close}>
      <form id="runForm" onSubmit={submit}>
        <h3>{target.title}</h3>
        <p>
          {target.poker
            ? '选择同一组 1,000 个种子的逐局 JSON，导入后在浏览器本地重新计算成绩。可从成绩总览下载基线文件查看格式。'
            : '导入自包含 HTML，仅保存在当前浏览器。'}
        </p>
        <label>
          试验名称
          <input name="title" maxLength={60} placeholder="可选，留空自动命名" />
        </label>
        {!target.poker && (
          <label>
            题目
            <select name="case">
              {original.ids.map((id) => (
                <option key={id} value={id}>
                  {id === 'default' ? target.title : id}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="drop">
          <Upload />
          <b>{filename || (target.poker ? '拖入或选择 JSON 文件' : '拖入或选择 HTML 文件')}</b>
          <small>{target.poker ? '逐局成绩' : '自包含单文件'} · 最大 3 MiB</small>
          <input
            name="file"
            type="file"
            required
            accept={target.poker ? '.json' : '.html,.htm'}
            onChange={(e) => setFilename(e.target.files?.[0]?.name || '')}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <button type="submit" className="primary full" disabled={busy}>
          导入并对比
        </button>
      </form>
    </Dialog>
  )
}
function state(r: Local, now: number) {
  if (r.kind === 'live')
    return r.experiment.state === 'completed'
      ? '已完成'
      : r.experiment.state === 'paused'
        ? '已暂停'
        : '已中断'
  if (r.kind === 'blackbox') return r.trials.length === r.ids.length ? '已完成' : '已中断'
  if (r.kind === 'html') return 'HTML 作品'
  if (r.kind === 'poker-challenge') return '直接闯关'
  if (r.kind === 'poker') return '策略成绩'
  if (complete(r, now) === r.ids.length) return '已完成'
  return r.started ? '回放中' : '已暂停'
}
export function Lab({ lib, list }: Props) {
  const { localLabels } = useModelLabels()
  const { records, now } = lib
  const [notice, notify] = useState(''),
    [resuming, resume] = useState('')
  function report(error: unknown) {
    notify(error instanceof Error ? error.message : '浏览器无法保存更改')
  }
  const active = records.find((x) => x.id === resuming)
  const bench = list.find((b) => active?.kind === 'live' && matchesDataset(active.experiment, b))
  const [filter, choose] = useState('全部'),
    [detail, open] = useState(''),
    [deleting, setDeleting] = useState(false)
  if (active?.kind === 'live' && bench)
    return <LiveSetup resume={active} lib={lib} b={bench} close={() => resume('')} />
  const r = records.find((x) => x.id === detail)
  const detailLabels = r && localLabels(r)
  const filtered = records.filter((r) => filter === '全部' || state(r, now) === filter)
  function exportLocal(x: Local) {
    if (x.kind === 'live') return download(x.id + '.json', JSON.stringify(x.experiment, null, 2))
    if (x.kind === 'blackbox')
      return download('blackbox-' + x.id + '.json', JSON.stringify(boxPayload(x), null, 2))
    if (x.kind === 'html') return download('work.html', x.html, 'text/html')
    if (x.kind === 'poker-challenge')
      return download('poker-' + x.progress.challenge + '.json', JSON.stringify(x, null, 2))
    if (x.kind === 'poker') return download('poker-rogue.json', JSON.stringify(x.results, null, 2))
    const done = x.ids.slice(0, complete(x, now))
    download(
      'local-replay.json',
      JSON.stringify(
        {
          name: x.name,
          benchmark: x.benchmark,
          hash: x.hash,
          source: x.source,
          replay: true,
          answers: done.map((id) => ({ id, ...x.values[id] })),
        },
        null,
        2,
      ),
    )
  }
  return (
    <>
      <div className="row labMenu lab-row">
        <h2>
          专项记录 <small>{records.length}</small>
        </h2>
        <span className="push" />
        {records.length >= 2 && (
          <a className="bench-action" href={base + 'lab/?tab=compare&type=special'}>
            对比专项记录
          </a>
        )}
        <label className="importRun">
          <Upload />
          导入试验
          <input
            type="file"
            accept=".json"
            aria-label="导入试验"
            onChange={async (e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (!file) return
              try {
                if (file.size > 32 * 1024 * 1024) throw new Error('文件过大')
                const raw = JSON.parse(await file.text())
                if (raw?.kind === 'blackbox' && !readable(raw)) {
                  notify('导入失败，黑盒记录缺少版本号或记录格式不受支持。')
                  return
                }
                await importRecord(raw, list, lib)
                choose('全部')
                notify('已校验题库并重新评分。')
              } catch {
                notify('导入失败，请检查试验是否已存在、题库版本及完成状态。')
              }
            }}
          />
        </label>
        {notice && <small role="status">{notice}</small>}
      </div>
      {lib.invalid.length > 0 && (
        <section role="alert">
          <p>已隔离 {lib.invalid.length} 条格式不兼容的记录，原始数据仍在当前浏览器中。</p>
          {lib.invalid.map((raw, i) => (
            <div key={i} className="row">
              记录 {i + 1}
              <button
                onClick={() =>
                  download('unreadable-' + (i + 1) + '.json', JSON.stringify(raw, null, 2))
                }
              >
                下载原始记录
              </button>
              <button
                className="danger"
                onClick={() => {
                  if (confirm('确定永久删除这条隔离记录？建议先下载原始记录。'))
                    lib.removeInvalid(raw).catch(report)
                }}
              >
                删除隔离记录
              </button>
            </div>
          ))}
        </section>
      )}
      <div className="filters labFilters">
        {['全部', '已完成', '已暂停', '已中断', 'HTML 作品', '策略成绩', '直接闯关'].map((k) => (
          <button key={k} className={filter === k ? 'active' : ''} onClick={() => choose(k)}>
            {k}
            <span>{records.filter((r) => k === '全部' || state(r, now) === k).length}</span>
          </button>
        ))}
      </div>
      <div className="panel records">
        {filtered.length === 0 && (
          <div className="empty">
            <Flask />
            <h3>暂无{filter === '全部' ? '专项' : filter}记录</h3>
            <p>连接自己的模型，或导入 HTML 作品和策略成绩。</p>
          </div>
        )}
        {filtered.map((x) => {
          const done =
              x.kind === 'blackbox'
                ? x.trials.length
                : x.kind === 'live'
                  ? x.experiment.predictions.length
                  : x.kind === 'replay'
                    ? complete(x, now)
                    : 1,
            total =
              x.kind === 'live'
                ? x.experiment.ids.length
                : x.kind === 'replay' || x.kind === 'blackbox'
                  ? x.ids.length
                  : 1
          const poker = x.kind === 'poker' ? summarizePoker(x.results) : null
          const maze = x.kind === 'live' ? x.scored.maze : undefined
          const current = list.find(
            (a) =>
              a.id === x.benchmark &&
              (x.kind === 'blackbox'
                ? a.scoring === 'blackbox' && compatible(x, a.puzzleHashes)
                : x.kind === 'poker'
                  ? matchesPoker(x, a)
                  : x.kind === 'live'
                    ? matchesDataset(x.experiment, a)
                    : a.hash === x.hash && (x.kind !== 'html' || a.scoring === 'manual')),
          )
          const source = current?.title ?? '不兼容的版本'
          const status = state(x, now)
          const { title, model } = localLabels(x)
          const score =
            x.kind === 'live'
              ? Object.values(x.scored.results).filter((v) => v.correct).length
              : x.kind === 'replay'
                ? x.ids.slice(0, done).filter((id) => x.values[id].correct).length
                : 0
          return (
            <div className="record" key={x.id}>
              <div>
                <span className="pill teal">{status}</span>
              </div>
              <div>
                <button className="text name" onClick={() => open(x.id)}>
                  {title}
                </button>
                <small className="sub">
                  {source} ·{' '}
                  {x.kind === 'live'
                    ? [x.experiment.config.protocol, model].filter(Boolean).join(' · ')
                    : x.kind === 'blackbox'
                      ? '黑盒解谜' + (readable(x) ? ' · 题库 ' + x.puzzleSetVersion : '')
                      : x.kind === 'poker-challenge'
                        ? model
                        : x.kind !== 'replay'
                          ? '本地导入'
                          : '回放'}
                </small>
              </div>
              <small>
                {new Date(x.created).toLocaleString('zh-CN', {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </small>
              <div>
                {x.kind === 'blackbox' ? (
                  <>
                    <b>
                      {done} / {total} 题
                    </b>
                    {model && <small className="sub">{model}</small>}
                  </>
                ) : x.kind === 'poker-challenge' ? (
                  <>
                    <b>
                      {x.progress.attempts.at(-1)?.kind === 'random' &&
                      x.progress.attempts.at(-1)?.status === 'win'
                        ? '已通关'
                        : '未通关'}{' '}
                      · {x.progress.attempts.length} 次
                    </b>
                    <small className="sub">{x.turns} 轮</small>
                  </>
                ) : poker ? (
                  <>
                    <b>通关率 {pct(poker.wins, poker.count)}</b>
                    <small className="sub">平均底注 {poker.meanAnte?.toFixed(2) ?? '—'}</small>
                  </>
                ) : x.kind === 'html' ? (
                  '单个作品'
                ) : maze ? (
                  <>
                    <b>通过率 {pct(maze.passed, done)}</b>
                    <small className="sub">均分 {done ? maze.average.toFixed(2) : '—'}</small>
                    <small className="sub">死局 {maze.dead} 次</small>
                    {done < total && (
                      <small className="sub">
                        进度 {done}/{total}
                      </small>
                    )}
                  </>
                ) : done === total ? (
                  <>
                    <b>{pct(score, total)}</b>
                    <small className="sub">
                      答对 {score}/{total} 题
                    </small>
                  </>
                ) : (
                  <>
                    <small>
                      {done} / {total} 题
                    </small>
                    <div className="meter">
                      <div style={{ width: pct(done, total) }} />
                    </div>
                  </>
                )}
              </div>
              <div className="actions">
                {x.kind === 'replay' && done < total && (
                  <button
                    className="square"
                    aria-label={x.started ? '暂停' : '继续'}
                    onClick={() =>
                      lib
                        .saveProgress(
                          x.started
                            ? { ...x, started: null, elapsed: x.elapsed + Date.now() - x.started }
                            : { ...x, started: Date.now() },
                          x,
                        )
                        .catch(report)
                    }
                  >
                    {x.started ? <Pause /> : <Play />}
                  </button>
                )}
                {x.kind === 'live' && current && status !== '已完成' && (
                  <button className="compact" onClick={() => resume(x.id)}>
                    继续
                  </button>
                )}
                {done > 0 && current && (
                  <a
                    className="actionLink"
                    href={
                      benchUrl(x.benchmark) +
                      (x.kind === 'live' ? '?run=' : '?local=') +
                      encodeURIComponent(x.id) +
                      (x.kind === 'poker-challenge' ? '&case=' + x.progress.challenge : '')
                    }
                  >
                    {x.kind === 'blackbox' || x.kind === 'poker-challenge' ? '查看' : '对比'}
                  </a>
                )}
                <button aria-label="详情" className="square ghost" onClick={() => open(x.id)}>
                  <ChevronRight />
                </button>
              </div>
            </div>
          )
        })}
      </div>
      {r && detailLabels && (
        <Dialog
          title={detailLabels.title}
          close={() => {
            open('')
            setDeleting(false)
          }}
        >
          <p>
            {state(r, now)} · {r.benchmark}
          </p>
          {r.kind === 'blackbox' && readable(r) && (
            <p>
              {detailLabels.model && detailLabels.model + ' · '}题库 {r.puzzleSetVersion} · 记录格式
              v{r.schemaVersion}
            </p>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const name = String(new FormData(e.currentTarget).get('title')).trim()
              if (name) {
                lib
                  .rename(r.id, name)
                  .then(() => open(''))
                  .catch(report)
              }
            }}
          >
            <label>
              试验名称
              <input name="title" maxLength={60} required defaultValue={detailLabels.title} />
            </label>
            <button>保存名称</button>
          </form>
          {r.kind === 'live' && <Progress record={r} />}
          {r.kind === 'replay' && (
            <div className="history">
              {r.ids
                .slice(0, complete(r, now))
                .reverse()
                .map((id) => (
                  <p key={id}>
                    {id} · {r.values[id].correct ? '正确' : '未答对'} ·{' '}
                    {r.values[id].seconds.toFixed(1)} 秒
                  </p>
                ))}
            </div>
          )}
          <div className="row bottomActions">
            <button onClick={() => exportLocal(r)}>
              <Download />
              导出
            </button>
            <button
              className="danger"
              onClick={() => {
                if (deleting) {
                  lib
                    .remove(r)
                    .then(() => {
                      open('')
                      setDeleting(false)
                    })
                    .catch(report)
                } else setDeleting(true)
              }}
            >
              <Trash2 />
              {deleting ? '确认删除' : '删除'}
            </button>
          </div>
        </Dialog>
      )}
    </>
  )
}
