import { useEffect, useState, useMemo, type SubmitEvent } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Archive,
  Boxes,
  Map,
  Code2,
  Dices,
  Box,
  CircleHelp,
  Download,
  ShieldCheck,
  Rocket,
  FileText,
  ArrowLeft,
  Check,
  ChevronRight,
  CirclePlus,
  Clipboard,
  CodeXml,
  FileKey2,
  Flag,
  History,
  ListVideo,
  LockKeyhole,
  LogOut,
  Monitor,
  Play,
  Plus,
  Radio,
  Swords,
  Trophy,
  X,
} from 'lucide-react'
import { diffLines } from 'diff'
import { Viewer } from '../src/components/arena/Arena'
import { number, clock } from '../src/components/arena/model'
import type { Race } from '../src/components/arena/Stage'
import type { Report, SessionView, RaceReport } from '../../packages/engine/local/store'
import { arenas } from '../../packages/engine/switchrun/duel/maps'
import '../src/components/arena/arena.css'
import './style.css'

type Project = {
  id: string
  title: string
  filename: string
  options?: { id: string; title: string }[]
}
type Setup = { projects: Project[]; mode: 'local' | 'docker' }
const defaultSetup: Setup = {
  projects: [{ id: 'arena', title: 'SwitchRun Arena', filename: 'agent.ts' }],
  mode: 'local',
}
const hints: Record<string, string> = {
  switchrun: '求解 15 张公开图。冻结后由组织者单独复测保密图。',
  'switchrun-designer': '设计地图，验算作者通关证明，再用三个内置求解器校准难度。',
  arena: '三张地图，对阵三名内置对手。换边跑满 18 场可提交。',
  'poker-rogue': '上传策略 ZIP。每个会话有 1,000 局开发额度，正式复测独立进行。',
  blackbox: '用有限次数查询函数。领卷后停止查询，整组只判卷一次。',
  mrbench: '下载题图，整组一次性交卷。与在线 API 成绩分开记录。',
}
const icons: Record<string, typeof Box> = {
  switchrun: Code2,
  'switchrun-designer': Map,
  arena: Swords,
  'poker-rogue': Dices,
  blackbox: CircleHelp,
  mrbench: Boxes,
}
const keyName = 'arena-admin'
const fragment = new URLSearchParams(location.hash.slice(1))
const login = fragment.get('key')
if (login) {
  sessionStorage.setItem(keyName, login)
  history.replaceState(null, '', '/')
}
const statuses = { running: '测试中', queued: '排队中', completed: '已完成', failed: '已中断' }
const result = { win: '胜', loss: '负', draw: '平' }
const time = (date: string) =>
  new Date(date).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
const course = (id: string) => arenas.find((m) => m.id === id)?.name ?? id
const state = (s: SessionView) =>
  s.closedAt ? '已关闭' : s.final ? '已冻结' : s.busy ? '测试中' : '开放中'
const version = (s: SessionView, r: Report) =>
  'V' + number(s.reports.length - s.reports.findIndex((x) => x.testId === r.testId))

async function request(path = '', data?: object) {
  const res = await fetch(path === '/projects' ? '/admin/projects' : '/admin/sessions' + path, {
    headers: {
      Authorization: 'Bearer ' + sessionStorage.getItem(keyName),
      'Content-Type': 'application/json',
    },
    method: data ? 'POST' : 'GET',
    body: data ? JSON.stringify(data) : undefined,
  })
  if (!res.ok) throw Error((await res.json()).error)
  return res
}
function useResource<T>(path: string, decode: (r: Response) => Promise<T>) {
  const [entry, set] = useState<{ path: string; value?: T; error?: string }>()
  useEffect(() => {
    let current = true
    if (path)
      request(path)
        .then(decode)
        .then((value) => {
          if (current) set({ path, value })
        })
        .catch((e) => {
          if (current) set({ path, error: e.message })
        })
    return () => {
      current = false
    }
  }, [path, decode])
  return entry?.path === path ? entry : undefined
}
const readCode = (r: Response) => r.text()
const readRace = (r: Response): Promise<Race> => r.json()

