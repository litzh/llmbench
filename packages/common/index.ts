import { z } from 'zod'

export const slug = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(100)
  .refine((s) => !Object.hasOwn(Object.prototype, s))
export const digest = z.string().regex(/^[0-9a-f]{64}$/)

export function ensure(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    return (
      '{' +
      Object.keys(obj)
        .sort()
        .filter((k) => obj[k] !== undefined)
        .map((k) => JSON.stringify(k) + ':' + canonical(obj[k]))
        .join(',') +
      '}'
    )
  }
  return JSON.stringify(value)
}
export async function sha(value: unknown) {
  const bytes =
    value instanceof Uint8Array ? new Uint8Array(value) : new TextEncoder().encode(canonical(value))
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
}
