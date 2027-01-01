import type { PlayLimit } from '@llmbench/poker/challenge'
import { useEffect, useRef, useState } from 'react'
import { Play, Radio } from 'lucide-react'
import HarnessConnection, {
  checkHarnessConnection,
  connectionDraft,
} from 'web-harness/ui/HarnessConnection'
import { connection, profileStorage, profiles } from 'web-harness/ui/connections'
import { Dialog } from '../ui'
import type { ChallengeRecord } from '../../lib/pokerChallenge'

export type PokerConnection = ReturnType<typeof connection>

export default function ChallengeConnection({
  title,
  resume,
  close,
  start,
}: {
  title: string
  resume?: ChallengeRecord
  close: () => void
  start: (conn: PokerConnection, limit: PlayLimit, signal: AbortSignal) => Promise<void>
}) {
  const [saved, setSaved] = useState(profiles)
  const [draft, setDraft] = useState(() => ({
    ...connectionDraft(),
    ...(resume ? { options: resume.config } : {}),
  }))
  const [limit, setLimit] = useState(240)
  const [continuous, keepPlaying] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const checking = useRef<AbortController | null>(null)
  useEffect(() => {
    function reset(e: StorageEvent) {
      if (e.key && e.key !== profileStorage) return
      setSaved(profiles())
      setDraft(connectionDraft())
      checking.current?.abort()
      setNotice('其他页面已修改预设，请重新选择连接。')
    }
    window.addEventListener('storage', reset)
    return () => {
      window.removeEventListener('storage', reset)
      checking.current?.abort()
    }
  }, [])
  async function validate(probe: boolean) {
    if (busy) return
    setError('')
    setNotice('')
    setBusy(true)
    const controller = new AbortController()
    checking.current = controller
    try {
      const conn = connection(draft.base, draft.key, draft.options, [])
      if (probe) setNotice(await checkHarnessConnection(conn, true, controller.signal))
      else await start(conn, continuous ? 'until-win' : limit, controller.signal)
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '连接失败')
    } finally {
      setBusy(false)
      checking.current = null
    }
  }
  return (
    <Dialog
      title={(resume ? '继续挑战' : '模型测试') + ' · ' + title}
      kind="wide pc-dialog"
      close={close}
    >
      <form
        className="pc-setup"
        onSubmit={(e) => {
          e.preventDefault()
          void validate(false)
        }}
      >
        <p>
          {resume
            ? '请使用原服务地址和模型配置，续跑会保留牌局、次数与笔记。'
            : '相同服务和模型配置会自动接续已有进度。'}{' '}
          模型需要支持工具调用。
        </p>
        <HarnessConnection
          draft={draft}
          savedProfiles={saved}
          onChange={(v) => {
            setDraft(v)
            setError('')
            setNotice('')
          }}
          disabled={busy}
        />
        <div className="pc-limit">
          <label>
            本次请求上限
            <input
              type="number"
              min={2}
              required
              step={1}
              value={Number.isNaN(limit) ? '' : limit}
              onChange={(e) => setLimit(e.target.valueAsNumber)}
              disabled={busy || continuous}
            />
          </label>
          <div>
            <label className="pc-continuous">
              <input
                type="checkbox"
                checked={continuous}
                onChange={(e) => keepPlaying(e.target.checked)}
                disabled={busy}
              />
              持续到通关
            </label>
            <p>
              {continuous
                ? '不设总请求上限，会持续调用模型并产生费用，直到通关、发生错误或手动暂停。'
                : '每段最多 120 轮，自动接续到通关或用完额度。每轮最多 4 个工具调用。'}{' '}
              暂停后可继续，开新局才计次。
            </p>
          </div>
        </div>
        <small>
          请求由浏览器直连模型服务，可能产生费用。检测连接会发送最多 2
          次额外请求。密钥不会写入挑战记录。
        </small>
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        <div className="actions">
          <button type="button" disabled={busy} onClick={() => void validate(true)}>
            <Radio />
            检测连接
          </button>
          <button className="primary" disabled={busy}>
            <Play />
            {resume ? '确认续跑' : '开始测试'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
