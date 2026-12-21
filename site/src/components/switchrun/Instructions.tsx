import LocalGuide from '../LocalGuide'
import { useState } from 'react'
import { validPublicId } from '../../../../packages/engine/switchrun/league'
import { baselineIds } from '../../../../packages/engine/switchrun/arena'
import type { Benchmark } from '../../lib/data'
import { CopyText } from '../WorkPrompt'

export function Code({ children }: { children: string }) {
  return (
    <div className="sr-code">
      <pre>{children}</pre>
      <CopyText key={children} text={children} label="复制命令" />
    </div>
  )
}
export function PoolSelect({
  kind,
  pool,
  select,
}: {
  kind: string
  pool: string
  select: (pool: string) => void
}) {
  return (
    <label>
      {kind}
      <select aria-label={kind} value={pool} onChange={(e) => select(e.target.value)}>
        <option value="public">公开</option>
        <option value="private">保密</option>
        <option value="all">全部</option>
      </select>
    </label>
  )
}

const modes = { public: '公开基准', custom: '自定义对抗', official: '正式复测' }

export function Instructions({ info }: { info: NonNullable<Benchmark['switchrun']> }) {
  const [mode, setMode] = useState('public')
  const [maps, setMaps] = useState('public')
  const [solvers, setSolvers] = useState('public')
  const [append, setAppend] = useState(false)
  const [session, setSession] = useState('')
  const validSession = /^[a-f0-9]{24}$/.test(session)
  const [batch, setBatch] = useState('01')
  const [name, setName] = useState('challenger')
  const [docker, setDocker] = useState(true)
  const official = mode === 'official'
  const custom = mode === 'custom'
  const includeSolver = official || (custom && append)
  const validName =
    !includeSolver ||
    (validPublicId(name) &&
      (official
        ? !baselineIds.some((id) => id === name)
        : solvers === 'private' || !info.solvers.includes(name)))
  const validBatch = /^\d{1,8}$/.test(batch)
  const matches = Object.entries(info.mapSets).filter(
    ([, set]) =>
      Object.keys(set.public).length === info.examples.length &&
      info.examples.every((m) => set.public[m.id] === m.mapId),
  )
  const cmd =
    'npm run switchrun:match -- ' +
    (official
      ? '--maps all'
      : custom
        ? '--maps ' + maps + ' --solvers ' + solvers
        : '--maps public --solvers public') +
    (includeSolver
      ? ' --solver runs/bench/sessions/' + session + '/final/solver.ts --name ' + name
      : '') +
    (docker ? ' --docker' : '') +
    ' --out runs/switchrun/round-' +
    batch
  return (
    <div className="sr-steps">
      <LocalGuide project="switchrun" />
      <details className="panel sr-organizer">
        <summary>组织者工具 · 对抗与正式复测</summary>
        <p>
          首次使用保密库，请先到<a href="#designer">开发地图</a>制作关卡并完成
          <a href="#designer/review">本地验收</a>。请将保密图和制图工具与求解器开发目录分开存放。
          已向参评者开放过的补测图应排除在正式盲测之外。
        </p>
        <p>
          回到仓库根目录，每次填写新的输出批次。本机只运行已审查的可信代码。使用 Docker 时请先准备{' '}
          <code>node:24-slim</code>。
        </p>
        <div className="switch sr-match-modes" role="group" aria-label="对抗模式">
          {Object.entries(modes).map(([id, label]) => (
            <button
              key={id}
              className={mode === id ? 'active' : ''}
              aria-pressed={mode === id}
              onClick={() => setMode(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <p>
          {official
            ? '仅复测本次提交，覆盖全部公开图与保密图。请确认本地地图库与选定评测集一致。'
            : custom
              ? '选择要配对的地图库和求解器库，也可追加本次提交同场测试。'
              : '用公开求解器试跑公开地图。复测内置基准时，在「自定义对抗」中选择全部地图和公开求解器，确保公开库只有三个内置求解器。'}
        </p>
        {official && (
          <p className="sr-hint">
            {matches.length
              ? matches
                  .map(
                    ([id, set]) =>
                      '评测集 ' +
                      id +
                      ' · 公开图 ' +
                      info.examples.length +
                      ' 张 · 保密图 ' +
                      set.privateCount +
                      ' 张',
                  )
                  .join('，')
              : '当前公开图与已登记评测集不一致，请先登记新版本。'}
            <br />
            收录时在 run.yaml 填写对应的 map_set，并核对本地报告中的地图与程序摘要。
            如有公开图通关，可同时收录本次生成的 replays.json，供成绩页回放和同屏对比。
          </p>
        )}
        <div className="sr-links sr-options">
          {custom && (
            <>
              <PoolSelect kind="地图库" pool={maps} select={setMaps} />
              <PoolSelect kind="求解器库" pool={solvers} select={setSolvers} />
              <label>
                <input
                  type="checkbox"
                  checked={append}
                  onChange={(e) => setAppend(e.target.checked)}
                />
                追加本次提交
              </label>
            </>
          )}
          {includeSolver && (
            <>
              <label>
                冻结会话编号
                <input
                  className="sr-session"
                  placeholder="24 位会话编号"
                  value={session}
                  onChange={(e) => setSession(e.target.value.trim())}
                />
              </label>
              <label>
                参评编号
                <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
              </label>
            </>
          )}
          <label>
            输出批次
            <input
              inputMode="numeric"
              maxLength={8}
              value={batch}
              onChange={(e) => setBatch(e.target.value)}
            />
          </label>
          <label>
            <input type="checkbox" checked={docker} onChange={(e) => setDocker(e.target.checked)} />
            使用 Docker
          </label>
        </div>
        {!validName && (
          <p role="alert">
            编号需以字母或数字开头，可含点、短横线和下划线。请避开匿名编号及同场或内置求解器编号。
          </p>
        )}
        {!validBatch && <p role="alert">请填写 1 至 8 位数字批次。</p>}
        {includeSolver && !validSession && (
          <p role={session ? 'alert' : undefined}>
            请从本地控制台已冻结的单人会话中复制完整的 24 位会话编号。
          </p>
        )}
        {validName && validBatch && (!includeSolver || validSession) && <Code>{cmd}</Code>}
        <p>
          在<a href="#arena">成绩页</a>点击「导入对抗成绩」，选择输出目录里的{' '}
          <code>results.json</code>
          。保密图单独排名。<code>report.json</code> 含原始记录，只留在本地。
        </p>
        <p>
          开发试跑生成的 <code>trace-地图编号.json</code> 可在<a href="#maps">公开地图</a>
          页导入并回放。
        </p>
      </details>
    </div>
  )
}