function Source({ s, r }: { s: SessionView; r: Report }) {
  const reports = s.reports
  const [base, setBase] = useState('')
  const url = '/' + s.id + '/results/'
  const current = useResource(url + r.testId + '/source', readCode)
  const older = useResource(base ? url + base + '/source' : '', readCode)
  const code = current?.value
  const diff = useMemo(
    () =>
      code && older?.value
        ? diffLines(older.value, code, { timeout: 100, maxEditLength: 3000 })
        : undefined,
    [code, older?.value],
  )
  return (
    <div className="panel am-source">
      <div className="am-line">
        <h2>
          <CodeXml />
          {r.filename ?? 'agent.ts'}
        </h2>
        <select aria-label="源码对比" value={base} onChange={(e) => setBase(e.target.value)}>
          <option value="">查看当前源码</option>
          {reports
            .filter((x) => x.testId !== r.testId && !x.filename?.endsWith('.zip'))
            .map((x) => (
              <option value={x.testId} key={x.testId}>
                与 {version(s, x)} 对比
              </option>
            ))}
        </select>
      </div>
      <p>SHA-256　{r.sha256}</p>
      {current?.error || older?.error ? (
        <p className="am-error">{current?.error || older?.error}</p>
      ) : !code || (base && !older?.value) ? (
        <p>读取中…</p>
      ) : !base ? (
        <pre>{code}</pre>
      ) : diff ? (
        <pre>
          {diff.map((p, i) => (
            <span key={i} className={p.added ? 'am-add' : p.removed ? 'am-del' : ''}>
              {p.value
                .split(/(?<=\n)/)
                .map((l) => (p.added ? '+ ' : p.removed ? '- ' : '  ') + l)
                .join('')}
            </span>
          ))}
        </pre>
      ) : (
        <p>改动较大，请分别查看两个版本。</p>
      )}
    </div>
  )
}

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
          initialFrame={null}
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

