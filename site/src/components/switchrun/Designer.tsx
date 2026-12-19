import { useRef, useState } from 'react'
import { ArrowRight, Blocks, ClipboardCheck, Download, LockKeyhole, Ruler } from 'lucide-react'
import { BUDGET, COST, LIMIT } from '../../../../packages/engine/switchrun/game'
import {
  designTargets,
  parseResults,
  type Results,
} from '../../../../packages/engine/switchrun/league'
import { assets, base, type Benchmark } from '../../lib/data'
import { CopyText } from '../WorkPrompt'
import { ImportFile } from './ImportFile'
import { Code, PoolSelect } from './Instructions'

const modes = {
  designer: 'AI 制图',
  'designer/manual': '手动制图',
  'designer/review': '验收入库',
}
export const designerPages = [...Object.keys(modes), 'designer/zip']
const prompt =
  '阅读 TASK.md、RULES.md 和 SDK.md，在当前目录独立设计 3 张核心难点不同的原创地图。用 TypeScript 模拟并优化通关路线，每图争取让至少两个内置求解器未能通关。运行 node calibrate.ts submission 校准，提交 submission/ 下每张图的 map.json 和 solution.json，另附难点、作者通关帧数与校准成绩。'
type Navigation = (page: string) => void
type OpenResults = (results: Results) => void

function Requirements({ b }: { b: Benchmark }) {
  return (
    <aside>
      <section className="panel">
        <h3>
          <Ruler />
          制图规格
        </h3>
        <dl>
          <dt>宽 × 高</dt>
          <dd>16–64 × 10–32 格</dd>
          <dt>面积上限</dt>
          <dd>1,024 格</dd>
          <dt>通关时限</dt>
          <dd>{LIMIT.toLocaleString('en-US')} 帧 · 60 秒</dd>
          <dt>资源预算</dt>
          <dd>{BUDGET} 点</dd>
        </dl>
        <dl>
          <dt>起终点、岩石、单向台</dt>
          <dd>0 点</dd>
          <dt>尖刺、开关砖</dt>
          <dd>{COST['^']} 点</dd>
          <dt>开关、弹簧</dt>
          <dd>{COST['*']} 点</dd>
          <dt>移动台、巡逻怪</dt>
          <dd>{COST['<']} 点</dd>
        </dl>
        <p>每格或每件单独计费。起终点各一个，出生后不操作需安全静止 60 帧，移动物的轨迹要留空。</p>
        <a href={assets(b, 'RULES.md')} download>
          <Download />
          下载完整游戏规则
        </a>
      </section>
      <section className="panel">
        <h3>
          <ClipboardCheck />
          选图建议
        </h3>
        <p>
          一批建议做 3 张，分别考察折返、机关联动和移动时机。每图争取让 3 个内置求解器中至少 2
          个未解或超时。
        </p>
        <p>优先保留能拉开求解器表现的地图。数量和难度是建议，单张图也可以验收。</p>
        <a href="#baselines">
          查看求解器对比
          <ArrowRight />
        </a>
      </section>
    </aside>
  )
}

function Author({ b, manual, next }: { b: Benchmark; manual: boolean; next: () => void }) {
  return (
    <section className="panel sr-author">
      <div className="sr-line">
        <h3>{manual ? '从空白地图开始' : '让 AI 设计保密地图'}</h3>
        {manual ? (
          <a className="sr-link sr-primary" href={base + 'switchrun/?editor=1&blank=1'}>
            <Blocks />
            新建空白地图
          </a>
        ) : (
          <a
            className="sr-link sr-primary"
            href={assets(b, 'designer.zip')}
            download="SwitchRun-designer.zip"
          >
            <Download />
            下载制图包
          </a>
        )}
      </div>
      {manual ? (
        <>
          <h4>1　绘制关卡</h4>
          <p>
            设置尺寸，用画笔或矩形铺设地形。选中起点或终点后点击空白格移动它。为移动台或巡逻怪设置方向和周期，再放到地图上。
          </p>
          <h4>2　检查并试玩</h4>
          <p>
            静态检查通过后，点「求解器试玩」让三个内置求解器在浏览器里依次试跑。可播放成功路线，或选择两条路线同屏对比。也可点「应用并试玩」，用
            ← → 移动、Shift 助跑、空格跳跃，R 重开。
          </p>
          <h4>3　导出地图包</h4>
          <p>
            手动通关后直接导出，或播放求解器解法，在「关卡文件」中选择「导出地图包」。将{' '}
            <code>switchrun-map.zip</code> 直接交给组织者，包里已有地图和通关证明。
          </p>
          <p className="sr-hint">
            已有地图可以在<a href={base + 'switchrun/?files=1'}>关卡文件</a>中打开 JSON 或
            ZIP，文件只在浏览器内读取。编辑器的「导出」只保存地图草稿。修改布局后需重新通关。
          </p>
        </>
      ) : (
        <>
          <h4>1　准备独立目录</h4>
          <p>
            制图包内含官方模拟器、TypeScript
            SDK、制图示例和三个内置求解器。把解压目录单独交给制图者。使用 Node.js 24 即可离线运行。
          </p>
          <div className="sr-prompt">
            <p>{prompt}</p>
            <CopyText text={prompt} label="复制提示词" />
          </div>
          <h4>2　跑通示例</h4>
          <p>
            在包根目录运行。示例会生成一张跨越尖刺的地图和通关证明，校准时每个求解器限时 30 秒。
          </p>
          <Code>{'node example.ts\nnode calibrate.ts example'}</Code>
          <h4>3　校准并交付</h4>
          <p>
            按 <code>SDK.md</code> 制图。每个 <code>submission/编号/</code> 只放{' '}
            <code>map.json</code> 和 <code>solution.json</code>。复验通过后把整个{' '}
            <code>submission/</code> 交给组织者。
          </p>
          <Code>{'node calibrate.ts submission'}</Code>
        </>
      )}
      <div className="sr-line sr-next">
        <span>已拿到{manual ? '地图包' : '提交目录'}？</span>
        <button onClick={next}>
          查看验收步骤
          <ArrowRight />
        </button>
      </div>
    </section>
  )
}

