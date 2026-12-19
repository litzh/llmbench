import { useEffect, useState, type ReactNode, type SubmitEvent } from 'react'
import { Check, Copy, Download, FileJson, FileCheck2, ShieldCheck } from 'lucide-react'
import { assets, load, type Benchmark } from '../../lib/data'
import { certify, solverMap, type TestMode } from '../../../../packages/engine/switchrun/publish'
import { FPS, type Level } from '../../../../packages/engine/switchrun/game'
import { Modes, SolverLink, tracks } from './Modes'
import Race, { type Challenge, type Match } from './Race'

const solverPrompt =
  '请在这个独立的解题包内阅读 TASK.md。仅使用包内的地图、SDK 和你在包内编写的 TypeScript 程序，自行搜索并通关，尽量减少通关帧数。不要修改地图或裁判。验证后只交付 submission/solution.json。'
const prompts = {
  creator:
    '请在这个独立的出题包内阅读 TASK.md。用 TypeScript 设计一张尽可能有挑战性的原创地图，并尽量缩短自己的通关时间。仅使用包内文件和你在包内编写的程序。验证后交付 submission/map.json 和 submission/solution.json。',
  hidden: solverPrompt,
  public: solverPrompt + '出题者的通关帧数见 map.json 的 referenceFrames 字段。',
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
  const files = Object.fromEntries(
    Object.entries(data).map(([path, text]) => [path, strToU8(text)]),
  )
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
  author?: () => Promise<Challenge>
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
      const input = await read(form, 'proof')
      if (author) {
        const challenge = await author()
        done({ ...challenge, solver: certify(challenge.map, input).proof })
      } else {
        const { map, proof } = certify(await read(form, 'map'), input)
        done({ map, author: proof })
      }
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
        <FilePicker
          name="proof"
          label={author ? 'B 的解法 solution.json' : 'A 的解法 solution.json'}
        />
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
  mapPicker,
  mode,
  onChange,
}: {
  mode: TestMode
  mapPicker: ReactNode
  onChange: (mode: TestMode) => void
  example: { name: string; mapId: string }
  b: Benchmark
  url: string
  active: boolean
}) {
  const [custom, setCustom] = useState(false)
  const [own, setOwn] = useState<Challenge>()
  const [error, setError] = useState('')
  const [reference, setReference] = useState<number>()
  const ready = !custom || !!own
  const frames = custom ? own?.map.referenceFrames : reference
  useEffect(() => {
    if (!active || custom || mode !== 'public' || reference != null) return
    let live = true
    load<Level>(url + 'map-public.json')
      .then((map) => {
        if (live) setReference(map.referenceFrames)
      })
      .catch(() => {
        if (live) setError('无法读取公开成绩，请刷新后重试。')
      })
    return () => {
      live = false
    }
  }, [active, custom, mode, url, reference])
  async function author(): Promise<Challenge> {
    if (own) return own
    const [level, input] = await Promise.all([
      load<Level>(url + 'map.json'),
      load(url + 'author.json'),
    ])
    const { map, proof, id } = certify(level, input)
    if (id !== example.mapId) throw new Error('地图版本已更新，请刷新页面。')
    return { map, author: proof }
  }
  function choose(v: boolean) {
    if (v === custom) return
    setCustom(v)
    setOwn(undefined)

    setError('')
  }
  return (
    <>
      <Modes
        mode={mode}
        onChange={(next) => {
          setError('')
          onChange(next)
        }}
      />
      <div className="sr-method">
        <div className="sr-maps">
          <div className="switch" role="group" aria-label="地图来源">
            <button
              className={!custom ? 'active' : ''}
              aria-pressed={!custom}
              onClick={() => choose(false)}
            >
              用示例地图
            </button>
            <button
              className={custom ? 'active' : ''}
              aria-pressed={custom}
              onClick={() => choose(true)}
            >
              新建地图
            </button>
          </div>
          {!custom && mapPicker}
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
              <a
                className="sr-link"
                href={assets(b, 'creator.zip')}
                download="SwitchRun-creator.zip"
              >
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
                disabled={!own}
                onClick={async () => {
                  if (!own) return
                  setError('')
                  try {
                    const template = await load<Record<string, string>>(
                      assets(
                        b,
                        mode === 'public' ? 'solver-public-template.json' : 'solver-template.json',
                      ),
                    )
                    await downloadZip('SwitchRun-solver-' + mode + '.zip', {
                      ...template,
                      'map.json': JSON.stringify(solverMap(own.map, mode), null, 2) + '\n',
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
              <SolverLink mode={mode} url={url} primary />
            )}
          </div>
          {ready ? (
            <p className="sr-ok" role="status">
              <ShieldCheck />
              {own?.map.name ?? example.name} · A 已通过验证 ·{' '}
              {mode === 'hidden'
                ? '参考成绩已隐藏'
                : frames == null
                  ? '正在读取成绩…'
                  : frames + ' 帧'}
            </p>
          ) : (
            <p>先提交 A 的地图和有效解法。通过后即可按所选模式生成解题包。</p>
          )}
          <p>
            {!custom ? '示例已公开答案，适合练习。正式盲测请选择「新建地图」。' : ''}为 B
            新开一个不继承上下文的会话，把解题包单独解压到新目录。只提供这个目录和下方提示词，将 A
            的解法、程序和轨迹留在目录外。
          </p>
          <Prompt key={mode} role={mode} />
          {error && <p role="alert">{error}</p>}
        </section>
        <Acceptance
          key={(custom ? (own?.author.mapId ?? 'new') : 'demo') + mode}
          mode={mode}
          step={custom ? 3 : 2}
          author={ready ? author : undefined}
          active={active}
        />
      </div>
    </>
  )
}

function Acceptance({
  mode,
  step,
  author,
  active,
}: {
  mode: TestMode
  step: number
  author?: () => Promise<Challenge>
  active: boolean
}) {
  const [result, setResult] = useState<Match>()
  const [error, setError] = useState('')
  const [first, setFirst] = useState('')
  const [total, setTotal] = useState('')
  const frames = result?.solver.moves.reduce((n, [f]) => n + f, 0) ?? 0
  const invalid =
    [first, total].some((v) => !Number.isFinite(+v) || +v < 0) ||
    !!(first && total && +first > +total)
  async function saveMatch() {
    if (!result || invalid) return
    const metadata = {
      mapId: result.author.mapId,
      mode,
      execution: { reference_frames_visible: mode === 'public' },
      usage: {
        first_pass_seconds: first ? Number(first) : undefined,
        elapsed_seconds: total ? Number(total) : undefined,
      },
    }
    try {
      await downloadZip('SwitchRun-match-' + mode + '.zip', {
        'map.json': JSON.stringify(result.map, null, 2),
        'author.json': JSON.stringify(result.author, null, 2),
        'solver.json': JSON.stringify(result.solver, null, 2),
        'test.json': JSON.stringify(metadata, null, 2),
      })
    } catch {
      setError('保存失败，请重试。')
    }
  }
  return (
    <>
      <section className="panel">
        <h3>
          <span>{step}</span>验收 B 的解法
        </h3>
        <p>
          选择 B 交付的
          submission/solution.json。裁判会从起点重放并比较双方的通关帧数。文件只在当前页面处理，请在刷新或切换模式前保存结果。
        </p>
        {author ? (
          <VerifyForm
            author={author}
            reset={() => setResult(undefined)}
            done={(value) => {
              if ('solver' in value) setResult(value)
            }}
          />
        ) : (
          <small>等待 A 的有效提交</small>
        )}
        {author && result && (
          <>
            <details className="sr-timing">
              <summary>记录解题耗时（选填）</summary>
              <p>从 B 收到任务开始计时，按日志填写累计秒数。缺少记录可留空。</p>
              <div className="sr-links">
                <label>
                  首次通关耗时（秒）
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={first}
                    onChange={(e) => setFirst(e.target.value)}
                  />
                </label>
                <label>
                  最终提交耗时（秒）
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={total}
                    onChange={(e) => setTotal(e.target.value)}
                  />
                </label>
                {!invalid && first && total && (
                  <span>首次通关后用时 {Number((+total - +first).toFixed(3))} 秒</span>
                )}
              </div>
            </details>
            {invalid && <p role="alert">耗时不能为负，首次通关不能晚于最终提交。</p>}
            <div className="row sr-success">
              <p role="status">
                {tracks[mode].label} · B 已通过验证 · {frames} 帧 · {(frames / FPS).toFixed(3)} 秒
              </p>
              <button onClick={saveMatch} disabled={invalid}>
                <Download />
                保存双方回放
              </button>
            </div>
            {error && <p role="alert">{error}</p>}
          </>
        )}
      </section>
      {author && result && active && <Race match={result} />}
    </>
  )
}