function Result({ s, r }: { s: SessionView; r: RaceReport }) {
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

const readReport = (r: Response): Promise<Report> => r.json()
const readQuota = (r: Response): Promise<{ quota?: { remaining: number } }> => r.json()
async function download(path: string, filename: string) {
  const data = await (await request(path)).blob()
  const a = document.createElement('a')
  a.href = URL.createObjectURL(data)
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
function GenericResult({
  s,
  r,
  notify,
}: {
  s: SessionView
  r: Report
  notify: (text: string) => void
}) {
  const [source, setSource] = useState(false)
  const base = '/' + s.id + '/results/' + r.testId
  const completed = r.status === 'completed'
  const detail = useResource(completed ? base : '', readReport)
  const quota = useResource(
    s.project === 'poker-rogue' ? '/' + s.id + '/status?rev=' + r.completed : '',
    readQuota,
  )
  const report = detail?.value
  const rows = report?.rows ?? []
  const columns = Object.keys(rows[0] ?? {})
  const file = (path: string, name: string) =>
    download(base + path, name).catch((e) => notify(e.message))
  return (
    <>
      <div className="am-line am-tabs">
        <div>
          <button aria-pressed={!source} onClick={() => setSource(false)}>
            <Flag />
            测试报告
          </button>
          {!r.filename.endsWith('.zip') && (
            <button aria-pressed={source} onClick={() => setSource(true)}>
              <CodeXml />
              提交内容
            </button>
          )}
        </div>
        <button className="am-secondary" onClick={() => file('/source', r.filename)}>
          <Download />
          {r.filename}
        </button>
      </div>
      {source ? (
        <Source s={s} r={r} />
      ) : (
        <>
          <section className="panel lm-summary">
            <div className="am-line">
              <h2>
                <Flag />
                {version(s, r)} · {statuses[r.status]}
              </h2>
              <span>{time(r.createdAt)}</span>
            </div>
            <h3>{r.error ?? r.summary ?? '等待裁判执行'}</h3>
            <div className="lm-meta">
              {r.total > 0 && (
                <span>
                  进度 {r.completed} / {r.total}
                </span>
              )}
              {quota?.value?.quota && <span>剩余 {quota.value.quota.remaining} 局</span>}
              {completed && (
                <span>
                  {s.final?.testId === r.testId
                    ? '已冻结'
                    : r.eligible
                      ? '符合提交条件'
                      : '仅供试跑'}
                </span>
              )}
              <span title={r.sha256}>SHA-256 {r.sha256.slice(0, 12)}…</span>
            </div>
            {!completed && !r.error && (
              <progress value={r.total ? r.completed : undefined} max={r.total || 1} />
            )}
          </section>
          {detail?.error && <p className="am-error">{detail.error}</p>}
          {rows.length > 0 && (
            <section className="panel lm-results">
              <div className="am-line">
                <h2>
                  <ListVideo />
                  测试明细
                </h2>
                <span>{rows.length} 条记录</span>
              </div>
              <div className="am-scroll">
                <table>
                  <thead>
                    <tr>
                      {columns.map((c) => (
                        <th key={c}>{c}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, i) => (
                      <tr key={i}>
                        {columns.map((c) => (
                          <td key={c}>{row[c]}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          {!!report?.artifacts?.length && (
            <section className="panel lm-files">
              <div className="am-line">
                <h2>
                  <Archive />
                  测试文件
                </h2>
                <span>{report.artifacts.length} 个文件</span>
              </div>
              <div>
                {report.artifacts.map((f) => (
                  <button
                    className="am-secondary"
                    key={f}
                    onClick={() => file('/files/' + f, f.split('/').at(-1)!)}
                  >
                    <Download />
                    {f}
                  </button>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </>
  )
}
function Console({
  setup,
  sessions,
  refresh,
  notify,
}: {
  setup: Setup
  sessions: SessionView[]
  refresh: () => void
  notify: (info: string) => void
}) {
  const [selected, select] = useState('')
  const [test, setTest] = useState('')
  const requested = new URLSearchParams(location.search).get('project')
  const [create, showForm] = useState(!sessions.length || !!requested)
  const [chosen, choose] = useState(requested)
  const [option, setOption] = useState('')
  const project = setup.projects.find((p) => p.id === chosen) ?? setup.projects[0]
  function chooseProject(id: string) {
    choose(id)
    setOption('')
    showForm(true)
  }
  const [name, setName] = useState('')
  const s = sessions.find((s) => s.id === selected) ?? sessions[0]
  const r = s?.reports.find((r) => r.testId === (test || s.final?.testId)) ?? s?.reports[0]
  function open(id: string) {
    select(id)
    setTest('')
  }
  async function createSession(e: SubmitEvent) {
    e.preventDefault()
    try {
      const created = await (await request('', { name, project: project.id, option })).json()
      setName('')
      showForm(false)
      open(created.id)
      refresh()
    } catch (e) {
      notify((e as Error).message)
    }
  }
  async function action(kind: 'close' | 'copy' | 'archive' | 'prompt') {
    try {
      if ((kind === 'copy' || kind === 'prompt') && s.taskUrl) {
        const prompt =
          '请在独立空目录中用 curl 读取下面的专属任务链接，按其中的规则完成' +
          (s.title ?? 'SwitchRun Arena') +
          '。' +
          (s.project === 'poker-rogue'
            ? '请以正式成绩为先，按需分批试跑并迭代策略。用完 1,000 局开发额度不会扣分，剩余额度也不加分。'
            : '') +
          '自行获取材料、检查、测试，选定符合条件的版本后提交，最后报告测试编号和结果。请勿泄露链接或将凭据写入提交文件。\n' +
          s.taskUrl
        await navigator.clipboard.writeText(kind === 'copy' ? s.taskUrl : prompt)
        notify(kind === 'copy' ? '已复制专属任务链接' : '已复制含任务链接的发题提示词')
      } else if (kind === 'close') {
        if (!confirm('关闭后该任务链接立即失效，进行中的测试将中断。保留全部历史记录，确认关闭？'))
          return
        await request('/' + s.id + '/close', {})
        refresh()
      } else {
        await download('/' + s.id + '/archive', (s.project ?? 'arena') + '-' + s.id + '.zip')
      }
    } catch (e) {
      notify((e as Error).message)
    }
  }
  return (
    <div className="shell am-grid">
      <aside>
        <section className="panel">
          <div className="am-line">
            <h2>
              <Radio />
              参测会话
            </h2>
            <button
              className="am-square"
              onClick={() => showForm(!create)}
              aria-label={create ? '取消新建' : '新建会话'}
            >
              {create ? <X /> : <Plus />}
            </button>
          </div>
          {create && (
            <form className="am-form" onSubmit={createSession}>
              {setup.projects.length > 1 && (
                <label>
                  评测项目
                  <select
                    aria-label="评测项目"
                    value={project.id}
                    onChange={(e) => chooseProject(e.target.value)}
                  >
                    {setup.projects.map((p) => (
                      <option value={p.id} key={p.id}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {project.options?.length && (
                <label>
                  测试范围
                  <select
                    aria-label="测试范围"
                    value={option || project.options[0].id}
                    onChange={(e) => setOption(e.target.value)}
                  >
                    {project.options.map((p) => (
                      <option value={p.id} key={p.id}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                会话名称
                <input
                  aria-label="会话名称"
                  placeholder="模型与工具版本"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={80}
                  required
                />
              </label>
              <button className="am-primary" disabled={!name.trim()}>
                <CirclePlus />
                创建会话
              </button>
            </form>
          )}
          <div className="am-list">
            {sessions.map((item) => (
              <button key={item.id} aria-pressed={item === s} onClick={() => open(item.id)}>
                <b>{item.name}</b>
                <span>{item.title ?? 'SwitchRun Arena'}</span>
                <span>
                  {state(item)} · {item.reports.length} 次测试
                </span>
                <ChevronRight />
              </button>
            ))}
          </div>
        </section>
        {!!s?.reports.length && (
          <section className="panel">
            <div className="am-line">
              <h2>
                <History />
                测试历史
              </h2>
              <span>{s.reports.length} 个版本</span>
            </div>
            <div className="am-list">
              {s.reports.map((item) => (
                <button
                  key={item.testId}
                  aria-pressed={item === r}
                  onClick={() => setTest(item.testId)}
                >
                  <b>
                    {version(s, item)}
                    {' · '}
                    {item.points !== undefined
                      ? item.points + ' / ' + item.total * 3 + ' 分'
                      : (item.summary ?? statuses[item.status])}{' '}
                    {s.final?.testId === item.testId && (
                      <small>
                        <LockKeyhole />
                        冻结
                      </small>
                    )}
                  </b>
                  <span>
                    {time(item.createdAt)} · {statuses[item.status]}
                  </span>
                  <ChevronRight />
                </button>
              ))}
            </div>
          </section>
        )}
      </aside>
      <main>
        {s ? (
          <>
            <div className="am-line am-title">
              <div>
                <span className="am-kicker">
                  {s.title ?? 'SwitchRun Arena'}
                  {s.range ? ' · ' + s.range : ''} /{' '}
                  {s.final && s.project === 'switchrun' ? s.id : s.id.slice(0, 8)}
                </span>
                <h1>{s.name}</h1>
              </div>
              <div className="am-actions">
                {s.final && (
                  <button className="am-primary" onClick={() => action('archive')}>
                    <Archive />
                    导出归档
                  </button>
                )}
                {s.taskUrl && !s.final && (
                  <button className="am-primary" onClick={() => action('prompt')}>
                    <FileText />
                    复制发题提示词
                  </button>
                )}
                {s.taskUrl && (
                  <button className="am-secondary" onClick={() => action('copy')}>
                    <Clipboard />
                    复制任务链接
                  </button>
                )}
                {!s.closedAt && (
                  <button className="am-secondary" onClick={() => action('close')}>
                    关闭会话
                  </button>
                )}
              </div>
            </div>
            {s.final && (
              <div className="am-frozen">
                <Check />
                已冻结{' '}
                {version(
                  s,
                  s.reports.find((x) => x.testId === s.final?.testId)!,
                )}
                {' · '}
                {time(s.final.submittedAt)} · SHA-256 {s.final.sha256.slice(0, 12)}…
              </div>
            )}
            {s.closedAt && <p className="am-closed">任务链接已失效，历史记录仍可查看。</p>}
            {r ? (
              !s.project || s.project === 'arena' ? (
                <Result key={r.testId} s={s} r={r as RaceReport} />
              ) : (
                <GenericResult key={r.testId} s={s} r={r} notify={notify} />
              )
            ) : (
              <div className="am-empty panel">
                <Swords />
                <h2>{s.closedAt ? '无测试记录' : '等待首次测试'}</h2>
                {!s.closedAt && (
                  <p>
                    {hints[s.project]}
                    <br />
                    将发题提示词交给参测 AI，测试进度与结果会自动出现。
                  </p>
                )}
              </div>
            )}
          </>
        ) : (
          <section className="lm-start">
            <span className="am-kicker">LLMBENCH / LOCAL</span>
            <h1>选择评测项目</h1>
            <p>给每个 AI 创建独立会话，复制发题提示词交给它。测试历史和最终提交都保存在本机。</p>
            <div>
              {setup.projects.map((p) => {
                const Icon = icons[p.id] ?? Box
                return (
                  <button
                    key={p.id}
                    className="panel"
                    aria-pressed={p.id === project.id}
                    onClick={() => chooseProject(p.id)}
                  >
                    <span>
                      <Icon />
                      {p.id === project.id && <Check />}
                    </span>
                    <b>{p.title}</b>
                    <small>{hints[p.id]}</small>
                  </button>
                )
              })}
            </div>
          </section>
        )}
      </main>
    </div>
  )
}

function App() {
  const [setup, setSetup] = useState<Setup>(defaultSetup)
  const [sessions, setSessions] = useState<SessionView[]>()
  const [error, setError] = useState('')
  const [message, notify] = useState('')
  const [token, setToken] = useState(sessionStorage.getItem(keyName) ?? '')
  const [nonce, refresh] = useState(0)
  useEffect(() => {
    if (!token) return
    let live = true
    let timer: number
    let settings: Setup | undefined
    async function load() {
      try {
        const data: SessionView[] = await (await request()).json()
        settings ??= await request('/projects')
          .then((r) => r.json())
          .catch(() => defaultSetup)
        if (live && settings) setSetup(settings)
        if (live) {
          setSessions(data)
          setError('')
        }
      } catch (e) {
        if (live) setError((e as Error).message)
      }
      if (live) timer = window.setTimeout(load, 1800)
    }
    void load()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [token, nonce])
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => notify(''), 3000)
    return () => clearTimeout(timer)
  }, [message])
  return (
    <>
      <header>
        <div className="shell top">
          <a className="brand" href="/">
            <span>
              <Rocket />
            </span>
            LLMBench <b>LOCAL</b>
          </a>
          <div className="am-local">
            {sessions ? (
              setup.mode === 'docker' ? (
                <>
                  <ShieldCheck />
                  Docker 隔离
                </>
              ) : (
                '本机模式'
              )
            ) : (
              <>
                <Monitor />
                本地控制台
              </>
            )}
          </div>
          {sessions && (
            <button
              className="am-logout"
              onClick={() => {
                sessionStorage.removeItem(keyName)
                location.reload()
              }}
            >
              <LogOut />
              退出
            </button>
          )}
        </div>
      </header>
      {error && (
        <p role="alert" className="shell am-error">
          {error}
        </p>
      )}
      {sessions ? (
        <Console
          setup={setup}
          sessions={sessions}
          refresh={() => refresh((n) => n + 1)}
          notify={notify}
        />
      ) : (
        <section className="panel am-login">
          <FileKey2 />
          <h1>登录本地控制台</h1>
          <p>选择本机服务生成的管理密钥文件。仅向参测 AI 提供各自的任务链接。</p>
          <code>
            {location.port === '6100' ? 'runs/switchrun-arena/admin.key' : 'runs/bench/admin.key'}
          </code>
          <label className="am-primary">
            选择密钥文件
            <input
              type="file"
              onChange={async (e) => {
                const file = e.target.files?.[0]
                if (file) {
                  const value = (await file.text()).trim()
                  if (!/^[a-f0-9]{64}$/.test(value)) return setError('请选择有效的 admin.key 文件')
                  sessionStorage.setItem(keyName, value)
                  setToken(value)
                }
              }}
            />
          </label>
        </section>
      )}
      {message && (
        <div role="status" className="am-toast">
          {message}
        </div>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
