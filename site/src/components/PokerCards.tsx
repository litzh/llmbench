import { useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { PokerFrame, PokerModifiers, PokerReplayData } from '../../../packages/engine/poker.ts'

const suits: Record<string, [string, string]> = {
  C: ['♣', '梅花'],
  S: ['♠', '黑桃'],
  H: ['♥', '红桃'],
  D: ['♦', '方块'],
}
type Guide<K extends keyof PokerModifiers> = Record<NonNullable<PokerModifiers[K]> & string, [string, string]>
const enhancements: Guide<'enhancement'> = {
  Bonus: ['奖励', '每次计分时增加 30 筹码。'],
  Mult: ['倍率', '每次计分时倍率加 4。'],
  Wild: ['万能', '可视为任意花色。遇到花色禁用时会失效。'],
  Glass: ['玻璃', '每次计分时倍率乘 2。整手计分后有 1/4 的基础概率破碎，重触发不会增加判定次数。'],
  Steel: ['钢铁', '留在手中时，每次触发使倍率乘 1.5。'],
  Stone: ['石头', '没有点数和花色。打出必定计分，增加 50 筹码。'],
  Gold: ['黄金', '过关时留在手中，每次触发获得 3 元。'],
  Lucky: ['幸运', '每次计分时有 1/5 概率使倍率加 20，另有 1/15 概率获得 20 元。'],
}
const editions: Guide<'edition'> = {
  Foil: ['闪箔', '每次计分时增加 50 筹码。'],
  Holographic: ['全息', '每次计分时倍率加 10。'],
  Polychrome: ['多彩', '每次计分时倍率乘 1.5。'],
}
const seals: Guide<'seal'> = {
  Gold: ['金色', '每次打出并计分时获得 3 元。'],
  Red: ['红色', '打出计分、留在手中和过关时的持牌效果各额外触发一次。'],
  Blue: ['蓝色', '过关时仍在手中且消耗牌栏有空位，生成对应最后一手牌型的星球牌。'],
  Purple: ['紫色', '弃掉这张牌且消耗牌栏有空位时，生成一张塔罗牌。'],
}

// Native popovers escape the board's container and dismiss on Escape or an outside tap.
function CardInfo({ tip, children, ...props }: ComponentProps<'button'> & { tip: ReactNode }) {
  const id = useId()
  const panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  function close() {
    panel.current?.hidePopover()
  }
  function show(target: HTMLElement) {
    const el = panel.current!
    if (el.matches(':popover-open')) return
    el.showPopover()
    const rect = target.getBoundingClientRect()
    const gap = 9
    const left = rect.left + (rect.width - el.offsetWidth) / 2
    const top = target.querySelector('small')?.getBoundingClientRect().top ?? rect.top
    const above = top - gap - el.offsetHeight
    const below = rect.bottom + gap
    const bottomLimit = window.innerHeight - el.offsetHeight - gap
    const preferBelow = target.classList.contains('pr-joker') && below <= bottomLimit
    el.style.left = Math.max(gap, Math.min(left, window.innerWidth - el.offsetWidth - gap)) + 'px'
    el.style.top = Math.max(gap, above >= gap && !preferBelow ? above : Math.min(below, bottomLimit)) + 'px'
  }
  useEffect(() => {
    if (!open) return
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [open])
  return (
    <>
      <button
        type="button"
        {...props}
        aria-describedby={id}
        onPointerEnter={(e) => {
          if (e.pointerType !== 'touch') show(e.currentTarget)
        }}
        onPointerLeave={(e) => {
          if (e.pointerType !== 'touch') close()
        }}
        onFocus={(e) => {
          if (e.currentTarget.matches(':focus-visible')) show(e.currentTarget)
        }}
        onBlur={close}
        onClick={(e) => show(e.currentTarget)}
      >
        {children}
      </button>
      {createPortal(
        <div
          id={id}
          ref={panel}
          className="pr-tip"
          role="tooltip"
          popover="auto"
          onToggle={(e) => setOpen(e.currentTarget.matches(':popover-open'))}
        >
          {tip}
        </div>,
        document.body,
      )}
    </>
  )
}

export function JokerCards({
  frame,
  effects,
}: {
  frame: PokerFrame
  effects: PokerReplayData['jokerEffects']
}) {
  if (!frame.jokers.length) return <small>暂无</small>
  return frame.jokers.map((name, i) => {
    if (name === '?') return <span key={i}>?</span>
    const info = effects[name]
    const hint = frame.jokerHints?.[i]
    return (
      <span key={i}>
        <CardInfo
          className="pr-joker"
          tip={
            <>
              <strong>{name}</strong> <small>{info.trigger}</small>
              <p>{info.effect}</p>
              {hint && <p className="pr-current">{hint}</p>}
            </>
          }
        >
          {name}
        </CardInfo>
      </span>
    )
  })
}

export function HandCards({ frame }: { frame: PokerFrame }) {
  return (
    <div className="pr-cards" aria-label="动作前手牌" role="group">
      {frame.hand.map((code, i) => {
        const order = frame.selected.indexOf(i)
        const selection = order < 0 ? '' : '，选牌顺序 ' + (order + 1)
        if (code === '?')
          return (
            <span
              key={i}
              role="img"
              className="pr-card"
              aria-label={'背面牌' + selection}
              data-selected={order >= 0}
            >
              ?
            </span>
          )
        const suit = code.slice(-1)
        const [symbol, name] = suits[suit]
        const rank = code.slice(0, -1)
        const before = frame.handModifiers[i]
        const applied = order < 0 ? undefined : frame.used?.applied
        const attrs: PokerModifiers = { ...before, ...applied }
        const enhancement = attrs.enhancement && enhancements[attrs.enhancement]
        const edition = attrs.edition && editions[attrs.edition]
        const seal = attrs.seal && seals[attrs.seal]
        const summary = [
          enhancement && enhancement[0] + '牌',
          edition && edition[0] + '版',
          seal && seal[0] + '蜡封',
          attrs.permaChips && '永久筹码 +' + attrs.permaChips,
          attrs.debuffed && '当前失效',
        ].filter(Boolean)
        const label = [name + rank + selection, ...summary].join('，')
        const tip = (
          <>
            <strong>
              {name} {rank}
            </strong>{' '}
            <small>{edition ? edition[0] : '基础'}版</small>
            {attrs.debuffed && <p className="pr-disabled">当前失效</p>}
            {applied && (
              <p className="pr-current">
                本步使用「{frame.used?.name}」
                {'enhancement' in applied ? '变为' + enhancement?.[0] + '牌' : '加盖' + seal?.[0] + '蜡封'}
              </p>
            )}
            {enhancement && (
              <p>
                <b>{enhancement[0]}牌</b>
                {enhancement[1]}
              </p>
            )}
            {edition && (
              <p>
                <b>{edition[0]}版</b>
                {edition[1]}
              </p>
            )}
            {seal && (
              <p>
                <b>{seal[0]}蜡封</b>
                {seal[1]}
              </p>
            )}
            {attrs.permaChips && <p>永久筹码 +{attrs.permaChips}</p>}
            {!summary.length && <p>无增强或蜡封</p>}
          </>
        )
        return (
          <CardInfo
            key={i}
            className="pr-card"
            aria-label={label}
            tip={tip}
            data-red={suit === 'H' || suit === 'D'}
            data-selected={order >= 0}
            data-enhancement={attrs.enhancement}
            data-seal={attrs.seal}
            data-edition={attrs.edition}
            data-debuffed={attrs.debuffed}
          >
            <span role="img" aria-label={label} className="pr-face">
              <b>{rank}</b>
              <i>{symbol}</i>
              {enhancement && <em>{enhancement[0]}</em>}
              {edition && <small>{edition[0]}</small>}
              {seal && <span className="pr-seal">{seal[0][0]}</span>}
            </span>
          </CardInfo>
        )
      })}
    </div>
  )
}
