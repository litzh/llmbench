import {
  presetForTier,
  harnessConfigSchema,
  type HarnessRunRecord,
  isAgentSession as isChat,
} from '../../../packages/engine/harness/index.ts'
import { profiles } from './connections'
import { connectionDraft } from '../components/harness/HarnessConnection'
import type { ChatSetup } from '../components/harness/ChatSettings'

// Connection bindings are local to this browser. They never travel in a run export.
export type SavedSetup = Omit<ChatSetup, 'draft'> & { draft: Omit<ChatSetup['draft'], 'key'> }
const key = 'llmbench-harness-default-v3'

export { isChat }

export function publicSetup({
  draft,
  config,
  scenarioId,
  systemPrompt,
  mode,
  unsupported,
}: ChatSetup): SavedSetup {
  const { profile, base, options } = draft
  const saved = {
    draft: { profile, base, options },
    config,
    scenarioId,
    systemPrompt,
    mode,
    unsupported,
  }
  if (
    draft.key &&
    [
      base,
      profile,
      options.model,
      options.effort,
      systemPrompt,
      ...config.context.pinnedKeys,
      ...Object.keys(config.limits.toolLimits ?? {}),
    ].some((s) => s?.includes(draft.key))
  ) {
    throw new Error('密钥只可填写在 API Key 栏。')
  }
  return saved
}

export function restoreSetup(saved: SavedSetup): ChatSetup {
  const { base, profile } = saved.draft
  const matching = profiles().find((p) => p.name === profile && p.base === base)
  return {
    ...saved,
    draft: { ...saved.draft, profile: matching?.name ?? '', key: matching?.apiKey ?? '' },
  }
}

export function saveDefaults(setup: ChatSetup) {
  localStorage.setItem(key, JSON.stringify(publicSetup({ ...setup, scenarioId: '', mode: 'live' })))
}

export function blankSetup(): ChatSetup {
  return {
    config: presetForTier('L4'),
    draft: connectionDraft(),
    scenarioId: '',
    systemPrompt: '',
    mode: 'live',
  }
}

export function defaultsForChat(): ChatSetup {
  try {
    const raw = localStorage.getItem(key)
    if (raw) {
      const saved: SavedSetup = JSON.parse(raw)
      return restoreSetup({ ...saved, config: harnessConfigSchema.parse(saved.config) })
    }
  } catch {
    /* Session-only settings are available without localStorage. */
  }
  return blankSetup()
}

export function setupFromRecord(record: HarnessRunRecord): ChatSetup {
  const draft = connectionDraft()
  if (isChat(record)) draft.options = record.chat.messages.at(-1)?.options ?? draft.options
  else if (record.mode === 'live')
    draft.options = {
      ...draft.options,
      api: record.api,
      model: record.model,
      effort: record.effort,
    }
  return {
    config: record.config ?? presetForTier('L4'),
    draft,
    mode: record.mode,
    scenarioId: isChat(record) ? '' : record.scenarioId,
    systemPrompt: isChat(record) ? record.chat.systemPrompt : (record.systemPrompt ?? ''),
  }
}
