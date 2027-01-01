import { useEffect, useState } from 'react'
import { BookMarked, Cpu, SlidersHorizontal, RotateCcw, Trash2 } from 'lucide-react'
import { inferPreset } from 'web-harness'
import { useAgentHost } from 'web-harness/ui/agentHost'
import ChatSettings, { type SettingsTab, type ChatSetup } from 'web-harness/ui/ChatSettings'
import { blankSetup, publicSetup } from 'web-harness/ui/chatSetup'
import { connectionDraft } from 'web-harness/ui/HarnessConnection'
import { modelOptions, profiles, writeProfiles, type Profile } from 'web-harness/ui/connections'
import { questionLink } from '../../lib/questionLinks'

export default function Settings() {
  const { settings, connections } = useAgentHost()
  const [setup, setSetup] = useState(settings.defaults)
  const [tab, edit] = useState<SettingsTab>()
  const [presets, setPresets] = useState(settings.readPresets)
  const [saved, setSaved] = useState(profiles)
  const [message, tell] = useState('')
  const [name, rename] = useState('')
  const [error, fail] = useState('')
  const { draft, config, systemPrompt } = setup
  const tier = inferPreset(config)
  useEffect(() => {
    const off = settings.onConnectionChange?.(() => {
      setSaved(profiles())
      setSetup(settings.defaults())
      edit(undefined)
      tell('其他页面已更新连接列表。')
    })
    const stop = settings.onPresetChange?.(() => setPresets(settings.readPresets()))
    return () => {
      off?.()
      stop?.()
    }
  }, [settings])
  function close() {
    edit(undefined)
    setPresets(settings.readPresets())
  }
  async function save(next: ChatSetup) {
    await settings.saveDefaults(publicSetup(next))
    setSetup(settings.defaults())
    tell('已更新题库测试默认配置。')
    fail('')
    close()
  }
  function apply(next: ChatSetup) {
    void save(next).catch((e) => fail(e.message))
  }
  function changeConnections(next: Profile[], update: ChatSetup | undefined, notice: string) {
    try {
      writeProfiles(next)
      setSaved(next)
      setSetup(settings.defaults())
      if (update) apply(update)
      tell(notice)
      fail('')
      rename('')
    } catch (e) {
      fail((e as Error).message)
    }
  }
  function addConnection() {
    const label = name.trim()
    try {
      if (!label || saved.some((p) => p.name === label)) throw Error('请填写一个未使用的连接名称。')
      const valid = connections.connection(draft.base, draft.key, draft.options, [label], false)
      const profile = { name: label, base: valid.base, options: modelOptions(valid.options) }
      changeConnections([profile, ...saved], undefined, '已保存连接预设，不含 API Key。')
    } catch (e) {
      fail((e as Error).message)
    }
  }
  return (
    <div className="lab-config">
      <section className="panel lab-box">
        <div className="row">
          <h2>题库测试默认配置</h2>
          <button
            className="ghost compact push"
            onClick={() => {
              if (confirm('恢复默认配置？保留已保存的预设和试验记录。')) apply(blankSetup())
            }}
          >
            <RotateCcw size={15} />
            恢复默认
          </button>
        </div>
        <p>在设置中点击「应用设置」后，新建的题库测试会使用这些参数。单次测试仍可单独调整。</p>
        <div className="lab-setting-grid">
          {(
            [
              ['model', '模型与连接', draft.options.model || '未选择模型'],
              ['tools', '工具与上下文', tier === 'custom' ? '自定义' : tier],
              [
                'budget',
                '单题预算',
                config.limits.timeoutSeconds + ' 秒 · ' + config.limits.maxTurns + ' 轮',
              ],
              ['prompt', '系统提示词', systemPrompt || '内置规则'],
            ] as const
          ).map(([id, title, value]) => (
            <button key={id} onClick={() => edit(id)}>
              <span>{title}</span>
              <strong>{value}</strong>
            </button>
          ))}
        </div>
        <div className="actions">
          <button className="primary" onClick={() => edit('tools')}>
            <SlidersHorizontal size={16} />
            编辑默认配置
          </button>
          <a className="bench-action" href={questionLink('all')}>
            去选题
          </a>
        </div>
      </section>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      <section className="panel lab-box">
        <div className="row">
          <h2>Harness 配置库</h2>
          <button className="push compact" onClick={() => edit('presets')}>
            <BookMarked size={15} />
            管理配置库
          </button>
        </div>
        <p>保存、导入或导出工具、上下文和预算预设。配置文件不包含连接和密钥。</p>
        {presets.map((p) => (
          <div className="row lab-config-row" key={p.id}>
            <strong>{p.name}</strong>
            <small>
              {inferPreset(p.config)} · {p.config.limits.timeoutSeconds} 秒 ·{' '}
              {p.config.limits.maxTurns} 轮
            </small>
            <button className="compact push" onClick={() => apply({ ...setup, config: p.config })}>
              设为默认
            </button>
          </div>
        ))}
      </section>
      <section className="panel lab-box">
        <div className="row">
          <h2>本地模型连接</h2>
          <button className="compact push" onClick={() => edit('model')}>
            <Cpu size={15} />
            设置模型连接
          </button>
        </div>
        <p>默认配置不会保存临时密钥。已有的连接预设与专项评测共用，可在这里切换或删除。</p>
        {!!draft.options.model && !!draft.base && (
          <div className="actions">
            <input
              aria-label="新连接名称"
              value={name}
              maxLength={80}
              onChange={(e) => rename(e.target.value)}
              placeholder="连接预设名称"
            />
            <button disabled={!name.trim()} onClick={addConnection}>
              另存当前连接
            </button>
          </div>
        )}
        {saved.map((p) => (
          <div key={p.name} className="row lab-config-row">
            <strong>{p.name}</strong>
            <small>
              {p.options.model} · {p.apiKey ? '本机已记住密钥' : '不含密钥'}
            </small>
            <button
              className="compact push"
              onClick={() => apply({ ...setup, draft: connectionDraft(p), unsupported: undefined })}
            >
              使用此连接
            </button>
            <button
              aria-label={'删除连接 ' + p.name}
              className="square ghost danger"
              onClick={() => {
                if (confirm('删除连接「' + p.name + '」及其保存的密钥？'))
                  changeConnections(
                    saved.filter((x) => x.name !== p.name),
                    draft.profile === p.name
                      ? { ...setup, draft: connectionDraft(), unsupported: undefined }
                      : undefined,
                    '已删除连接。',
                  )
              }}
            >
              <Trash2 size={16} />
            </button>
          </div>
        ))}
      </section>
      {tab && (
        <ChatSettings
          testing
          value={setup}
          started={false}
          initialTab={tab}
          onClose={close}
          onApply={save}
        />
      )}
    </div>
  )
}
