import {
  Boxes,
  Map,
  Code2,
  Dices,
  Box,
  CircleHelp,
  ShieldCheck,
  Music,
  Scale,
  Sparkles,
  Swords,
  Check,
} from 'lucide-react'
import type { Capabilities } from '@llmbench/local/workbench'

type Project = {
  id: string
  title: string
  filename: string
  options?: {
    id: string
    title: string
    structures?: { id: string; title: string; tags: string[] }[]
  }[]
}
export type Setup = {
  projects: Project[]
  issues?: string[]
  mode: 'local' | 'docker'
  capabilities?: Capabilities
}

export const hints: Record<string, string> = {
  switchrun: '求解 15 张公开图。冻结后可在控制台一键运行 27 图正式复测、盲评与收录。',
  'switchrun-designer': '设计地图，验算作者通关证明，再用三个内置求解器校准难度。',
  arena: '三张地图，对阵三名内置对手。换边跑满 18 场可提交。',
  'poker-rogue':
    '上传策略 ZIP。每个会话有 1,000 局开发额度，冻结后可一键跑 1,000 局正式对照并收录。',
  html: '单文件 HTML 作品（如「魔金永」）。支持 AI 提交或直接上传文件，冻结后可取证、盲评与收录。',
  blackbox: '用有限次数查询函数。领卷后停止查询，整组只判卷一次。',
  'blackbox-author':
    'AI 批量出题（建议 10 题），经沙箱校验、人工初审、盲写复现、新上下文自测和逐题源码复核后收录。',
  'blackbox-reimpl': '遮住原代码，仅凭人工审核后的自然语言描述盲写 solve(x)，自动百例对拍一致性。',
  'blackbox-selftest': '在新上下文中自测候选题，每题最多查询 60 次，冻结后可查看结果和建议额度。',
  'strudel-ear':
    '选择考核曲目后发题，按曲目限制试听次数。冻结后由组织者评分，相同曲目组合进入同一榜单。',
  'mrbench-structures': '选择问题、输入形式与结构题号，按标签或手动勾选本次测试范围。',
  'mrbench-hard': '按批次或能力选择原创双视图题，整组一次性交卷。',
  'mrbench-projection': '选择投影 DSL、线稿 PNG 或两者结合，按相同题序比较结果。',
  mrbench: '下载题图，整组一次性交卷。与在线 API 成绩分开记录。',
  judge: 'LLM-as-Judge 盲评会话。裁判 AI 读取脱敏后的证据包并提交结构化评语。',
}
const icons: Record<string, typeof Box> = {
  switchrun: Code2,
  'switchrun-designer': Map,
  arena: Swords,
  'poker-rogue': Dices,
  html: Sparkles,
  blackbox: CircleHelp,
  'blackbox-author': Sparkles,
  'blackbox-reimpl': ShieldCheck,
  'blackbox-selftest': CircleHelp,
  'strudel-ear': Music,
  'mrbench-structures': Boxes,
  mrbench: Boxes,
  'mrbench-hard': Boxes,
  'mrbench-projection': Boxes,
  judge: Scale,
}

export function ProjectPicker({
  setup,
  project,
  chooseProject,
}: {
  setup: Setup
  project?: Project
  chooseProject: (id: string) => void
}) {
  return (
    <section className="lm-start">
      <span className="am-kicker">LLMBENCH / LOCAL</span>
      <h1>选择评测项目</h1>
      <p>
        为每个参测 AI 和裁判 AI 准备独立空目录，只发送专属发题提示词。AI
        可通过任务链接获取材料和提交，无需访问仓库或管理密钥。
      </p>
      <div>
        {setup.projects.map((p) => {
          const Icon = icons[p.id] ?? Box
          return (
            <button
              key={p.id}
              className="panel"
              aria-pressed={p.id === project?.id}
              onClick={() => chooseProject(p.id)}
            >
              <span>
                <Icon />
                {p.id === project?.id && <Check />}
              </span>
              <b>{p.title}</b>
              <small>{hints[p.id]}</small>
            </button>
          )
        })}
      </div>
    </section>
  )
}
