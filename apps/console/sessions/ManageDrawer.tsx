import { useState, type SubmitEvent } from 'react'
import { Database, FolderPlus, Plus, X } from 'lucide-react'
import { adminRequest } from './api'

export type ModelInfo = { id: string; name: string }
export type BenchmarkInfo = {
  id: string
  title: string
  scoring: string
  topic: string
  category: string
}

export function ManageDrawer({
  tab,
  models,
  benchmarks,
  close,
  reloadMeta,
  notify,
}: {
  tab: 'models' | 'benchmark'
  models: ModelInfo[]
  benchmarks: BenchmarkInfo[]
  close: () => void
  reloadMeta: () => void
  notify: (info: string) => void
}) {
  const [mId, setMId] = useState('')
  const [mName, setMName] = useState('')
  const [bId, setBId] = useState('')
  const [bTitle, setBTitle] = useState('')
  const [bDesc, setBDesc] = useState('')
  const [bKind, setBKind] = useState<'metrics' | 'html' | 'exact'>('metrics')
  const [bTopic, setBTopic] = useState('agent')
  const [bCategory, setBCategory] = useState<'formal' | 'fun'>('formal')
  const [busy, setBusy] = useState(false)

  async function addModel(e: SubmitEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      await adminRequest('/models', { id: mId.trim(), name: mName.trim() || mId.trim() })
      setMId('')
      setMName('')
      reloadMeta()
      notify('已注册模型到 content/models/')
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function addBenchmark(e: SubmitEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const res = await (
        await adminRequest('/benchmarks', {
          id: bId.trim(),
          title: bTitle.trim(),
          description: bDesc.trim() || undefined,
          kind: bKind,
          topic: bTopic,
          category: bCategory,
        })
      ).json()
      setBId('')
      setBTitle('')
      setBDesc('')
      reloadMeta()
      notify(`已创建评测脚手架 ${res.folder}`)
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel lm-drawer">
      <div className="am-line">
        <h2>
          {tab === 'models' ? <Database /> : <FolderPlus />}
          {tab === 'models' ? '模型注册表（content/models/）' : '新建评测脚手架'}
        </h2>
        <button className="am-square" onClick={close} aria-label="关闭面板">
          <X />
        </button>
      </div>
      {tab === 'models' ? (
        <div className="lm-stage">
          <form className="lm-inline-form" onSubmit={addModel}>
            <input
              required
              placeholder="模型 ID（如 claude-4-5-sonnet）"
              pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
              title="模型 ID 由小写字母和数字组成，可用中划线分隔"
              maxLength={100}
              value={mId}
              onChange={(e) => setMId(e.target.value)}
            />
            <input
              required
              placeholder="展示名称（如 Claude 4.5 Sonnet）"
              value={mName}
              onChange={(e) => setMName(e.target.value)}
            />
            <button className="am-primary" disabled={busy}>
              <Plus />
              注册模型
            </button>
          </form>
          <div className="lm-chips lm-model-list">
            {models.map((m) => (
              <span key={m.id}>
                <b>{m.name}</b> <code>{m.id}</code>
              </span>
            ))}
          </div>
        </div>
      ) : (
        <div className="lm-stage">
          <form className="lm-pub-form" onSubmit={addBenchmark}>
            <div className="lm-pub-grid">
              <label>
                评测 ID（英文 slug）
                <input
                  required
                  placeholder="如 my-agent-bench"
                  pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                  title="评测 ID 由小写字母和数字组成，可用中划线分隔"
                  maxLength={100}
                  value={bId}
                  onChange={(e) => setBId(e.target.value)}
                />
              </label>
              <label>
                展示标题
                <input
                  required
                  placeholder="如 智能体调度测试"
                  value={bTitle}
                  onChange={(e) => setBTitle(e.target.value)}
                />
              </label>
              <label>
                评分 / 展示模式
                <select value={bKind} onChange={(e) => setBKind(e.target.value as typeof bKind)}>
                  <option value="metrics">通用指标表（metrics，免写前端组件）</option>
                  <option value="html">单文件 HTML 作品展示（html）</option>
                  <option value="exact">固定题库精确匹配（exact）</option>
                </select>
              </label>
              <label>
                主题分类
                <select value={bTopic} onChange={(e) => setBTopic(e.target.value)}>
                  <option value="agent">智能体编程 (agent)</option>
                  <option value="induction">归纳推理 (induction)</option>
                  <option value="spatial">空间智能 (spatial)</option>
                </select>
              </label>
              <label>
                榜单类型
                <select
                  value={bCategory}
                  onChange={(e) => setBCategory(e.target.value as 'formal' | 'fun')}
                >
                  <option value="formal">正式基准（formal）</option>
                  <option value="fun">趣味 / 作品（fun）</option>
                </select>
              </label>
              <label>
                简介（可选）
                <input
                  placeholder="一句话说明评测目标"
                  value={bDesc}
                  onChange={(e) => setBDesc(e.target.value)}
                />
              </label>
            </div>
            <button className="am-primary" disabled={busy}>
              <FolderPlus />
              {busy ? '生成中…' : '创建评测并重建数据'}
            </button>
          </form>
          <div className="lm-chips lm-model-list">
            {benchmarks.map((b) => (
              <span key={b.id}>
                <b>{b.title}</b> <code>{b.id}</code> ({b.scoring})
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
