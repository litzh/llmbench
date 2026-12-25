import {
  configFromManifest,
  harnessBudgetsSchema,
  harnessConfigSchema,
  type HarnessConfig,
  type HarnessRunRecord,
} from '../../../packages/engine/harness/index.ts'

export interface HarnessPreset {
  name: string
  config: HarnessConfig
}

export interface SavedHarnessConfig extends HarnessPreset {
  id: string
  version: 1
  createdAt: number
  updatedAt: number
}

export function localPreset(
  preset: HarnessPreset,
  previous?: SavedHarnessConfig,
): SavedHarnessConfig {
  const now = Date.now()
  return {
    ...preset,
    id: previous?.id ?? crypto.randomUUID(),
    version: 1,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
  }
}

export interface ConfigurationSource extends HarnessPreset {
  source: 'tier' | 'builtin' | 'saved' | 'history' | 'import'
}

export const presetStorageKey = 'llmbench-harness-presets-v1'

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function validatePreset(name: unknown, value: unknown, key = ''): HarnessPreset {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 80)
    throw new Error('配置名称需要 1 至 80 个字符。')
  if (
    object(value) &&
    object(value.limits) &&
    Object.keys(value.limits).some((k) => !Object.hasOwn(harnessBudgetsSchema.shape, k))
  )
    throw new Error('预算包含未知字段。')
  const parsed = harnessConfigSchema.safeParse(value)
  if (!parsed.success) {
    const errors = parsed.error.issues.map((issue) =>
      [issue.path.join('.'), issue.message].filter(Boolean).join(' '),
    )
    throw new Error('Harness 配置无效。' + errors.join('。'))
  }
  const config = parsed.data
  if (
    key &&
    [name, ...config.context.pinnedKeys, ...Object.keys(config.limits.toolLimits ?? {})].some((s) =>
      s.includes(key),
    )
  )
    throw new Error('密钥不能用于配置名称、记忆键或工具名。')
  return { name: name.trim(), config }
}

export function presetFromRun(run: HarnessRunRecord): HarnessPreset {
  const config = run.config ?? configFromManifest(run.manifest, run.budgets)
  return validatePreset(('历史 · ' + run.name).slice(0, 80), config)
}

export function exportPreset(preset: HarnessPreset): Uint8Array {
  const data = { kind: 'harness-config', version: 1, name: preset.name, config: preset.config }
  return new TextEncoder().encode(JSON.stringify(data, null, 2))
}

export async function importPreset(file: File, key: string): Promise<HarnessPreset> {
  if (file.size > 1024 * 1024) throw new Error('单个配置文件不能超过 1 MiB。')
  const value: unknown = JSON.parse(await file.text())
  if (object(value) && 'config' in value) {
    if (
      value.kind !== 'harness-config' ||
      value.version !== 1 ||
      Object.keys(value).some((k) => !['kind', 'version', 'name', 'config'].includes(k))
    )
      throw new Error('请选择受支持的 Harness 配置文件，不能包含连接或运行记录。')
    return validatePreset(value.name, value.config, key)
  }
  return validatePreset(file.name.replace(/\.json$/i, ''), value, key)
}

export function readPresets(): SavedHarnessConfig[] {
  const entries: unknown = JSON.parse(localStorage.getItem(presetStorageKey) ?? '[]')
  if (!Array.isArray(entries)) throw new Error('无法读取本机配置。')
  return entries.map((item) => {
    const preset = validatePreset(item.name, item.config)
    if (item.version == null) return localPreset(preset)
    const { id, version, createdAt, updatedAt } = item
    if (
      version !== 1 ||
      typeof id !== 'string' ||
      !Number.isSafeInteger(createdAt) ||
      !Number.isSafeInteger(updatedAt)
    )
      throw new Error('本机配置的版本或时间信息无效。')
    return { ...preset, id, version, createdAt, updatedAt }
  })
}

export function writePresets(entries: SavedHarnessConfig[]) {
  try {
    localStorage.setItem(presetStorageKey, JSON.stringify(entries))
  } catch {
    throw new Error('本机配置写入失败，请检查站点权限或存储空间。')
  }
}
