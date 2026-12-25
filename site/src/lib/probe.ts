import { payload, request, type History } from '@llmbench/engine/checkpoint'
import { ensure } from '@llmbench/common'
import type { Options } from '@llmbench/model'
import { probeTools } from '../../../packages/engine/blackbox/protocol.ts'

export async function probe(
  url: string,
  key: string,
  options: Options,
  blackbox: boolean,
  signal: AbortSignal,
) {
  if (blackbox) return probeTools(options, url, key, signal)
  const cp = options.protocol === 'checkpoint'
  const prompt = cp ? '请先调用一次 checkpoint 暂存 OK，收到工具回复后输出 OK。' : '只回复 OK。'
  const history: History[] = []
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#089871'
  ctx.fillRect(0, 0, 64, 64)
  const image = canvas.toDataURL()
  for (let i = 0; i < 2; i++) {
    const res = await request(
      url,
      key,
      payload(options, prompt, image, history),
      signal,
      { input: null, output: null },
      () => {},
      fetch,
    )
    if (res.status === 'checkpoint' && !i) {
      history.push({
        id: res.call.id,
        wireId: res.wireId,
        event: { answer: res.call.answer, elapsed_seconds: 0 },
        content: res.content,
        reasoning: res.reasoning,
        raw: res.raw,
      })
      continue
    }
    ensure(res.status === 'ok', '接口没有返回正常终答。')
    if (cp && !history.length) return '图片请求已接受，模型未调用工具，尚未验证 Checkpoint。'
    return cp ? '图片请求已接受，Checkpoint 工具往返成功。' : '图片请求已接受，连接正常。'
  }
  throw new Error('未能完成工具往返。')
}
