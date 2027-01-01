import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Search } from 'lucide-react'
import type { Benchmark } from '../../lib/data'
import { formalProjects, formalProjectUrl, type FormalProject } from '../../lib/formal'
import { loadFormalQuestions, type FormalQuestion } from '../../lib/formalQuestions'
import ProjectArt from './ProjectArt'

const topics = {
  switchmaze: ['长程规划', '操控开关改变彩墙的通行状态，规划一条从起点到终点的路线。'],
  blackbox: ['规律归纳', '利用有限的查询机会，从输入和输出中推断黑盒背后的规则。'],
  'mrbench-structures': [
    '空间推理',
    '从不同视角还原立体结构，判断方块数量、连接关系与旋转后的形态。',
  ],
}
type Match = { project: FormalProject; name: string; question: FormalQuestion }
function questionUrl({ project, question }: Match) {
  return formalProjectUrl(project) + '?case=' + question.id
}

function SearchQuestions({ list }: { list: Benchmark[] }) {
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Match[]>()
  const [error, fail] = useState(false)
  const [open, show] = useState(false)
  const keyword = query.trim().toLowerCase()
  useEffect(() => {
    function focus(e: KeyboardEvent) {
      if (
        e.key === '/' &&
        document.activeElement !== input.current &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        e.preventDefault()
        input.current?.focus()
      }
    }
    document.addEventListener('keydown', focus)
    return () => document.removeEventListener('keydown', focus)
  }, [])
  useEffect(() => {
    if (!open || results) return
    let cancelled = false
    fail(false)
    Promise.all(
      formalProjects.map(async ({ id: project, name }) => {
        const rows = await loadFormalQuestions(list.find((b) => b.id === project)!)
        return rows.map((question) => ({ project, name, question }))
      }),
    ).then(
      (groups) => {
        if (!cancelled) setResults(groups.flat())
      },
      () => {
        if (!cancelled) fail(true)
      },
    )
    return () => {
      cancelled = true
    }
  }, [list, open, results])
  const matches = results
    ?.filter(({ name, question: q }) =>
      [name, q.id, q.title, q.difficulty, ...q.tags].join(' ').toLowerCase().includes(keyword),
    )
    .slice(0, 7)
  return (
    <div
      className="fc-search-home"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) show(false)
      }}
    >
      <label className="fc-search">
        <Search />
        <input
          ref={input}
          type="search"
          aria-label="搜索正式题目"
          placeholder="搜索题号、题名或标签"
          value={query}
          onFocus={() => show(true)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') show(false)
            if (e.key === 'Enter' && keyword && matches?.length)
              location.assign(questionUrl(matches[0]))
          }}
          onChange={(e) => {
            setQuery(e.target.value)
            show(true)
          }}
        />
        {!query && <kbd>/</kbd>}
      </label>
      {open && keyword && (
        <div className="fc-hits panel">
          {matches?.length ? (
            matches.map((hit) => (
              <a key={hit.question.id} href={questionUrl(hit)}>
                <code>{hit.question.id}</code>
                {hit.question.title}
                <small>{hit.name}</small>
              </a>
            ))
          ) : (
            <p role="status">
              {error ? '题库加载失败，请重试' : matches ? '没有匹配的题目' : '正在搜索…'}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

export function FormalHome({ list }: { list: Benchmark[] }) {
  const projects = formalProjects.map((p) => ({
    ...p,
    count: list.find((b) => b.id === p.id)!.count,
  }))
  return (
    <section className="fc-home">
      <div className="fc-intro">
        <div>
          <h1>正式测试</h1>
          <p>
            {projects.length} 个项目 · {projects.reduce((n, p) => n + p.count, 0)} 道题 ·
            逐题测试，自动评分
          </p>
        </div>
        <SearchQuestions list={list} />
      </div>
      <div className="fc-cards">
        {projects.map(({ id, name, count }) => (
          <a key={id} href={formalProjectUrl(id)} className={'fc-card panel fc-' + id}>
            <ProjectArt id={id} />
            <div className="fc-caption">
              <div>
                <h2>{name}</h2>
                <span>{topics[id][0]}</span>
              </div>
              <p>{topics[id][1]}</p>
              <div className="fc-card-foot">
                <span>{count} 道题</span>
                <strong>
                  进入题库 <ArrowRight />
                </strong>
              </div>
            </div>
          </a>
        ))}
      </div>
    </section>
  )
}
