import { useEffect, useState } from 'react'
import type { SessionView } from '@llmbench/local/store'

export const keyName = 'bench-console'

async function sendAdmin(
  path: string,
  body?: string | ArrayBuffer,
  contentType = 'application/json',
) {
  const res = await fetch('/admin' + path, {
    headers: {
      Authorization: 'Bearer ' + sessionStorage.getItem(keyName),
      ...(body !== undefined ? { 'Content-Type': contentType } : {}),
    },
    method: body !== undefined ? 'POST' : 'GET',
    body,
  })
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }))
    throw Error(body.error ?? `HTTP ${res.status}`)
  }
  return res
}

export function adminRequest(path: string, data?: object) {
  return sendAdmin(path, data ? JSON.stringify(data) : undefined)
}

export async function uploadHtml(
  id: string,
  bytes: ArrayBuffer,
  freeze: boolean,
): Promise<SessionView> {
  const path = '/sessions/' + id + '/upload' + (freeze ? '?freeze=1' : '')
  const response = await sendAdmin(path, bytes, 'text/html; charset=utf-8')
  return response.json()
}

export function request(sessionPath = '', data?: object) {
  return adminRequest('/sessions' + sessionPath, data)
}

export function useResource<T>(path: string, decode: (r: Response) => Promise<T>) {
  const [entry, set] = useState<{ path: string; value?: T; error?: string }>()
  useEffect(() => {
    let current = true
    if (path)
      request(path)
        .then(decode)
        .then((value) => {
          if (current) set({ path, value })
        })
        .catch((e) => {
          if (current) set({ path, error: e.message })
        })
    return () => {
      current = false
    }
  }, [path, decode])
  return entry?.path === path ? entry : undefined
}

export async function download(path: string, filename: string, payload?: object) {
  const data = await (await request(path, payload)).blob()
  const a = document.createElement('a')
  a.href = URL.createObjectURL(data)
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
