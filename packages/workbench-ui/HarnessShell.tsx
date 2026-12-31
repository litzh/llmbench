import { Suspense, useEffect, useState, type ReactNode } from 'react'
import { ArrowRight, PanelLeft } from 'lucide-react'
import { AgentWorkspace, type AgentHost } from 'web-harness/ui'
import { Dialog } from 'web-harness/ui/Dialog'
import ExperimentDesk, { type DeskView } from './ExperimentDesk.tsx'
import { useBatchProgress, workbenchSidebar } from './WorkbenchNavigation.tsx'
import type { Experiments } from './experimentTypes.ts'
import { useWorkbench } from './workbenchHost.ts'

const batchKey = 'llmbench-experiment-current-v1'

export function HarnessShell({
  host,
  experiments,
  backup,
}: {
  host: AgentHost
  experiments: Experiments
  backup?: (onImport: () => void) => ReactNode
}) {
  const local = useWorkbench()
  const [desk, setDesk] = useState<DeskView>()
  const [showBackup, setShowBackup] = useState(false)
  const progress = useBatchProgress(experiments)

  // 先与服务端渲染的初始页面保持一致，挂载后再恢复标签页中的批次。
  useEffect(() => {
    if (new URLSearchParams(location.search).has('bank')) {
      setDesk({ page: 'bank' })
      return
    }
    try {
      const id = sessionStorage.getItem(batchKey)
      if (id) setDesk({ page: 'run', id })
    } catch {}
  }, [])

  function navigate(view?: DeskView) {
    if (
      desk?.page === 'local' &&
      desk.section === 'workshop' &&
      !(view?.page === 'local' && view.section === 'workshop') &&
      local &&
      !local.canLeave()
    )
      return false
    setDesk(view)
    if (view?.page !== 'bank' && new URLSearchParams(location.search).has('bank')) {
      const url = new URL(location.href)
      url.searchParams.delete('bank')
      history.replaceState(history.state, '', url)
    }
    try {
      if (view?.page === 'run') sessionStorage.setItem(batchKey, view.id)
      else sessionStorage.removeItem(batchKey)
    } catch {}
  }

  return (
    <AgentWorkspace
      host={host}
      busy={experiments.busy}
      onActivate={() => navigate()}
      render={(controls) => {
        function show(view?: DeskView) {
          if (navigate(view) !== false) controls.dismiss()
        }
        return {
          taskAction: { label: '从题库新建测试', open: () => show({ page: 'bank' }) },
          sidebar: (close) =>
            workbenchSidebar({
              desk,
              local,
              controls,
              experiments,
              progress,
              open(view) {
                close()
                show(view)
              },
              manage: backup
                ? () => {
                    close()
                    controls.dismiss()
                    setShowBackup(true)
                  }
                : undefined,
            }),
          page: desk && (
            <>
              {desk.page === 'local' && local && (
                <section className="wh-main lc-module">
                  <div className="wh-chat-head">
                    <button
                      className="square ghost"
                      aria-label="展开或收起对话列表"
                      onClick={controls.toggleSidebar}
                    >
                      <PanelLeft size={17} />
                    </button>
                    <h1>
                      {
                        {
                          system: '系统与数据',
                          matrix: '测试任务',
                          connections: '模型连接',
                          workshop: '题目工坊',
                          admission: '成绩收录',
                        }[desk.section]
                      }
                    </h1>
                    <button className="ghost compact" onClick={() => show()}>
                      回到对话 <ArrowRight size={15} />
                    </button>
                  </div>
                  <Suspense key={desk.section} fallback={<p className="wh-muted">正在加载…</p>}>
                    {local.render(desk, (id) => show({ page: 'run', id }))}
                  </Suspense>
                </section>
              )}
              {desk.page !== 'local' && (
                <ExperimentDesk
                  ex={experiments}
                  view={desk}
                  navigate={show}
                  toggleSidebar={controls.toggleSidebar}
                />
              )}
            </>
          ),
          dialog: showBackup && backup && (
            <Dialog title="数据管理" kind="wide" close={() => setShowBackup(false)}>
              {backup(controls.reload)}
            </Dialog>
          ),
        }
      }}
    />
  )
}
