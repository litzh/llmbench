import { useState, type SubmitEvent } from 'react'
import { Check, Copy, Download, FileJson, FileCheck2, ShieldCheck } from 'lucide-react'
import { assets, load, type Benchmark } from '../../lib/data'
import { certify } from '../../../../packages/engine/switchrun/publish'
import { FPS } from '../../../../packages/engine/switchrun/game'
import Race, { type Challenge, type Match } from './Race'

const prompts = {
  creator:
    '请在这个独立的出题包内阅读 TASK.md。用 TypeScript 设计一张尽可能有挑战性的原创地图，并尽量缩短自己的通关时间。仅使用包内文件和你在包内编写的程序。验证后交付 submission/map.json 和 submission/solution.json。',
  solver:
    '请在这个独立的解题包内阅读 TASK.md。仅使用包内的地图、SDK 和你在包内编写的 TypeScript 程序，自行搜索并通关，尽量超过地图中给出的参考成绩。不要修改地图或裁判。验证后只交付 submission/solution.json。',
}

function Prompt({ role }: { role: keyof typeof prompts }) {
  const [status, setStatus] = useState('')
  return (
    <div className="sr-prompt">
      <p>{prompts[role]}</p>
      <button
        type="button"
        className="text"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(prompts[role])
            setStatus('已复制')
          } catch {
            setStatus('请手动复制上方文字')
          }
        }}
      >
        {status === '已复制' ? <Check /> : <Copy />}
        {status || '复制提示词'}
      </button>
    </div>
  )
}

async function read(form: FormData, name: string) {
  const file = form.get(name)
  if (!(file instanceof File) || !file.size) throw new Error('请选择非空 JSON 文件')
  if (file.size > 128 * 1024) throw new Error('单个文件不能超过 128 KiB')
  try {
    return JSON.parse(await file.text())
  } catch {
    throw new Error(file.name + ' 不是有效的 JSON 文件')
  }
}

