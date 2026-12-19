import { useState } from 'react'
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
  '请阅读 TASK.md、RULES.md 和 API.md，在当前任务目录中独立完成通用求解器。只使用提供的测试客户端试跑公开图。请提交 submission/solver.ts 并说明搜索策略和实测结果。'
export function Instructions() {
  const [maps, setMaps] = useState('public')
  const [solvers, setSolvers] = useState('public')
  const [append, setAppend] = useState(false)
  const cmd =
    'npm run switchrun:match -- --maps ' +
    maps +
    ' --solvers ' +
    solvers +
    (append ? ' --solver runs/switchrun/dev/submission/solver.ts --name challenger' : '') +
    ' --out runs/switchrun/round-01'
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
        <Code>{'npm ci --ignore-scripts\nnpm run switchrun:serve'}</Code>
        <p>
          仅向模型开放 <code>runs/switchrun/dev/</code>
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
          在 <code>dev-runs/</code> 查看试跑报告。可在<a href="#maps">公开地图</a>页导入{' '}
          <code>traces/</code> 中的单图轨迹。开发耗时和资源消耗可按会话日志自报。
        </p>
      </section>
      <section className="panel">
        <h3>
          <b>3</b>组织者冻结提交并运行对抗
        </h3>
        <p>
          首次使用保密库，请先到<a href="#designer">开发地图</a>制作关卡并完成
          <a href="#designer/review">本地验收</a>。保密图和制图工具请与求解器开发目录分开存放。
        </p>
        <p>
          回到仓库根目录。默认对战公开库，勾选追加后将同场测试新程序。每次使用新的输出目录。本机只运行已审查的可信代码，可追加{' '}
          <code>--docker</code> 在预装的容器环境中运行。
        </p>
        <div className="sr-links sr-options">
          <PoolSelect kind="地图库" pool={maps} select={setMaps} />
          <PoolSelect kind="求解器库" pool={solvers} select={setSolvers} />
          <label>
            <input type="checkbox" checked={append} onChange={(e) => setAppend(e.target.checked)} />
            追加本次提交
          </label>
        </div>
        <Code>{cmd}</Code>
        <p>
          在<a href="#arena">对抗成绩</a>页导入输出目录里的 <code>results.json</code>
          。保密图单独排名。<code>report.json</code> 含原始记录，只留在本地。
        </p>
        <details>
          <summary>维护公开库与保密库</summary>
          <p>
            公开库位于 <code>content/benchmarks/switchrun/</code>，新增地图放入{' '}
            <code>practice/编号/</code>，新增求解器放入 <code>solvers/编号.ts</code>。
          </p>
          <p>
            保密库位于 <code>runs/switchrun/private/</code>，验收后地图存入 <code>maps/编号/</code>
            ， 保密求解器放入 <code>solvers/编号.ts</code>。每张图都需要 <code>map.json</code>{' '}
            和可复验的 <code>solution.json</code>。保密内容请留在仓库跟踪范围之外。
          </p>
        </details>
      </section>
    </div>
  )
}
