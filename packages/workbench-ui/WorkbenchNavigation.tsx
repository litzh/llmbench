import { useMemo } from 'react'
import {
  Layers,
  PenTool,
  BookCheck,
  Plug,
  SlidersHorizontal,
  Library,
  PanelsTopLeft,
  LibraryBig,
  ChartNoAxesColumn,
  ClipboardList,
  Database,
} from 'lucide-react'
import type { SidebarSlots } from '@llmbench/harness-ui/SessionSidebar'
import type { AgentControls } from '@llmbench/harness-ui/AgentWorkspace'
import type { DeskView } from './ExperimentDesk.tsx'
import type { Experiments } from './experimentTypes.ts'
import type { WorkbenchHost } from './workbenchHost.ts'

export function useBatchProgress(experiments: Experiments) {
  return useMemo(() => {
    const completed = new Map<string, Set<string>>()
    for (const row of experiments.rows) {
      if (row.status === 'running') continue
      const tested = completed.get(row.runId) ?? new Set<string>()
      tested.add(row.questionId)
      completed.set(row.runId, tested)
    }
    return completed
  }, [experiments.rows])
}

export function workbenchSidebar({
  desk,
  local,
  controls,
  experiments,
  progress,
  open,
  manage,
}: {
  desk?: DeskView
  local: WorkbenchHost | null
  controls: AgentControls
  experiments: Experiments
  progress: ReturnType<typeof useBatchProgress>
  open: (view: DeskView) => void
  manage?: () => void
}): SidebarSlots {
  const { busy } = controls
  return {
    searchPlaceholder: '搜对话、题号或模型',
    menu: (
      <button onClick={() => open({ page: 'bank' })}>
        <LibraryBig size={16} />
        从题库选择
      </button>
    ),
    navigation: (
      <div className="wh-desk-links">
        <button
          className="ghost"
          disabled={busy}
          aria-pressed={desk?.page === 'bank' || desk?.page === 'plan'}
          onClick={() => open({ page: 'bank' })}
        >
          <LibraryBig size={16} />
          题库
        </button>
        {local && (
          <button
            className="ghost"
            disabled={busy}
            aria-pressed={desk?.page === 'local' && desk.section === 'matrix'}
            onClick={() => open({ page: 'local', section: 'matrix' })}
          >
            <Layers size={16} />
            测试任务{local.count > 0 && <b>{local.count}</b>}
          </button>
        )}
        <button
          className="ghost"
          disabled={busy}
          aria-pressed={desk?.page === 'scores'}
          onClick={() => open({ page: 'scores' })}
        >
          <ChartNoAxesColumn size={16} />
          成绩与比较
        </button>
        {local && (
          <>
            <button
              className="ghost"
              disabled={busy}
              aria-pressed={desk?.page === 'local' && desk.section === 'workshop'}
              onClick={() => open({ page: 'local', section: 'workshop' })}
            >
              <PenTool size={16} />
              题目工坊
            </button>
            <button
              className="ghost"
              disabled={busy}
              aria-pressed={desk?.page === 'local' && desk.section === 'admission'}
              onClick={() => open({ page: 'local', section: 'admission' })}
            >
              <BookCheck size={16} />
              成绩收录
            </button>
            <button
              className="ghost"
              disabled={busy}
              onClick={() => location.assign('/?special=1')}
            >
              <PanelsTopLeft size={16} />
              专项评测
            </button>
          </>
        )}
      </div>
    ),
    history: experiments.runs.map((r) => {
      const active = desk?.page === 'run' && r.id === desk.id
      return {
        id: r.id,
        updated: r.updated,
        keywords: [r.title, r.profile.model, ...r.questions.flatMap((q) => [q.id, q.title])],
        node: (
          <div className={'wh-history-item' + (active ? ' active' : '')}>
            <button
              className="wh-record wh-batch-record"
              title={r.title + ' · ' + r.profile.model}
              aria-current={active ? 'true' : undefined}
              disabled={busy}
              onClick={() => open({ page: 'run', id: r.id })}
            >
              <ClipboardList size={15} />
              <span>{r.title}</span>
              <small>
                {progress.get(r.id)?.size ?? 0}/{r.questions.length}
              </small>
            </button>
          </div>
        ),
      }
    }),
    beforeSettings: local && (
      <>
        <button
          className="ghost"
          disabled={busy}
          aria-pressed={desk?.page === 'local' && desk.section === 'connections'}
          onClick={() => open({ page: 'local', section: 'connections' })}
        >
          <Plug size={16} />
          模型连接
        </button>
        <button className="ghost" disabled={busy} onClick={() => controls.openSettings('presets')}>
          <Library size={16} />
          配置库
        </button>
      </>
    ),
    afterSettings: (local || manage) && (
      <button
        className="ghost"
        disabled={busy}
        onClick={() => (local ? open({ page: 'local', section: 'system' }) : manage?.())}
      >
        {local ? <SlidersHorizontal size={16} /> : <Database size={16} />}
        {local ? '系统与数据' : '数据管理'}
      </button>
    ),
  }
}
