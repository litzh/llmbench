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

const prompt =
  '请阅读 TASK.md、RULES.md 和 API.md，在当前任务目录独立实现 SwitchRun v2 通用求解器，只提交 submission/solver.ts。每图限时 30 秒。15 张公开图用于调试，冻结提交后还会在未公开的保密图上独立复测。重点提高未见地图的通关数，同等通关数再优化速度分。禁止按图特判或预存路线。仅通过提供的测试客户端试跑，公开图全通后也请检查陌生布局和机关组合。交付前用最终版本跑完全部公开图，报告通用策略、实测结果、失败原因、泛化风险和可核实的资源用量。'
const modes = { public: '公开基准', custom: '自定义对抗', official: '正式复测' }

export function Instructions({ info }: { info: NonNullable<Benchmark['switchrun']> }) {
  const [mode, setMode] = useState('public')
  const [maps, setMaps] = useState('public')
  const [solvers, setSolvers] = useState('public')
  const [append, setAppend] = useState(false)
  const [workspaceId, setWorkspaceId] = useState('')
  const workspace = 'runs/switchrun/dev' + (workspaceId ? '-' + workspaceId : '')
  const validWorkspace = /^\d{0,8}$/.test(workspaceId)
  const [batch, setBatch] = useState('01')
  const [name, setName] = useState('challenger')
  const [docker, setDocker] = useState(false)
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
    (includeSolver ? ' --solver ' + workspace + '/submission/solver.ts --name ' + name : '') +
    (docker ? ' --docker' : '') +
    ' --out runs/switchrun/round-' +
    batch
  return (
    <div className="sr-steps">
      <section className="panel">
        <h3>
          <b>1</b>组织者启动本地裁判
        </h3>
        <p>
          使用 Node.js
          24。在仓库根目录运行，保持此终端开启。服务只监听本机，自动生成任务目录和临时连接凭据。
        </p>
        <div className="sr-links sr-options">
          <label>
            工作区编号
            <input
              inputMode="numeric"
              maxLength={8}
              placeholder="可选"
              value={workspaceId}
              onChange={(e) => setWorkspaceId(e.target.value)}
            />
          </label>
          <span>留空使用默认目录。任务包版本不一致时，请填新编号，保留原目录。</span>
        </div>
        {validWorkspace ? (
          <Code>
            {'npm ci --ignore-scripts\nnpm run switchrun:serve' +
              (workspaceId ? ' -- --workspace ' + workspace : '')}
          </Code>
        ) : (
          <p role="alert">工作区编号请留空或填写 1 至 8 位数字。</p>
        )}
        <p>
          仅向模型开放{validWorkspace ? <code>{workspace}/</code> : '独立任务目录'}
          。任务包包含规则、类型声明和测试工具，下载后也能离线检查接口。连接本机试跑服务需要组织者生成的配置。
        </p>
        <div className="sr-prompt">
          <p>{prompt}</p>
          <CopyText text={prompt} label="复制提示词" />
        </div>
      </section>
      <section className="panel">
        <h3>
          <b>2</b>模型实现一个求解器
        </h3>
        <p>
          进入任务目录，以空模板检查连接。模板返回空数组，试跑显示未解。程序每次只收到一张地图和 30
          秒时限，需自行模拟。一次返回完整按键后，裁判才会给出本次成绩和逐帧轨迹。
        </p>
        <Code>
          {
            'node test.ts --status\nnode check.ts examples/solver.ts\nnode test.ts examples/solver.ts --map practice-1'
          }
        </Code>
        <p>
          编写 <code>submission/solver.ts</code>，命名导出 <code>solve(map, budget)</code>，返回{' '}
          <code>[帧数, 按键][]</code>。单文件最大 512 KiB，禁止运行时导入模块。
        </p>
        <Code>{'node check.ts submission/solver.ts\nnode test.ts submission/solver.ts'}</Code>
        <p>
          接口检查不判通关。需要排错时可在检查或试跑命令后加 <code>--debug</code>。 在{' '}
          <code>dev-runs/</code> 查看试跑报告。可在<a href="#maps">公开地图</a>页导入{' '}
          <code>traces/</code> 中的单图轨迹。开发耗时和资源消耗可按会话日志自报。
        </p>
      </section>
      <section className="panel">
        <h3>
          <b>3</b>组织者冻结提交并运行对抗
        </h3>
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
            <label>
              参评编号
              <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            </label>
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
        {includeSolver && !validWorkspace && <p>请先在第一步修正工作区编号。</p>}
        {validName && validBatch && (!includeSolver || validWorkspace) && <Code>{cmd}</Code>}
        <p>
          在<a href="#arena">成绩页</a>点击「导入对抗成绩」，选择输出目录里的{' '}
          <code>results.json</code>
          。保密图单独排名。<code>report.json</code> 含原始记录，只留在本地。
        </p>
        <details>
          <summary>维护公开库与保密库</summary>
          <p>
            公开库位于 <code>content/benchmarks/switchrun/</code>，新增地图放入{' '}
            <code>practice/编号/</code>，新增求解器放入 <code>solvers/编号.ts</code>。
          </p>
          <p>
            正式保密库位于 <code>runs/switchrun/private/</code>，验收后地图存入{' '}
            <code>maps/编号/</code>
            ，保密求解器放入 <code>solvers/编号.ts</code>。每张图都需要 <code>map.json</code>{' '}
            和可复验的 <code>solution.json</code>。保密内容请留在仓库跟踪范围之外。
          </p>
          <p>
            旧版 3 张图放在 <code>runs/switchrun/supplement/maps/</code>。赛后启动开发服务时使用{' '}
            <code>--extra-maps private</code> 仅追加补测库中的图，补测结果单列。
          </p>
        </details>
      </section>
      <section className="panel sr-file-guide">
        <h3>文件用途速查</h3>
        <dl>
          <dt>task.zip</dt>
          <dd>交给求解器开发者，内含接口说明与测试工具。</dd>
          <dt>designer.zip</dt>
          <dd>交给制图者，内含模拟器和内置求解器。</dd>
          <dt>map.json · solution.json</dt>
          <dd>在试玩页的「关卡文件」中先导入地图，再导入解法。</dd>
          <dt>switchrun-map.zip</dt>
          <dd>
            含单图与通关证明，交给组织者<a href="#designer/zip">验收</a>。
          </dd>
          <dt>traces/地图编号.json</dt>
          <dd>
            在<a href="#maps">公开地图</a>页导入试跑轨迹。
          </dd>
          <dt>results.json</dt>
          <dd>
            脱敏成绩。对抗结果在<a href="#arena">成绩页</a>导入，验收结果在
            <a href="#designer/review">验收入库</a>中导入。
          </dd>
          <dt>replays.json</dt>
          <dd>单份提交的公开图通关按键。收录后，在「正式提交」点击「解法回放」。</dd>
          <dt>report.json · review.json</dt>
          <dd>原始报告和验收快照，仅留在本机。</dd>
        </dl>
      </section>
    </div>
  )
}
