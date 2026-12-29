import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Database, FileKey2, FolderPlus, LogOut, Monitor, Rocket, ShieldCheck } from 'lucide-react'
import type { SessionView } from '@llmbench/local/store'
import { adminRequest, keyName, request } from './sessions/api'
import type { BenchmarkInfo, ModelInfo } from './sessions/ManageDrawer'
import type { Setup } from './sessions/ProjectPicker'
import { SessionConsole } from './sessions/SessionConsole'
import 'switch/ui/arena.css'
import './style.css'

document.body.classList.add('switch-arena')

function App() {
  const [setup, setSetup] = useState<Setup>()
  const [sessions, setSessions] = useState<SessionView[]>()
  const [models, setModels] = useState<ModelInfo[]>([])
  const [benchmarks, setBenchmarks] = useState<BenchmarkInfo[]>([])
  const [drawer, setDrawer] = useState<'models' | 'benchmark' | null>(null)
  const [metaError, setMetaError] = useState('')
  const [error, setError] = useState('')
  const [message, notify] = useState('')
  const token = sessionStorage.getItem(keyName) ?? ''
  const [nonce, refresh] = useState(0)
  const [metaNonce, reloadMeta] = useState(0)

  useEffect(() => {
    if (!token) return
    let live = true
    Promise.all([
      adminRequest('/projects').then((r) => r.json()),
      adminRequest('/models').then((r) => r.json()),
    ])
      .then(([proj, mods]) => {
        if (!live) return
        setSetup(proj)
        setModels(mods)
        setBenchmarks(proj.benchmarks)
        setMetaError('')
      })
      .catch((e) => {
        if (live) setMetaError((e as Error).message)
      })
    return () => {
      live = false
    }
  }, [token, metaNonce])

  useEffect(() => {
    if (!token) return
    let live = true
    let timer: number
    async function load() {
      try {
        const data: SessionView[] = await (await request()).json()
        if (live) {
          setSessions(data)
          setError('')
        }
      } catch (e) {
        if (live) setError((e as Error).message)
      }
      if (live) timer = window.setTimeout(load, 1800)
    }
    void load()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [token, nonce])

  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => notify(''), 3500)
    return () => clearTimeout(timer)
  }, [message])

  return (
    <>
      <header>
        <div className="shell top">
          <a className="brand" href="/">
            <span>
              <Rocket />
            </span>
            LLMBench <b>LOCAL</b>
          </a>
          <div className="am-local">
            {sessions ? (
              setup?.mode === 'docker' &&
              (!setup.capabilities?.docker || setup.capabilities.disabled.length > 0) ? (
                '部分项目停用'
              ) : setup?.mode === 'docker' ? (
                <>
                  <ShieldCheck />
                  Docker 隔离
                </>
              ) : (
                '本机模式'
              )
            ) : (
              <>
                <Monitor />
                本地控制台
              </>
            )}
          </div>
          {sessions && (
            <div className="lm-header-tools">
              <button className="am-secondary" onClick={() => location.assign('/')}>
                通用工作台
              </button>
              <button
                className="am-secondary"
                aria-pressed={drawer === 'models'}
                onClick={() => setDrawer(drawer === 'models' ? null : 'models')}
              >
                <Database />
                模型库
              </button>
              <button
                className="am-secondary"
                aria-pressed={drawer === 'benchmark'}
                onClick={() => setDrawer(drawer === 'benchmark' ? null : 'benchmark')}
              >
                <FolderPlus />
                新建评测
              </button>
              <button
                className="am-logout"
                onClick={() => {
                  sessionStorage.removeItem(keyName)
                  location.reload()
                }}
              >
                <LogOut />
                退出
              </button>
            </div>
          )}
        </div>
      </header>
      {sessions && !!setup?.capabilities?.disabled.length && (
        <p className="shell am-error">
          已停用 {setup.capabilities.disabled.join('、')}。
          {[...new Set(Object.values(setup.capabilities.reasons ?? {}))].join(' ')}
        </p>
      )}
      {sessions &&
        setup?.issues?.map((issue) => (
          <p key={issue} role="alert" className="shell am-error">
            已跳过 {issue}
          </p>
        ))}
      {(error || metaError) && (
        <p role="alert" className="shell am-error">
          {error || metaError}
        </p>
      )}
      {sessions && !setup ? (
        <section className="panel am-login">
          {metaError ? (
            <button onClick={() => reloadMeta((n) => n + 1)}>重新加载项目</button>
          ) : (
            '正在加载评测项目…'
          )}
        </section>
      ) : sessions && setup ? (
        <SessionConsole
          setup={setup}
          sessions={sessions}
          models={models}
          benchmarks={benchmarks}
          drawer={drawer}
          closeDrawer={() => setDrawer(null)}
          refresh={() => refresh((n) => n + 1)}
          reloadMeta={() => reloadMeta((n) => n + 1)}
          notify={notify}
        />
      ) : (
        <section className="panel am-login">
          <FileKey2 />
          <h1>登录本地控制台</h1>
          <p>选择本机服务生成的管理密钥文件。仅向参测 AI 提供各自的任务链接。</p>
          <code>runs/bench/admin.key</code>
          <label className="am-primary">
            选择密钥文件
            <input
              type="file"
              onChange={async (e) => {
                const file = e.target.files?.[0]
                if (file) {
                  const value = (await file.text()).trim()
                  if (!/^[a-f0-9]{64}$/.test(value)) return setError('请选择有效的 admin.key 文件')
                  sessionStorage.setItem(keyName, value)
                  location.reload()
                }
              }}
            />
          </label>
        </section>
      )}
      {message && (
        <div role="status" className="am-toast">
          {message}
        </div>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
