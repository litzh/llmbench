import { useEffect, useState } from 'react'
import { ArrowRight, BookOpen, ChevronRight, Plus } from 'lucide-react'
import { AgentContext } from 'web-harness/ui/agentHost'
import { useBrowserHost } from 'web-harness/ui/browser'
import ExperimentDesk, { type DeskView } from '@llmbench/workbench-ui/ExperimentDesk'
import { useExperiments } from '@llmbench/workbench-ui/experiments'
import { base, type Benchmark } from '../../lib/data'
import type { Library } from '../../lib/local'
import { benchmarkLink, questionLink, resolveSelection } from '../../lib/questionLinks'
import { Intro } from '../ui'
import { Lab, type Start } from '../Experiments'
import { BatchList, SessionHistory } from './History'
import Settings from './Settings'
import LocalComparison from './LocalComparison'
import BackupPanel from './BackupPanel'
import './practice.css'

type Props = {
  page: 'questions' | 'lab'
  list: Benchmark[]
  lib: Library
  start: Start
}
const tabs = [
  ['records', '试验记录'],
  ['compare', '成绩对比'],
  ['settings', 'Harness 配置'],
  ['backup', '导入与备份'],
] as const
function labUrl(tab = 'records') {
  return base + 'lab/' + (tab === 'records' ? '' : '?tab=' + tab)
}

function updateSelection(ids: string[], page: DeskView['page']) {
  if (page !== 'bank' && page !== 'plan') return
  const url = new URL(location.href)
  if (!url.searchParams.has('bank')) url.searchParams.set('bank', 'all')
  if (ids.length) url.searchParams.set('pick', ids.join(','))
  else url.searchParams.delete('pick')
  if (ids.length && page === 'bank') url.searchParams.set('edit', '1')
  else url.searchParams.delete('edit')
  history.replaceState(history.state, '', url)
}

export default function Practice({ page, list, lib, start }: Props) {
  const host = useBrowserHost()
  const ex = useExperiments()
  const [params, setParams] = useState<URLSearchParams>()
  const [view, setView] = useState<DeskView>()
  const [initialIds, select] = useState<string[]>([])
  const [warning, warn] = useState('')
  useEffect(() => {
    const query = new URLSearchParams(location.search)
    const id = query.get('batch')
    const mode = query.get('mode')
    if (id) setView({ page: 'run', id })
    else if (query.get('tab') === 'compare')
      setView({
        page: 'scores',
        ids: query.get('scope')?.split(','),
        mode: mode === 'live' || mode === 'manual' || mode === 'demo' ? mode : undefined,
      })
    else if ((page === 'questions' || query.has('bank')) && !query.get('pick'))
      setView({ page: 'bank' })
    setParams(query)
  }, [page])
  useEffect(() => {
    const pick = params?.get('pick')
    if ((page !== 'questions' && !params?.has('bank')) || view || !pick || !ex.catalog) return
    const ids = resolveSelection(ex.catalog, pick)
    if (!ids) warn('链接中的部分题目已不可用，请重新选择测试范围。')
    select(ids ?? [])
    setView({ page: ids && !params?.has('edit') ? 'plan' : 'bank' })
  }, [view, params, ex.catalog, page])

  useEffect(() => {
    if (!ex.busy) return
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault()
    }
    window.addEventListener('beforeunload', warnBeforeLeaving)
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving)
  }, [ex.busy])

  function navigate(next?: DeskView) {
    if (!next) return location.assign(page === 'lab' ? labUrl() : base)
    if (page === 'lab' && next.page === 'bank' && view?.page !== 'plan') {
      location.assign(questionLink('all'))
      return
    }
    const url = new URL(location.href)
    for (const name of ['tab', 'mode', 'scope', 'batch', 'edit', 'pick', 'type'])
      url.searchParams.delete(name)
    if (next.page === 'run') url.searchParams.set('batch', next.id)
    if (next.page === 'scores') {
      url.searchParams.set('tab', 'compare')
      if (next.ids?.length) url.searchParams.set('scope', next.ids.join(','))
      if (next.mode) url.searchParams.set('mode', next.mode)
    }
    history.replaceState(history.state, '', url)
    warn('')
    setParams(url.searchParams)
    setView(next)
    window.scrollTo(0, 0)
  }

  if (!params || (page === 'questions' && !view))
    return ex.error ? <p role="alert">{ex.error}</p> : <p role="status">正在载入题目和试验记录…</p>
  const tab = tabs.find(([key]) => key === params.get('tab'))?.[0] ?? 'records'
  const lab = page === 'lab'
  const desk = view && (
    <div className="bench-desk panel">
      <ExperimentDesk
        ex={{ ...ex, benchmarkLink }}
        view={view}
        navigate={navigate}
        initialIds={initialIds}
        onSelection={updateSelection}
      />
    </div>
  )
  return (
    <AgentContext.Provider value={host}>
      {lab ? (
        <>
          <Intro
            title="我的试验"
            desc="试验记录和配置保存在当前浏览器。导出备份后，可以在另一台设备上继续。"
          >
            <div className="actions">
              <a className="bench-action" href={questionLink('all')}>
                <BookOpen size={16} />
                浏览题库
              </a>
              <button className="primary" onClick={() => start()}>
                <Plus />
                新建试验
              </button>
            </div>
          </Intro>
          <div className="tabs lab-tabs" role="group" aria-label="我的试验">
            {tabs.map(([key, title]) => (
              <a
                key={key}
                href={labUrl(key)}
                className={key === tab ? 'on' : ''}
                aria-current={key === tab ? 'page' : undefined}
              >
                {title}
              </a>
            ))}
          </div>
          {!desk && ex.error && <p role="alert">{ex.error}</p>}
          {tab === 'settings' ? (
            <Settings />
          ) : tab === 'backup' ? (
            <BackupPanel
              lib={lib}
              store={host.sessions}
              experiments={ex}
              onImport={() => host.settings.remember()}
            />
          ) : tab === 'compare' ? (
            <>
              <div className="filters lab-compare">
                <a
                  className={params.get('type') === 'special' ? '' : 'active'}
                  href={labUrl('compare')}
                >
                  题库成绩
                </a>
                <a
                  className={params.get('type') === 'special' ? 'active' : ''}
                  href={labUrl('compare') + '&type=special'}
                >
                  专项记录
                </a>
              </div>
              {params.get('type') === 'special' ? <LocalComparison lib={lib} list={list} /> : desk}
            </>
          ) : desk ? (
            <>
              {view?.page !== 'scores' && (
                <a className="lab-back" href={labUrl()}>
                  返回试验记录
                </a>
              )}
              {desk}
            </>
          ) : (
            <>
              <BatchList ex={ex} open={(id) => navigate({ page: 'run', id })} />
              <Lab list={list} lib={lib} />
              <SessionHistory />
            </>
          )}
        </>
      ) : (
        <>
          <div className="crumb bench-path">
            <a href={base}>评测</a>
            <ChevronRight />
            {view?.page === 'bank' ? (
              '题库'
            ) : (
              <a href={questionLink(params.get('bank') ?? 'all')}>题库</a>
            )}
            <a className="push" href={labUrl()}>
              查看试验记录 <ArrowRight size={15} />
            </a>
          </div>
          {warning && <p role="alert">{warning}</p>}
          {desk}
        </>
      )}
    </AgentContext.Provider>
  )
}