async function downloadZip(name: string, data: Record<string, string>) {
  const { strToU8, zipSync } = await import('fflate')
  const files = Object.fromEntries(Object.entries(data).map(([path, text]) => [path, strToU8(text)]))
  const blob = new Blob([new Uint8Array(zipSync(files, { level: 6 }))], { type: 'application/zip' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

function FilePicker({ label, name }: { label: string; name: string }) {
  const [filename, setName] = useState('')
  return (
    <label className="sr-picker">
      <FileJson />
      <span>
        {label}
        <small>{filename || '选择 JSON 文件'}</small>
      </span>
      <input
        type="file"
        name={name}
        required
        aria-label={label}
        accept=".json,application/json"
        onChange={(e) => setName(e.target.files?.[0]?.name ?? '')}
      />
    </label>
  )
}

function VerifyForm({
  author,
  done,
  reset,
}: {
  author?: Challenge
  done: (match: Match | Challenge) => void
  reset: () => void
}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function check(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    setBusy(true)
    setError('')
    try {
      const level = author?.map ?? (await read(form, 'map'))
      const { map, proof } = certify(level, await read(form, 'proof'))
      if (author) done({ map: author.map, author: author.author, solver: proof })
      else done({ map, author: proof })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      onSubmit={check}
      onChange={() => {
        setError('')
        reset()
      }}
    >
      <fieldset disabled={busy}>
        {!author && <FilePicker name="map" label="A 的地图 map.json" />}
        <FilePicker name="proof" label={author ? 'B 的解法 solution.json' : 'A 的解法 solution.json'} />
        <button className="primary" disabled={busy}>
          <FileCheck2 />
          {busy ? '验证中…' : author ? '验证并对比' : '验证出题者解法'}
        </button>
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </form>
  )
}

export default function TestDesk({
  example,
  b,
  url,
  active,
}: {
  example: Challenge
  b: Benchmark
  url: string
  active: boolean
}) {
  const [custom, setCustom] = useState(false)
  const [own, setOwn] = useState<Challenge>()
  const [result, setResult] = useState<Match>()
  const [error, setError] = useState('')
  const challenge = custom ? own : example
  const frames = result?.solver.moves.reduce((n, [f]) => n + f, 0) ?? 0
  async function saveMatch() {
    if (!result) return
    try {
      await downloadZip('SwitchRun-match.zip', {
        'map.json': JSON.stringify(result.map, null, 2),
        'author.json': JSON.stringify(result.author, null, 2),
        'solver.json': JSON.stringify(result.solver, null, 2),
      })
    } catch {
      setError('保存失败，请重试。')
    }
  }
  function choose(v: boolean) {
    if (v === custom) return
    setCustom(v)
    setOwn(undefined)
    setResult(undefined)
    setError('')
  }
  return (
    <>
      <div className="sr-method">
        <div className="switch">
          <button
            className={!custom ? 'active' : ''}
            aria-pressed={!custom}
            onClick={() => choose(false)}
          >
            用示例地图
          </button>
          <button className={custom ? 'active' : ''} aria-pressed={custom} onClick={() => choose(true)}>
            新建地图
          </button>
        </div>
        <small>Node.js 24+ · TypeScript · 解压即用，无需安装依赖</small>
      </div>
      <div className="sr-steps">
        {custom && (
          <section className="panel">
            <div className="row">
              <h3>
                <span>1</span>让 A 出题
              </h3>
              <a className="sr-link" href={assets(b, 'creator.zip')} download="SwitchRun-creator.zip">
                <Download />
                下载出题包
              </a>
            </div>
            <p>
              把出题包解压到空目录，交给能读写文件、运行 Node.js 的 Agent。让它先读
              TASK.md，完成后在这里验收两个文件。
            </p>
            <Prompt role="creator" />
            <VerifyForm
              reset={() => {
                setOwn(undefined)
                setResult(undefined)
                setError('')
              }}
              done={(value) => setOwn(value)}
            />
          </section>
        )}
        <section className="panel">
          <div className="row">
            <h3>
              <span>{custom ? 2 : 1}</span>让 B 独立解题
            </h3>
            {custom ? (
              <button
                className="primary"
                disabled={!challenge}
                onClick={async () => {
                  if (!challenge) return
                  setError('')
                  try {
                    const template = await load<Record<string, string>>(
                      assets(b, 'solver-template.json'),
                    )
                    await downloadZip('SwitchRun-solver.zip', {
                      ...template,
                      'map.json': JSON.stringify(challenge.map, null, 2) + '\n',
                    })
                  } catch {
                    setError('无法生成任务包，请检查网络后重试。')
                  }
                }}
              >
                <Download />
                生成解题包
              </button>
            ) : (
              <a
                className="sr-link sr-primary"
                href={url + 'solver.zip'}
                download="SwitchRun-solver.zip"
              >
                <Download />
                下载解题包
              </a>
            )}
          </div>
          {challenge ? (
            <p className="sr-ok" role="status">
              <ShieldCheck />
              {challenge.map.name} · A 已通过验证 · {challenge.map.referenceFrames} 帧
            </p>
          ) : (
            <p>先提交 A 的地图和有效解法。通过后会按实测时间生成题面。</p>
          )}
          <p>
            {!custom ? '示例已公开答案，适合练习。正式盲测请选择「新建地图」。' : ''}为 B
            新开一个不继承上下文的会话，把解题包单独解压到新目录。只提供这个目录和下方提示词，将 A
            的解法、程序和轨迹留在目录外。
          </p>
          <Prompt role="solver" />
          {error && <p role="alert">{error}</p>}
        </section>
        <section className="panel">
          <h3>
            <span>{custom ? 3 : 2}</span>验收 B 的解法
          </h3>
          <p>
            选择 B 交付的
            submission/solution.json。裁判会用上一步确定的地图，从起点重放并比较两人的通关帧数。文件只在当前页面处理，刷新前请下载需要保留的结果。
          </p>
          {challenge ? (
            <VerifyForm
              key={custom ? 'new' : 'demo'}
              author={challenge}
              reset={() => setResult(undefined)}
              done={(value) => {
                if ('solver' in value) setResult(value)
              }}
            />
          ) : (
            <small>等待 A 的有效提交</small>
          )}
          {result && (
            <div className="row sr-success">
              <p role="status">
                B 已通过验证 · {frames} 帧 · {(frames / FPS).toFixed(3)} 秒
              </p>
              <button onClick={saveMatch}>
                <Download />
                保存双方回放
              </button>
            </div>
          )}
        </section>
      </div>
      {result && active && <Race match={result} />}
    </>
  )
}
