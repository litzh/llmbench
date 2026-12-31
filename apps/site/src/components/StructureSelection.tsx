import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { pickStructures, type SpatialBanks } from '../lib/spatial'

export function StructureSelection({
  bank,
  scope,
  picked,
  change,
}: {
  bank: SpatialBanks
  scope: string[]
  picked: string[]
  change: (ids: string[]) => void
}) {
  const [open, expand] = useState(false)
  const visible = new Set(scope.map((id) => bank.canonical.get(id)))
  const items = bank.main.structures?.filter((q) => visible.has(q.id)) ?? []
  const all = items.every((q) => picked.includes(q.id))
  function toggle(ids: string[], checked: boolean) {
    change(pickStructures(bank.ids, picked, ids, checked))
  }
  return (
    <div className="modelPick">
      <div className="row">
        <button type="button" className="text" aria-expanded={open} onClick={() => expand(!open)}>
          {picked.length ? '只测已勾选的 ' + picked.length + ' 题' : '手动勾选题目'}
          <ChevronDown />
        </button>
        {!!picked.length && (
          <button type="button" className="text" onClick={() => change([])}>
            清空勾选
          </button>
        )}
      </div>
      {!!picked.length && <small>{picked.map((id) => id.toUpperCase()).join('、')}</small>}
      {open && (
        <>
          <small>跨标签保留勾选。未勾选时测试上方范围内的全部题目。</small>
          <div role="group" aria-label="手动勾选结构题">
            <label className="check">
              <input
                type="checkbox"
                checked={all}
                ref={(node) => {
                  if (node) node.indeterminate = !all && items.some((q) => picked.includes(q.id))
                }}
                onChange={(e) =>
                  toggle(
                    items.map((q) => q.id),
                    e.target.checked,
                  )
                }
              />
              全选当前 {items.length} 题
            </label>
            {items.map(({ id, title }) => (
              <label key={id} className="check">
                <input
                  type="checkbox"
                  checked={picked.includes(id)}
                  onChange={(e) => toggle([id], e.target.checked)}
                />
                {title}
              </label>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