function CheckResults({ command, showResults }: { command: string; showResults: OpenResults }) {
  const [last, setLast] = useState<{ command: string; data: Results }>()
  const results = last?.command === command ? last.data : undefined
  const targets = results && designTargets(results)
  function read(data: unknown) {
    const parsed = parseResults(data)
    if (parsed.maps.some((m) => m.pool !== 'private'))
      throw Error('请导入保密地图验收目录中的 results.json。')
    setLast({ command, data: parsed })
  }
  return (
    <>
      <h4>2　查看校准结果</h4>
      <p>
        打开本机 <code>review.json</code> 核对编号、作者通关帧数和提醒。这里只读取脱敏的{' '}
        <code>results.json</code>，文件留在浏览器内。
      </p>
      {last && !results && (
        <p role="status">验收选项已更改。请导入对应的结果，或切回原选项查看上次结果。</p>
      )}
      <div className="sr-links">
        <ImportFile
          key={command}
          label="导入验收结果"
          open={read}
          onError={() => {
            if (results) setLast(undefined)
          }}
        />
        {results && (
          <button onClick={() => showResults(results)}>
            查看逐图对抗
            <ArrowRight />
          </button>
        )}
      </div>
      {results && (
        <div className="sr-check-summary" role="status">
          {!targets ? (
            <p>
              已读取 {results.maps.length}{' '}
              张地图。三个内置求解器的成绩不全，可查看逐图对抗，暂不判断难度目标。
            </p>
          ) : (
            results.maps.map(({ id }, i) => {
              const { defeated, targetMet } = targets[i]
              return (
                <div key={id}>
                  <code>{id}</code>
                  <span>{defeated} / 3 未解或超时</span>
                  <strong className={targetMet ? 'sr-ok' : ''}>
                    {targetMet ? '达标' : '未达标'}
                  </strong>
                </div>
              )
            })
          )}
        </div>
      )}
    </>
  )
}

