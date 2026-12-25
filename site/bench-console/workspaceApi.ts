import { useEffect, useRef, useState, useCallback } from 'react'
import type { WorkbenchState } from '../../packages/engine/local/workbench'
import type { HarnessRunRecord } from '../../packages/engine/harness/types'
import type { SavedSetup } from '../src/lib/chatSetup'

export const errorText = (e: unknown) => (e instanceof Error ? e.message : '请求失败')
export function logout() {
  sessionStorage.removeItem('bench-console')
  location.assign('/')
}
export async function request(path: string, payload?: unknown, signal?: AbortSignal) {
  const watch = path === 'core/events'
  const res = await fetch('/admin/workspace/' + path, {
    method: watch ? 'GET' : 'POST',
    headers: {
      Authorization: 'Bearer ' + sessionStorage.getItem('bench-console'),
      'Content-Type': payload instanceof File ? 'application/zip' : 'application/json',
    },
    body: watch ? undefined : payload instanceof File ? payload : JSON.stringify(payload ?? {}),
    signal,
  })
  if (!res.ok) throw Error((await res.json().catch(() => ({}))).error ?? 'HTTP ' + res.status)
  return res
}
export const service =
  (scope: string) =>
  async <T>(action: string, payload?: unknown): Promise<T> =>
    (await request(scope + '/' + action, payload)).json()
export const core = service('core')
export const readRecord = (id: string) =>
  core<{ record?: HarnessRunRecord; setup?: SavedSetup; error?: string }>('record', { id })
type Event = { revision: number; deltas: Array<{ id: string; text: string }> }

export function useWorkspace() {
  const [state, setState] = useState<WorkbenchState>()
  const [error, setError] = useState('')
  const [streams, setStreams] = useState<Event['deltas']>([])
  const latest = useRef(-1)
  const generation = useRef(0)
  const refresh = useCallback(async () => {
    const token = generation.current
    const next = await core<WorkbenchState>('state')
    if (token === generation.current && next.revision >= latest.current) {
      latest.current = next.revision
      setState(next)
      setError('')
    }
    return next
  }, [])
  useEffect(() => {
    const life = new AbortController()
    const signal = life.signal
    async function watch() {
      while (!signal.aborted) {
        const attempt = new AbortController()
        try {
          generation.current++
          latest.current = -1
          await refresh()
          const reader = (
            await request('core/events', undefined, AbortSignal.any([signal, attempt.signal]))
          )
            .body!.pipeThrough(new TextDecoderStream())
            .getReader()
          let buffer = ''
          for (;;) {
            const { done, value } = await reader.read()
            if (done) throw Error('本地服务连接断开')
            buffer += value
            const lines = buffer.split('\n')
            buffer = lines.pop()!
            if (!lines.length) continue
            const event: Event = JSON.parse(lines.at(-1)!)
            setStreams(event.deltas)
            if (event.revision > latest.current) await refresh()
          }
        } catch (e) {
          attempt.abort()
          if (signal.aborted) return
          setError(errorText(e))
          await new Promise((r) => setTimeout(r, 2000))
        }
      }
    }
    void watch()
    return () => {
      life.abort()
      generation.current++
    }
  }, [refresh])
  return { state, refresh, error, streams }
}
