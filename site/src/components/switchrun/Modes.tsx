import { Check, Download, Eye, EyeOff } from 'lucide-react'
import type { TestMode } from '../../../../packages/engine/switchrun/publish'

export const tracks = {
  hidden: {
    label: '隐藏参考成绩',
    icon: EyeOff,
    description: 'B 不知道作者用多少帧通关。',
    archive: 'solver.zip',
  },
  public: {
    label: '公开参考成绩',
    icon: Eye,
    description: 'B 可对照作者的通关帧数优化。',
    archive: 'solver-public.zip',
  },
}

export function Modes({
  mode,
  onChange,
  counts,
  compact = false,
}: {
  mode: TestMode
  onChange: (mode: TestMode) => void
  counts?: Record<TestMode, number>
  compact?: boolean
}) {
  return (
    <div
      className={compact ? 'sr-modes sr-compact' : 'sr-modes'}
      role="group"
      aria-label={counts ? '成绩赛道' : '测试模式'}
    >
      {(['hidden', 'public'] as const).map((key) => {
        const { icon: Icon, label, description } = tracks[key]
        return (
          <button
            key={key}
            aria-label={label}
            aria-pressed={mode === key}
            onClick={() => onChange(key)}
          >
            <Icon size={18} />
            <span>
              <b>{label}</b>
              {!compact && <small>{description}</small>}
            </span>
            {counts ? (
              <strong>{counts[key]}</strong>
            ) : (
              !compact && <i>{mode === key && <Check />}</i>
            )}
          </button>
        )
      })}
    </div>
  )
}

export function SolverLink({
  mode,
  url,
  primary,
}: {
  mode: TestMode
  url: string
  primary?: boolean
}) {
  return (
    <a
      className={primary ? 'sr-link sr-primary' : 'sr-kit'}
      href={url + tracks[mode].archive}
      download={'SwitchRun-solver-' + mode + '.zip'}
    >
      <Download size={16} />
      下载解题包
    </a>
  )
}
