// ModelKit reports function calls but drops Gemini's built-in code execution
// parts. Inspect the same response before parsing, without issuing another turn.
export function observeGeminiCode(send: typeof fetch, onCode: () => void): typeof fetch {
  return async (url, init) => {
    const response = await send(url, init)
    if (!response.ok || !response.body) return response
    const events = response.headers.get('content-type')?.includes('text/event-stream')
    const decoder = new TextDecoder()
    let buffer = ''
    function inspect(text: string) {
      if (!text || text === '[DONE]') return
      const parts = JSON.parse(text)?.candidates?.[0]?.content?.parts
      if (Array.isArray(parts) && parts.some((p) => p?.executableCode || p?.codeExecutionResult))
        onCode()
    }
    function event(line: string) {
      if (line.startsWith('data:')) inspect(line.slice(5).trim())
    }
    const stream = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          buffer += decoder.decode(chunk, { stream: true })
          if (events) {
            const lines = buffer.split(/\r?\n/)
            buffer = lines.pop()!
            lines.forEach(event)
          }
          controller.enqueue(chunk)
        },
        flush() {
          buffer += decoder.decode()
          if (events) event(buffer)
          else inspect(buffer)
        },
      }),
    )
    return new Response(stream, response)
  }
}