function Review({
  zip,
  go,
  showResults,
}: {
  zip: boolean
  go: Navigation
  showResults: OpenResults
}) {
  const [pool, setPool] = useState('public')
  const [id, setId] = useState('tower-01')
  const [batch, setBatch] = useState('01')
  const validId = !zip || (/^[a-z0-9][a-z0-9-]{0,63}$/.test(id) && !/^(map|solver)-\d+$/.test(id))
  const validBatch = /^\d{1,8}$/.test(batch)
  const input = 'runs/switchrun/inbox/' + (zip ? 'switchrun-map.zip' : 'submission')
  const out = 'runs/switchrun/review-' + batch
  const cmd =
    'npm run switchrun -- review --input ' +
    input +
    (zip ? ' --id ' + id : '') +
    ' --solvers ' +
    pool +
    ' --out ' +
    out
  return (
    <section className="panel sr-author">
      <div className="sr-line">
        <h3>组织者本地验收</h3>
        <div className="switch" role="group" aria-label="提交格式">
          <button
            aria-pressed={!zip}
            className={!zip ? 'active' : ''}
            onClick={() => go('designer/review')}
          >
            批量目录
          </button>
          <button
            aria-pressed={zip}
            className={zip ? 'active' : ''}
            onClick={() => go('designer/zip')}
          >
            单图 ZIP
          </button>
        </div>
      </div>
      <h4>1　复验、查重和校准</h4>
      <p>
        使用 Node.js 24，首次在
        <a href="https://github.com/litzh/llmbench" target="_blank" rel="noopener">
          仓库
        </a>
        根目录运行 <code>npm ci --ignore-scripts</code>。新建 <code>runs/switchrun/inbox/</code>，将
        {zip ? '编辑器导出的 ZIP 原样' : '制图者交付的目录'}
        放到 <code>{input}</code>。
      </p>
      <div className="sr-links sr-options">
        <PoolSelect kind="校准求解器" pool={pool} select={setPool} />
        {zip && (
          <label>
            地图编号
            <input value={id} maxLength={64} onChange={(e) => setId(e.target.value)} />
          </label>
        )}
        <label>
          批次
          <input
            inputMode="numeric"
            value={batch}
            maxLength={8}
            onChange={(e) => setBatch(e.target.value)}
          />
        </label>
      </div>
      {!validId && (
        <p role="alert">
          编号需以小写字母或数字开头，其余可用小写字母、数字或短横线。请避开 map-数字 和
          solver-数字。
        </p>
      )}
      {!validBatch && <p role="alert">请填写新的数字批次，最多 8 位。</p>}
      {pool !== 'public' && (
        <p>
          请先将可信的保密程序放入 <code>runs/switchrun/private/solvers/</code>。
          {pool === 'private' ? '只选保密程序时不判断难度目标。' : '难度目标只统计三个内置求解器。'}
        </p>
      )}
      {validBatch && validId && <Code>{cmd}</Code>}
      <p>
        每次使用新批次。这一步只测试候选图，尚未入库。只运行已审查的程序，已准备好容器环境时可加{' '}
        <code>--docker</code>。
      </p>
      <CheckResults command={cmd} showResults={showResults} />
      <h4>3　确认收录</h4>
      <p>
        核对本地报告和批次后再执行。将{zip ? '指定地图' : '整批地图'}写入{' '}
        <code>runs/switchrun/private/maps/</code>。
        {!zip && (
          <>
            如只收一张，在命令末尾加 <code>--id 实际编号</code>。
          </>
        )}
      </p>
      {validBatch && validId && (
        <Code>
          {'npm run switchrun -- admit --from ' + out + (zip ? ' --id ' + id : '') + ' --confirm'}
        </Code>
      )}
      <p>
        入库后，去<a href="#test">如何测试</a>选择「正式复测」，在全部公开图和保密图上测试提交。
      </p>
    </section>
  )
}

function AdmissionRules() {
  return (
    <aside>
      <section className="panel">
        <h3>
          <ClipboardCheck />
          验收标准
        </h3>
        <h4>必须通过</h4>
        <p>
          每图两个 JSON 文件，各不超过 128
          KiB。布局合法，解法刚好在最后一帧通关。地图编号和布局均不能与公开库、保密库或同批地图重复。
        </p>
        <p>
          改名、留白、镜像、整体换色或调整移动周期仍会判重。查重保留运动方向和开关与砖块的对应关系。请人工检查其他近似变体。
        </p>
        <h4>建议目标</h4>
        <p>每图至少两个内置求解器未解或超时，程序异常和无效操作不计。是否收录由组织者决定。</p>
      </section>
      <section className="panel">
        <h3>
          <LockKeyhole />
          保密范围
        </h3>
        <p>
          地图包、作者解法、review.json 和 report.json 留在本机。只有 results.json
          可分享，匿名编号只在本批次有效。
        </p>
        <p>正式对比前固定测试集。不要根据参赛者的实测结果事后挑图。</p>
      </section>
    </aside>
  )
}

export function Designer({
  b,
  page,
  go,
  showResults,
}: {
  b: Benchmark
  page: string
  go: Navigation
  showResults: OpenResults
}) {
  const active = page === 'designer/zip' ? 'designer/review' : page
  const manual = active === 'designer/manual'
  const steps = useRef<HTMLDivElement>(null)
  function navigate(target: string) {
    go(target)
    steps.current?.scrollIntoView({ block: 'nearest' })
  }
  return (
    <div className="sr-design">
      <div className="sr-line" ref={steps}>
        <div className="switch" role="group" aria-label="地图开发步骤">
          {Object.entries(modes).map(([key, label]) => (
            <button
              key={key}
              className={active === key ? 'active' : ''}
              aria-pressed={active === key}
              onClick={() => go(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <span>
          <LockKeyhole />
          制图包和保密图请勿交给求解器开发者
        </span>
      </div>
      <div className="sr-steps">
        {active === 'designer/review' ? (
          <>
            <Review zip={page === 'designer/zip'} go={go} showResults={showResults} />
            <AdmissionRules />
          </>
        ) : (
          <>
            <Author
              b={b}
              manual={manual}
              next={() => navigate(manual ? 'designer/zip' : 'designer/review')}
            />
            <Requirements b={b} />
          </>
        )}
      </div>
    </div>
  )
}
