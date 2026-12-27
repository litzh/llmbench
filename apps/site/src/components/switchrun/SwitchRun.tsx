import { useEffect, useState } from 'react'
import { RunGame, type RunGameProps } from 'switch/ui'
import { VERSION } from 'switch/run/game'
import { levels } from 'switch/run/levels'
import { challengeTarget } from '@llmbench/switchrun/arena'

type Props = { challenges: NonNullable<RunGameProps['challenges']>; back: string }

export default function SwitchRun({ challenges, back }: Props) {
  // The site owns its permalink format and its existing local saves.
  const [params, setParams] = useState<URLSearchParams>()
  useEffect(() => setParams(new URLSearchParams(window.location.search)), [])
  if (!params) return null

  const example = params.get('example')
  const practice = levels.findIndex((_, i) => 'practice-' + (i + 1) === example)
  const extra = challenges.findIndex((c) => c.id === example)
  const index =
    extra >= 0 ? levels.length + extra : practice >= 0 ? practice : Number(params.get('level')) - 1
  const editor = params.get('editor') === '1'
  const manual = extra >= 0 || practice >= 0 || editor
  return (
    <RunGame
      challenges={challenges}
      initial={{
        index,
        editor,
        manual,
        blank: params.get('blank') === '1',
        play: params.get('play') === '1',
        files: params.get('files') === '1',
        solve: params.get('solve') === '1',
        compare: params.get('compare') === '1',
      }}
      draftKey={'llmbench.switchrun.draft.' + VERSION}
      difficulty={{ goal: '至少 2 项未解或超时', evaluate: challengeTarget }}
      back={(id) => ({
        label: '返回 Switch · Run 评测',
        href: back + (id ? '?example=' + id + '#maps' : '#designer/manual'),
      })}
      mapHelp={
        <>
          打开「关卡文件」可导出当前主路线的地图包。请仅交给组织者。
          <a href={back + '#designer/zip'} target="_blank" rel="noopener">
            查看本地验收步骤 ↗
          </a>
        </>
      }
      onLevelChange={(i, id) => {
        const url = new URL(window.location.href)
        for (const name of [
          'example',
          'level',
          'play',
          'solve',
          'compare',
          'files',
          'editor',
          'blank',
        ])
          url.searchParams.delete(name)
        if (id && manual) url.searchParams.set('example', id)
        else if (id && i > 0) url.searchParams.set('level', String(i + 1))
        window.history.replaceState(window.history.state, '', url)
      }}
    />
  )
}
