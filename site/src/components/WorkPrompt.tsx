import { useState } from 'react'
import { Copy, Download } from 'lucide-react'
import { assets, type Benchmark, type Item } from '../lib/data'
import { Dialog } from './ui'

// Render the structural Markdown used in task descriptions as text, never as HTML.
// Clipboard content always comes from the original prompt.
function Block({ text }: { text: string }) {
  if (text.startsWith('### ')) return <h4>{text.slice(4)}</h4>
  const lines = text.split('\n')
  if (lines.every((line) => line.startsWith('- ')))
    return (
      <ul>
        {lines.map((line, i) => (
          <li key={i}>{line.slice(2)}</li>
        ))}
      </ul>
    )
  if (
    lines.length >= 3 &&
    lines.every((line) => /^\|.*\|$/.test(line)) &&
    /^\|[-| :]+\|$/.test(lines[1])
  ) {
    const [headers, , ...rows] = lines.map((row) =>
      row
        .slice(1, -1)
        .split('|')
        .map((s) => s.trim()),
    )
    return (
      <table>
        <thead>
          <tr>
            {headers.map((cell, i) => (
              <th scope="col" key={i}>
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    )
  }
  return <p className="verbatim">{text}</p>
}

export default function WorkPrompt({
  b,
  items,
  q,
  choose,
}: {
  b: Benchmark
  items: Item[]
  q: Item
  choose: (id: string) => void
}) {
  const [copied, setCopied] = useState('')
  const [image, enlarge] = useState<NonNullable<Item['images']>[number]>()
  const blocks = q.prompt.split(/\n\n+/)
  const end = blocks.findIndex((block) => block.startsWith('### '))
  const split = end > 0 ? end : blocks.length
  async function copy() {
    try {
      await navigator.clipboard.writeText(q.prompt)
      setCopied('已复制')
    } catch {
      setCopied('请手动复制正文')
    }
  }
  return (
    <section className="panel prompt">
      <div className={q.images ? 'promptWithImages' : undefined}>
        <div>
          <div className="row">
            <h3>测试提示词</h3>
            {items.length > 1 && (
              <select value={q.id} aria-label="切换题目" onChange={(e) => choose(e.target.value)}>
                {items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                  </option>
                ))}
              </select>
            )}
            <button className="compact" onClick={copy}>
              <Copy />
              {copied || '复制提示词'}
            </button>
          </div>
          {blocks.slice(0, split).map((block, i) => (
            <Block key={i} text={block} />
          ))}
        </div>
        {q.images && (
          <div className="attachments">
            <div className="row">
              <h3>外观参考图</h3>
              <a className="actionLink" href={assets(b, 'images.zip')} download={b.id + '-images.zip'}>
                <Download size={15} />
                下载全部图片
              </a>
            </div>
            <div className="thumbnails">
              {q.images.map((img) => (
                <button
                  key={img.file}
                  onClick={() => enlarge(img)}
                  aria-label={'查看' + img.title + '参考图'}
                >
                  <img src={assets(b, 'images/' + img.file)} alt="" />
                  {img.title}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      {split < blocks.length && (
        <details className="promptBody">
          <summary>
            <span>展开完整提示词</span>
            <span>收起提示词</span>
          </summary>
          {blocks.slice(split).map((block, i) => (
            <Block key={i} text={block} />
          ))}
        </details>
      )}
      {image && (
        <Dialog title={'外观参考图 · ' + image.title} close={() => enlarge(undefined)} kind="wide">
          <img className="zoom" src={assets(b, 'images/' + image.file)} alt={image.title + '参考图'} />
          <a className="actionLink" href={assets(b, 'images/' + image.file)} download={image.file}>
            <Download size={16} />
            下载原图
          </a>
        </Dialog>
      )}
    </section>
  )
}
