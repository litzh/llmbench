import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import type { Benchmark } from '../lib/data'
export function Dialog({
  title,
  children,
  close,
  kind = '',
}: {
  title: string
  children: ReactNode
  close: () => void
  kind?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  return (
    <dialog
      ref={dialog}
      className={kind}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="row modalhead">
        <h2>{title}</h2>
        <button className="square ghost" aria-label="关闭" onClick={close}>
          <X />
        </button>
      </div>
      <div className="modalbody">{children}</div>
    </dialog>
  )
}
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
export function Method({ b }: { b: Benchmark }) {
  return (
    <article className="panel prose">
      {(b.method || b.description)
        .split('\n\n')
        .map((s, i) => (s.startsWith('## ') ? <h3 key={i}>{s.slice(3)}</h3> : <p key={i}>{s}</p>))}
      <small>题库摘要　{b.hash}</small>
    </article>
  )
}
