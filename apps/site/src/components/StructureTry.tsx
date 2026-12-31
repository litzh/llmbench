import { useState, type SubmitEvent } from 'react'
import { Cubes } from 'rotation/ui'
import { difference, describeEdit, type Edit, type Family } from 'rotation/family'
import { assets, load, download, type Benchmark, type Item } from '../lib/data'

type Review = { source: Family; choices: { label: string; edits: Edit[]; pose: number }[] }
export function StructureTry({ b, item }: { b: Benchmark; item: Item }) {
  const [data, setData] = useState<Review>()
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const [selected, select] = useState('')
  const [camera, aim] = useState({ azimuth: 31, elevation: 24 })
  const [response, setResponse] = useState<{ count: number; bends: number; match: string }>()
  const combined = item.ability === 'combined'
  const answer = combined ? JSON.parse(String(item.answer)) : { match: item.answer }
  const edits = data?.choices.find((c) => c.label === selected)?.edits ?? []
  const pair = data && difference(data.source.blocks, edits)
  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const match = String(form.get('match'))
    wait(true)
    fail('')
    try {
      const review = await load<Review>(assets(b, 'review/' + item.pairId + '.json'))
      if (review.choices.find((c) => !c.edits.length)?.label !== answer.match) throw Error()
      setData(review)
      select(match)
      aim(review.source.cameras[0])
      setResponse({ match, count: Number(form.get('count')), bends: Number(form.get('bends')) })
    } catch {
      fail('解析加载失败，请刷新后重试。')
    } finally {
      wait(false)
    }
  }
  return (
    <section className="panel structure-try">
      <h3>{response ? '作答与差异解析' : '自己试一试'}</h3>
      {!response ? (
        <form onSubmit={submit}>
          {combined && (
            <>
              <label>
                方块数
                <input name="count" type="number" min="1" max="256" required />
              </label>
              <label>
                直角拐点数
                <input name="bends" type="number" min="0" max="256" required />
              </label>
            </>
          )}
          <label>
            相同结构
            <select aria-label="相同结构" name="match" required defaultValue="">
              <option disabled value="">
                选择
              </option>
              {['A', 'B', 'C', 'D'].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <button className="compact" disabled={busy}>
            提交并看解析
          </button>
          {error && <p role="alert">{error}</p>}
        </form>
      ) : (
        data &&
        pair && (
          <>
            <div className="structure-marks" role="status">
              {(['count', 'bends', 'match'] as const)
                .filter((k) => combined || k === 'match')
                .map((k) => (
                  <span className={'pill ' + (response[k] === answer[k] ? 'teal' : 'red')} key={k}>
                    {{ count: '方块数', bends: '直角拐点数', match: '相同结构' }[k]} {response[k]}{' '}
                    {response[k] === answer[k] ? '✓' : '× 正确为 ' + answer[k]}
                  </span>
                ))}
              <button
                className="text"
                onClick={() => {
                  setResponse(undefined)
                  setData(undefined)
                }}
              >
                再试一次
              </button>
            </div>
            <div className="structure-marks">
              {data.choices.map((c) => (
                <button
                  className="compact"
                  aria-pressed={selected === c.label}
                  key={c.label}
                  onClick={() => select(c.label)}
                >
                  {c.label} ·{' '}
                  {c.edits.length
                    ? c.edits
                        .map(
                          (e) =>
                            ({ mirror: '镜像', move: '移块', remove: '删块', add: '添块' })[e.op],
                        )
                        .join(' + ')
                    : '旋转重合'}
                </button>
              ))}
            </div>
            <p>{edits.length ? edits.map(describeEdit).join(' · ') : '与目标结构完全重合。'}</p>
            <div className="structure-pair">
              <div>
                <b>目标</b>
                <Cubes label="目标结构" figure={pair.target} camera={camera} onCamera={aim} />
              </div>
              <div>
                <b>选项 {selected}</b>
                <Cubes label="复位后的选项" figure={pair.option} camera={camera} onCamera={aim} />
              </div>
            </div>
            <button
              className="text"
              onClick={() =>
                download(item.pairId!.toUpperCase() + '.json', JSON.stringify(data.source, null, 2))
              }
            >
              下载结构文件
            </button>
            <small>
              两侧已恢复到出题时的坐标系。红色为原位置，绿色为新增位置。拖动任一结构可同步旋转。
            </small>
          </>
        )
      )}
    </section>
  )
}
