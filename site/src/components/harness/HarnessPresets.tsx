import { useWorkbench } from '../../lib/workbenchHost'
import { useEffect, useState } from 'react'
import { Copy, Download, Save, Trash2, Upload } from 'lucide-react'
import {
  computeHarnessFingerprint,
  experimentPresets,
  type HarnessConfig,
} from '../../../../packages/engine/harness/index.ts'
import { canonical } from '../../../../packages/engine/types.ts'
import {
  exportPreset,
  importPreset,
  localPreset,
  presetStorageKey,
  readPresets,
  validatePreset,
  writePresets,
  type ConfigurationSource,
  type HarnessPreset,
} from '../../lib/harnessPresets'

const fieldNames: Record<string, string> = {
  status: '状态查询',
  checkpoint: '暂存答案',
  memory: '键值记忆',
  facts: '事实账本',
  workspace: '虚拟工作区',
  javascript: 'JS 计算',
  contextControl: '主动管理上下文',
  mode: '交卷方式',
  recoverOnTimeout: '超时恢复',
  strategy: '历史策略',
  keepLastTurns: '最近轮次',
  memoryInjection: '记忆注入',
  pinnedKeys: '固定键',
  budgetFeedback: '预算反馈',
  maxInputBytes: '输入上限',
  maxTurns: '最大轮次',
  timeoutSeconds: '单题时限',
  maxToolCallsPerTurn: '每轮最多调用数',
  maxToolCalls: '工具总次数',
  maxConsecutiveErrors: '连续失败轮次',
  maxToolOutputBytes: '工具返回上限',
  maxTurnOutputBytes: '单轮返回上限',
  maxSummaryBytes: '摘要上限',
  memoryMaxKeys: '记忆键数',
  memoryMaxBytes: '记忆容量',
  sandboxMaxCalls: 'JS 调用次数',
  sandboxTimeoutMs: '单次 JS 时限',
  sandboxMemoryBytes: 'JS 内存',
  sandboxMaxOutputBytes: 'JS 输出',
  vfsMaxFiles: '工作区文件数',
  vfsMaxBytes: '工作区容量',
  toolLimits: '单工具限额',
}

function displayValue(value: unknown) {
  if (value === undefined) return '未设置'
  if (typeof value === 'boolean') return value ? '开' : '关'
  if (typeof value === 'object') return canonical(value)
  return String(value)
}

export function ConfigDiff({
  before,
  after,
  label,
}: {
  before: HarnessConfig
  after: HarnessConfig
  label: string
}) {
  const differences = []
  for (const section of ['capabilities', 'context', 'submission', 'limits'] as const) {
    const left: Record<string, unknown> = { ...before[section] }
    const right: Record<string, unknown> = { ...after[section] }
    for (const field of new Set([...Object.keys(left), ...Object.keys(right)])) {
      if (canonical(left[field]) === canonical(right[field])) continue
      differences.push(
        <li key={field}>
          <span title={section + '.' + field}>{fieldNames[field] ?? field}</span>
          <code>
            {displayValue(left[field])} → {displayValue(right[field])}
          </code>
        </li>,
      )
    }
  }
  return (
    <details className="wh-config-diff">
      <summary>
        {label} · {differences.length} 项差异
      </summary>
      {differences.length ? <ul>{differences}</ul> : <small className="wh-muted">配置相同</small>}
    </details>
  )
}

export function useFingerprint(config: HarnessConfig) {
  const [value, setValue] = useState('')
  useEffect(() => {
    let active = true
    setValue('')
    computeHarnessFingerprint(config).then(
      (hash) => {
        if (active) setValue(hash)
      },
      () => {
        if (active) setValue('配置无效')
      },
    )
    return () => {
      active = false
    }
  }, [config])
  return value
}

