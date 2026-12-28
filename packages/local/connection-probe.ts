import { z } from 'zod'
import {
  createModelClient,
  probeModel,
  type ModelClient,
  type ModelMessage,
  type ModelReply,
  type Options,
} from '@llmbench/model'
import type { HarnessRunHost } from 'web-harness'

export const probeSchema = z.strictObject({
  id: z.uuid(),
  kind: z.enum(['text', 'stream', 'tool', 'feedback', 'history', 'image', 'thinking']),
})

type Kind = z.infer<typeof probeSchema>['kind']
export type ProbeHost = Required<
  Pick<HarnessRunHost, 'signal' | 'baseUrl' | 'apiKey' | 'send' | 'acquireRequest'>
> & { options: Options }

const white =
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAXklEQVR4nO3PMQ0AMAzAsPInvYLYYVWKESTzjhsd8KsBrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BbQHKU9LC7/CP1AAAAABJRU5ErkJggg=='
const tool = {
  name: 'probe',
  description: 'Return the verification code.',
  parameters: { type: 'object', properties: {}, additionalProperties: false },
}

// The console checks the configured model's output, without enabling thinking
// or changing its generation settings. Keep the original test vectors.
function messages(kind: Exclude<Kind, 'text' | 'stream'>): ModelMessage[] {
  switch (kind) {
    case 'history':
      return [
        { role: 'user', content: 'Remember the code Indigo42.' },
        { role: 'assistant', content: 'OK' },
        { role: 'user', content: 'Repeat the code from my previous message.' },
      ]
    case 'image':
      return [
        {
          role: 'user',
          content: [
            { type: 'image', mimeType: 'image/png', data: white },
            { type: 'text', text: 'What color is this image? Answer in English.' },
          ],
        },
      ]
    case 'thinking':
      return [{ role: 'user', content: 'Show your thinking if supported and compute 144 * 7.' }]
    case 'tool':
    case 'feedback':
      return [
        {
          role: 'user',
          content: 'Call probe once. Then print only the verification code it returned.',
        },
      ]
  }
}

export async function connectionProbe(host: ProbeHost, kind: Kind) {
  const { signal, options, baseUrl, apiKey, send } = host
  const sdk = createModelClient({ baseUrl, apiKey, send })
  const started = Date.now()
  let count = 0
  let status: ModelReply['status'] | undefined
  const client: ModelClient = {
    async generate(request, opts) {
      const release = await host.acquireRequest(signal)
      try {
        count++
        const result = await sdk.generate(request, { ...opts, signal, maxCalls: 1 })
        status = result.reply.status
        return result
      } finally {
        release()
      }
    },
  }
  // Keep the provider reply status on the wire, including for unsuccessful probes.
  function report(pass: boolean, error?: string) {
    if (!status) throw Error(error ?? '探测未收到模型响应')
    return { pass, count, ms: Date.now() - started, status }
  }
  const config = { ...options, stream: kind === 'stream' }
  if (kind === 'text' || kind === 'stream') {
    const probe = await probeModel(client, config, kind, signal)
    return report(probe.status === 'passed', probe.detail)
  }

  const request = {
    config,
    messages: messages(kind),
    tools: kind === 'tool' || kind === 'feedback' ? [tool] : [],
  }
  const { reply } = await client.generate(request)
  if (kind === 'tool') return report(reply.status === 'tool_calls')
  if (kind === 'feedback') {
    if (reply.status !== 'tool_calls') return report(false)
    request.messages.push({
      role: 'tool',
      turn: { ...reply, calls: reply.calls.map((call) => ({ call, result: { code: 'Birch17' } })) },
    })
    const { reply: final } = await client.generate(request)
    return report(final.status === 'ok' && final.response.includes('Birch17'))
  }
  if (reply.status !== 'ok') return report(false)
  if (kind === 'history') return report(reply.response.includes('Indigo42'))
  if (kind === 'image') return report(/white/i.test(reply.response))
  return report(!!reply.reasoning)
}
