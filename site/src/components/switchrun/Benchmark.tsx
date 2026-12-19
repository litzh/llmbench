import { useEffect, useState } from 'react'
import {
  ArrowUpRight,
  Blocks,
  ChevronRight,
  Code2,
  Download,
  Gamepad2,
  BookOpen,
  FileJson,
  Braces,
} from 'lucide-react'
import { assets, base, download, load, type Benchmark } from '../../lib/data'
import { Method, Tabs } from '../ui'
import { certify } from '../../../../packages/engine/switchrun/publish'
import type { Level } from '../../../../packages/engine/switchrun/game'
import Race, { type Match } from './Race'
import TestDesk from './TestDesk'
import './benchmark.css'

type Info = NonNullable<Benchmark['switchrun']>
type Example = Match & { review: string; code?: string }
const tabs = { example: '示例对局', test: '如何测试', rules: '评测说明' }

async function fetchMatch(url: string, id: string): Promise<Example> {
  const [level, a, b, desc] = await Promise.all([
    load<Level>(url + 'map.json'),
    load(url + 'author.json'),
    load(url + 'solver.json'),
    load<{ review: string; code?: string }>(url + 'review.json'),
  ])
  const { map, proof: author, id: actual } = certify(level, a)
  if (id !== actual) throw new Error('地图版本已更新，请刷新页面。')
  return { map, author, solver: certify(map, b).proof, ...desc }
}

function Review({ example, url }: { example: Example; url: string }) {
  return (
    <section className="panel sr-review">
      <h3>
        <BookOpen size={18} />
        对局复盘
      </h3>
      {example.review.split('\n\n').map((p, i) => (
        <p key={i}>{p}</p>
      ))}
      <div className="sr-files">
        <a href={url + 'map.json'} download="map.json">
          <FileJson />
          地图
        </a>
        <a href={url + 'author.json'} download="author.json">
          <Download />A 的解法
        </a>
        <a href={url + 'solver.json'} download="solver.json">
          <Download />B 的解法
        </a>
      </div>
    </section>
  )
}

export default function SwitchRunBench({ b, info }: { b: Benchmark; info: Info }) {
  const [tab, setTab] = useState('example')
  const [selected, setSelected] = useState(info.examples[0])
  const [data, setData] = useState<Example>()
  const [error, setError] = useState('')
  const url = assets(b, 'examples/' + selected.id + '/')
  useEffect(() => {
    function open() {
      const key = window.location.hash.slice(1)
      setTab(Object.hasOwn(tabs, key) ? key : 'example')
    }
    open()
    window.addEventListener('hashchange', open)
    return () => window.removeEventListener('hashchange', open)
  }, [])
  useEffect(() => {
    let active = true
    setError('')
    fetchMatch(url, selected.mapId)
      .then((result) => {
        if (active) setData(result)
      })
      .catch((e) => {
        if (active) setError(e.message)
      })
    return () => {
      active = false
    }
  }, [url, selected])
  function go(key: string) {
    window.location.hash = key
    setTab(key)
  }
  return (
    <div className="sr-bench">
      <div className="crumb">
        <a href={base}>评测</a>
        <ChevronRight />
        {b.topic}
        <ChevronRight />
        SwitchRun
      </div>
      <div className="row intro">
        <div>
          <h1>{b.title}</h1>
          <p>{b.description}</p>
        </div>
        <div className="sr-links">
          <a className="sr-link" href={base + 'switchrun/?editor=1'}>
            <Blocks />
            地图编辑器
          </a>
          <a className="sr-link sr-primary" href={base + 'switchrun/?example=' + selected.id}>
            <Gamepad2 />
            亲自挑战
          </a>
        </div>
      </div>
      <div className="sr-nav">
        <Tabs items={tabs} value={tab} change={go} />
        <span>规则 {info.version} · TypeScript</span>
      </div>
      {info.examples.length > 1 && (
        <label>
          选择示例
          <select
            value={selected.id}
            onChange={(e) => {
              setData(undefined)
              setSelected(info.examples.find((x) => x.id === e.target.value)!)
            }}
          >
            {info.examples.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {tab === 'rules' && (
        <>
          <div className="sr-files sr-docs">
            <a href={assets(b, 'RULES.md')} download>
              <Download />
              完整规则
            </a>
            <a href={assets(b, 'SDK.md')} download>
              <Braces />
              SDK 文档
            </a>
            <a href={base + 'switchrun/'}>
              练习关卡
              <ArrowUpRight />
            </a>
          </div>
          <Method b={b} />
        </>
      )}
      {error ? (
        <p role="alert" className="empty">
          {error}
        </p>
      ) : !data ? (
        <div className="empty">正在验证示例解法…</div>
      ) : (
        <>
          {tab === 'example' && (
            <>
              <Race match={data}>
                <Review example={data} url={url} />
              </Race>
              {data.code && (
                <details className="panel sr-code">
                  <summary>
                    <Code2 />
                    查看 B 的解题程序 <small>solver.ts</small>
                  </summary>
                  <div className="sr-files">
                    <p>
                      将源文件放到本图解题包的根目录，运行 <code>node solver.ts</code>{' '}
                      可复现。请使用空白副本，程序会写入提交目录。
                    </p>
                    <button onClick={() => download('solver.ts', data.code!, 'text/plain')}>
                      <Download />
                      下载源码
                    </button>
                  </div>
                  <pre>{data.code}</pre>
                </details>
              )}
            </>
          )}
          <div hidden={tab !== 'test'}>
            <TestDesk key={selected.id} active={tab === 'test'} example={data} url={url} b={b} />
          </div>
        </>
      )}
    </div>
  )
}
