import { createElement, type ReactNode } from 'react'
import type { HastNode } from 'satteri'
import type { ReviewData } from '../lib/data'

// Render a restricted set of elements, without copying raw HTML, styles or handlers.
const tags = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'strong',
  'em',
  'del',
  'code',
  'pre',
  'ul',
  'ol',
  'li',
  'blockquote',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
])
function render(node: HastNode, key: number): ReactNode {
  if (node.type === 'text') return node.value === '\n' ? null : node.value
  if (node.type === 'root') return node.children.map(render)
  if (node.type !== 'element') return null
  const { tagName, properties } = node
  const children = node.children.map(render)
  if (tagName === 'br' || tagName === 'hr') return createElement(tagName, { key })
  if (tagName === 'a') {
    const href = String(properties.href ?? '')
    if (!/^https?:\/\//i.test(href)) return children
    return (
      <a key={key} href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    )
  }
  if (tagName === 'img') return String(properties.alt ?? '')
  if (!tags.has(tagName)) return null
  const start = tagName === 'ol' && typeof properties.start === 'number' ? properties.start : undefined
  return createElement(tagName, { key, start }, children)
}

export function Markdown({ text, tree }: { text: string; tree?: HastNode }) {
  return <div className="reviewBody">{tree ? render(tree, 0) : <p className="verbatim">{text}</p>}</div>
}

export default function Review({ data }: { data: ReviewData }) {
  return data.review ? <Markdown text={data.review} tree={data.reviewTree} /> : null
}
