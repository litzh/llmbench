import { useState } from 'react'
import { Upload } from 'lucide-react'

export function ImportFile({
  label,
  open,
  onError,
}: {
  label: string
  open: (input: unknown) => void | Promise<void>
  onError?: () => void
}) {
  const [error, setError] = useState('')
  return (
    <>
      <label className="sr-link sr-file">
        <Upload />
        {label}
        <input
          type="file"
          aria-label={label}
          accept=".json,application/json"
          onChange={async (e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (!f) return
            setError('')
            try {
              if (f.size > 8 * 1024 * 1024) throw Error('请选择 8 MiB 以内的 JSON 文件。')
              await open(JSON.parse(await f.text()))
            } catch (err) {
              onError?.()
              setError(
                err instanceof SyntaxError ? '文件不是有效的 JSON。' : (err as Error).message,
              )
            }
          }}
        />
      </label>
      {error && <p role="alert">{error}</p>}
    </>
  )
}
