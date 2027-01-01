import { type ReactNode } from 'react'
import { ChevronRight, ExternalLink } from 'lucide-react'
import { base, categories, type Benchmark } from '../lib/data'
import { questionLink } from '../lib/questionLinks'

export function BenchmarkCrumb({ b }: { b: Benchmark }) {
  const category = categories[b.category]
  return (
    <div className="crumb">
      <a href={base}>评测</a>
      <ChevronRight />
      {(b.scoring === 'mrbench' || b.scoring === 'blackbox') && (
        <>
          <a href={questionLink(b.scoring + '-all')}>题库</a>
          <ChevronRight />
        </>
      )}
      {b.topic}
      {b.switchrun && (
        <>
          <ChevronRight />
          Switch · Run
        </>
      )}
      <span className={'pill ' + category.tone}>{category.title}</span>
    </div>
  )
}

export { Dialog } from 'web-harness/ui/Dialog'
export function Intro({ title, desc, children }: { title: string; desc: string; children?: ReactNode }) {
  return (
    <div className="row intro">
      <div>
        <h1>{title}</h1>
        <p>{desc}</p>
      </div>
      {children}
    </div>
  )
}
export function Badge({ name }: { name: string }) {
  return (
    <span className={'badge ' + (name.startsWith('D') ? 'ds' : name.startsWith('Q') ? 'qw' : '')}>
      {name[0]}
    </span>
  )
}
export function Tabs({
  items,
  value,
  change,
}: {
  items: Record<string, string>
  value: string
  change: (k: string) => void
}) {
  return (
    <div className="tabs">
      {Object.entries(items).map(([k, title]) => (
        <button
          aria-pressed={k === value}
          className={k === value ? 'on' : ''}
          key={k}
          onClick={() => change(k)}
        >
          {title}
        </button>
      ))}
    </div>
  )
}
export function Sources({ b }: { b: Benchmark }) {
  if (!b.sources?.length) return null
  return (
    <div className="sourceLinks">
      {b.sources.map(({ url, title }) => (
        <a key={url} href={url} target="_blank" rel="noopener noreferrer">
          {title}
          <ExternalLink size={14} />
        </a>
      ))}
    </div>
  )
}
export function Method({ b }: { b: Benchmark }) {
  return (
    <article className="panel prose">
      {(b.method || b.description)
        .split('\n\n')
        .map((s, i) => (s.startsWith('## ') ? <h3 key={i}>{s.slice(3)}</h3> : <p key={i}>{s}</p>))}
      {b.sources?.length && (
        <>
          <h3>资料来源</h3>
          <Sources b={b} />
        </>
      )}
      <small>题库摘要　{b.hash}</small>
    </article>
  )
}