export default function HarnessPresets({
  config,
  baseline,
  onLoad,
  disabled,
  apiKey,
  download,
}: {
  config: HarnessConfig
  baseline: ConfigurationSource
  onLoad: (source: ConfigurationSource) => void
  disabled: boolean
  apiKey: string
  download: (name: string, bytes: Uint8Array, mime: string) => void
}) {
  const local = useWorkbench()
  const [items, setItems] = useState<HarnessPreset[]>([])
  const [name, setName] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [importing, setImporting] = useState(false)
  const update =
    baseline.source === 'saved' &&
    name.trim() === baseline.name &&
    items.some((p) => p.name === name.trim())
  useEffect(() => {
    setName(baseline.source === 'tier' || baseline.source === 'builtin' ? '' : baseline.name)
    setError('')
    setNotice(
      baseline.source === 'history'
        ? '已恢复为草稿，原运行记录保持不变。'
        : baseline.source === 'import'
          ? '已载入草稿。请检查配置，再保存到本机。'
          : '',
    )
  }, [baseline])

  useEffect(() => {
    if (local) {
      setItems(local.presets)
      return
    }
    function refresh(event?: StorageEvent) {
      if (event && event.key !== null && event.key !== presetStorageKey) return
      try {
        setItems(readPresets())
      } catch {
        setError('无法读取本机 Harness 配置库。')
      }
    }
    refresh()
    window.addEventListener('storage', refresh)
    return () => window.removeEventListener('storage', refresh)
  }, [local?.presets])

  function select(value: string) {
    const saved = value.startsWith('saved:')
    const item = saved
      ? items.find((p) => p.name === value.slice(6))
      : experimentPresets.find((p) => p.id === value)
    if (item) onLoad({ name: item.name, config: item.config, source: saved ? 'saved' : 'builtin' })
  }

  async function act(action: 'save' | 'copy' | 'delete' | 'export' | 'import', file?: File) {
    setNotice('')
    setError('')
    try {
      if (action === 'import') {
        if (!file) return
        setImporting(true)
        onLoad({ ...(await importPreset(file, apiKey)), source: 'import' })
        return
      }
      if (action === 'export') {
        const value = validatePreset(name.trim() || baseline.name, config, apiKey)
        download('harness-config.json', exportPreset(value), 'application/json')
        return
      }
      const entries = local?.presets ?? readPresets()
      const current = entries.find((p) => p.name === baseline.name)
      const editing = update && action !== 'copy'
      if (editing && (!current || canonical(current.config) !== canonical(baseline.config)))
        throw new Error('本机配置已变更。请重新载入，或另存为副本。')
      if (action === 'delete') {
        if (
          !editing ||
          !window.confirm('删除本机配置「' + baseline.name + '」？当前编辑内容仍保留。')
        )
          return
        const next = entries.filter((entry) => entry.name !== baseline.name)
        if (local) await local.savePresets(next)
        else writePresets(next)
        setItems(next)
        setNotice('已删除本机配置。')
        return
      }
      let target = name.trim()
      if (action === 'copy') {
        const prefix = (target || baseline.name).slice(0, 68) + ' 副本'
        target = prefix
        for (let i = 2; entries.some((p) => p.name === target); i++) target = prefix + ' ' + i
      }
      if (!editing && entries.some((p) => p.name === target))
        throw new Error('本机已有同名配置。请修改名称或保存副本。')
      const preset = localPreset(
        validatePreset(target, config, apiKey),
        editing ? current : undefined,
      )
      const next = [preset, ...entries.filter((entry) => entry.name !== target)]
      if (local) await local.savePresets(next)
      else writePresets(next)
      setItems(next)
      onLoad({ ...preset, source: 'saved' })
    } catch (e) {
      setError(
        e instanceof SyntaxError
          ? '无法解析 JSON 配置。'
          : e instanceof Error
            ? e.message
            : '配置操作失败。',
      )
    } finally {
      setImporting(false)
    }
  }

  return (
    <div className="wh-presets">
      <fieldset className="wh-connection" disabled={disabled || importing}>
        <select aria-label="加载 Harness 配置" value="" onChange={(e) => select(e.target.value)}>
          <option value="">加载实验预设或本机配置…</option>
          <optgroup label="实验预设">
            {experimentPresets.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="本机配置">
            {items.map((item) => (
              <option key={item.name} value={'saved:' + item.name}>
                {item.name}
              </option>
            ))}
          </optgroup>
        </select>
        <div className="wh-launch-row">
          <input
            className="wh-name-input"
            type="text"
            aria-label="Harness 配置名称"
            placeholder="为当前配置命名"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button type="button" onClick={() => act('save')} disabled={!name.trim()}>
            <Save size={14} /> {update ? '更新配置' : '保存配置'}
          </button>
        </div>
        <div className="wh-preset-actions">
          <button type="button" onClick={() => act('copy')}>
            <Copy size={14} />
            复制配置
          </button>
          <label className="wh-import">
            <Upload size={14} />
            导入配置
            <input
              type="file"
              accept=".json,application/json"
              aria-label="导入配置"
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                void act('import', file)
              }}
            />
          </label>
          <button type="button" onClick={() => act('export')}>
            <Download size={14} />
            导出配置
          </button>
          {update && (
            <button type="button" aria-label="删除配置" onClick={() => act('delete')}>
              <Trash2 size={14} />
            </button>
          )}
        </div>
      </fieldset>
      <ConfigDiff label={'对比 ' + baseline.name} before={baseline.config} after={config} />
      {notice && <small className="wh-muted">{notice}</small>}
      {error && (
        <div className="wh-alert bad" role="alert">
          {error}
        </div>
      )}
    </div>
  )
}
