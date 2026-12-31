import { defaultImage } from '@llmbench/sandbox/images'
import { projectRequirements } from '@llmbench/engine/project'
import { useState } from 'react'
import { ArrowUpRight, Check, Clipboard, ChevronDown, Laptop } from 'lucide-react'
import './local-guide.css'

const projects = {
  html: [
    'HTML 交互作品',
    'AI 可从任务链接下载题面与参考图并提交单文件作品。组织者也可上传作品，采集运行截图后交由独立裁判盲评。',
  ],
  switchrun: [
    'Switch · Run · 单人求解器',
    'AI 自行获取规则，上传 solver.ts，试跑 15 张公开图。冻结后由组织者单独复测保密图。',
  ],
  'switchrun-designer': [
    'Switch · Run · 地图设计',
    '制图者可以下载官方模拟器、提交地图和通关证明，用三个内置求解器校准难度。冻结结果是候选图，仍需组织者验收入库。',
  ],
  arena: [
    'Switch · Run Arena · 双人对战',
    'AI 获取 SDK，上传 agent.ts。三张图与三名对手逐一换边，完成 18 场后可以冻结版本，在控制台观看回放。',
  ],
  'poker-rogue': [
    'Poker Rogue 自动玩家',
    'AI 可以查阅 335 条图鉴，上传策略 ZIP 并分批试跑。每个会话累计 1,000 局开发额度，正式复测单独进行。',
  ],
  blackbox: [
    'BlackBox 黑盒解谜',
    '选单题或全部题目。AI 通过接口查询函数、领取试卷并交卷。领卷后不能继续查询。原有「模型测试」仍可直连 API，两种成绩分开记录。',
  ],
  'strudel-ear': [
    '听音复现 · Strudel Ear',
    'AI 下载目标音频与离线音色干声，使用本地分析工具编写 Strudel 代码，在有限的离线 REPL 渲染次数和字符上限内复现原曲，冻结后按 4 维声学自动评分。',
  ],
  'mrbench-structures': ['空间推理 · MRBench', '按结构选题，下载题面与视图，提交一次答卷。'],
  'mrbench-hard': [
    'MRBench 原创进阶',
    '选择首批、进阶、区分度观察组、专项或单题。AI 按原始题面和双视图作答，整组一次性交卷。',
  ],
  'mrbench-projection': [
    'MRBench 投影对照',
    '选择投影 DSL、线稿 PNG 或两者结合。AI 仅获得指定的公开题面，整组一次性交卷。',
  ],
  mrbench: [
    'MRBench 心理旋转',
    '选单题或题组。AI 下载题图并一次性交卷。「模型测试」仍支持在线 API 的 Strict 与 Checkpoint，自主答题单独记录。',
  ],
}
const manualGuides: Partial<Record<keyof typeof projects, string>> = {
  switchrun: 'domains/switchrun/README.md#向模型发题',
  'switchrun-designer': 'domains/switchrun/README.md#准备候选地图',
  'poker-rogue': 'tools/poker-rogue/README.md',
}
export default function LocalGuide({
  project,
  compact = false,
  benchmark,
}: {
  project: keyof typeof projects
  compact?: boolean
  benchmark?: string
}) {
  const [title, desc] = projects[project]
  const manual = manualGuides[project]
  const [label, setLabel] = useState('复制启动命令')
  const { data: rotation, container, chromium } = projectRequirements(project)
  const online = rotation || project === 'blackbox'
  const commands = [
    'npm ci --ignore-scripts',
    ...(rotation ? ['npm run data'] : []),
    ...(container ? ['docker pull ' + defaultImage] : []),
    ...(chromium === 'required' ? ['npx playwright install chromium'] : []),
    'npm run bench:serve',
  ].join('\n')
  return (
    <details className="local-guide" open={!compact}>
      <summary>
        <Laptop />
        <strong>本地 AI 测试</strong>
        <span>{online ? '与在线 API 分开记录' : '一条链接发题'}</span>
        <ChevronDown />
      </summary>
      <div className="lg-body">
        <p>{desc}</p>
        <ol>
          <li>
            <b>启动服务</b>
            <span>
              {container && '先启动 Docker，'}使用 Node.js 24 在
              <a href="https://github.com/litzh/llmbench" target="_blank" rel="noopener noreferrer">
                仓库根目录
              </a>
              执行。首次准备后，只需运行最后一行。
              {chromium === 'optional' &&
                '截图取证需要 Chromium 或 Chrome，可运行 npx playwright install chromium 安装。'}
              {chromium === 'required' &&
                '音频渲染需要 Chromium 或 Chrome。已安装可用浏览器时可跳过安装步骤。'}
              {container === 'poker' && '若配置了 POKER_AGENT_IMAGE，请改为拉取指定镜像。'}
            </span>
          </li>
          <li>
            <b>创建会话</b>
            <span>
              打开本机的 <code>runs/bench/console.html</code>，选择「{title}」，为这次测试命名。
            </span>
          </li>
          <li>
            <b>复制发题提示词</b>
            <span>
              把提示词交给能访问本机服务的
              AI。只开放独立空目录，保留管理密钥和仓库。测试进度、报告和冻结归档都在控制台。
            </span>
          </li>
        </ol>
        <div className="lg-cmd">
          <pre>{commands}</pre>
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(commands)
                setLabel('已复制')
              } catch {
                setLabel('请手动复制命令')
              }
            }}
          >
            {label === '已复制' ? <Check /> : <Clipboard />}
            {label}
          </button>
        </div>
        <div className="lg-action">
          <a
            href={
              'http://127.0.0.1:6101/?project=' +
              project +
              (benchmark ? '&option=' + encodeURIComponent(benchmark) : '')
            }
            target="_blank"
            rel="noopener noreferrer"
          >
            打开本地控制台 <ArrowUpRight />
          </a>
          <span>
            直接访问时选择 <code>runs/bench/admin.key</code> 登录。请勿把密钥发给 AI。
          </span>
          {manual && (
            <a
              className="lg-docs"
              href={'https://github.com/litzh/llmbench/blob/master/' + manual}
              target="_blank"
              rel="noopener noreferrer"
            >
              GitHub 手动测试指南 <ArrowUpRight />
            </a>
          )}
        </div>
      </div>
    </details>
  )
}
