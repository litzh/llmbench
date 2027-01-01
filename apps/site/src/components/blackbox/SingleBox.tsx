import { useState } from 'react'
import { ArrowUpRight, Download, LoaderCircle, RotateCcw, Square } from 'lucide-react'
import type { Puzzle } from '@llmbench/blackbox/puzzles'
import { Log, Pair, Practice, TrialView, newPlay } from 'blackbox/ui'
import { benchUrl, download, type Benchmark } from '../../lib/data'
import { boxPayload, type Library } from '../../lib/local'
import { useModelLabels } from '../../lib/model'
import ModelTest from '../ModelTest'
import { Dialog } from '../ui'
import { puzzles } from './registry'
import { useBoxRun } from './useBoxRun'
import 'blackbox/ui/style.css'
import './single-box.css'

interface Props {
  b: Benchmark
  lib: Library
  nativeId: string
  code: string
  setup: boolean
  closeSetup: () => void
  onBusy: (busy: boolean) => void
  onNext?: () => void
}

export default function SingleBox(props: Props) {
  const p = puzzles.find((q) => q.id === props.nativeId)
  if (!p) return <p role="alert">未找到这道黑盒题，请刷新题库。</p>
  return <BoxPanel key={p.id} p={p} {...props} />
}

function BoxPanel({ p, b, lib, code, setup, closeSetup, onBusy, onNext }: Props & { p: Puzzle }) {
  const { modelLabel } = useModelLabels()
  const { run, record, view, notice, notify, live, elapsed, checking, running, stop } = useBoxRun(
    b,
    lib,
    { onBusy },
  )
  const [play, setPlay] = useState(() => newPlay(p))
  const [resetting, reset] = useState(false)
  const trial = record?.trials[0]
  const saved = record && lib.records.some((r) => r.id === record.id)
  return (
    <div className={'bx single-box' + (onNext ? '' : ' no-next')}>
      <div className="row single-box-bar">
        <strong>{record ? modelLabel(record) : running ? '模型测试中' : '手动试玩'}</strong>
        <div className="actions">
          {running ? (
            <button className="danger" onClick={stop}>
              <Square />
              停止测试
            </button>
          ) : record ? (
            <>
              {saved ? (
                <a href={benchUrl(b.id) + '?local=' + record.id}>
                  查看记录
                  <ArrowUpRight size={15} />
                </a>
              ) : (
                <button
                  className="text"
                  onClick={() =>
                    download(
                      'blackbox-' + record.id + '.json',
                      JSON.stringify(boxPayload(record), null, 2),
                    )
                  }
                >
                  <Download />
                  下载记录
                </button>
              )}
              <button
                className="text"
                onClick={() => {
                  view(undefined)
                  notify('')
                }}
              >
                返回试玩
              </button>
            </>
          ) : (
            <button className="text" onClick={() => reset(true)}>
              <RotateCcw />
              重开
            </button>
          )}
        </div>
      </div>
      {notice && <p role="status">{notice}</p>}
      <div className="bx-examples">
        {p.examples.map((pair, i) => (
          <Pair key={i} pair={pair} />
        ))}
      </div>
      {running ? (
        <>
          <div className="bx-sealed" role="status">
            <LoaderCircle className="bx-loader" />
            {checking ? '程序复测中' : live?.sealed ? '已领卷 · 正在作答' : '正在探索'} · 已查询{' '}
            {live?.log.length ?? 0}/{p.limit} 次 · 请求 {live?.requests ?? 0} · {elapsed} 秒
          </div>
          {live && <Log state={live} />}
        </>
      ) : trial ? (
        <TrialView p={p} trial={trial} />
      ) : (
        <Practice p={p} play={play} set={setPlay} next={onNext ?? (() => {})} />
      )}
      {setup && !running && (
        <ModelTest
          b={b}
          initialScope={p.id}
          scopes={[
            {
              id: p.id,
              label: code + ' · 仅本题',
              ids: [p.id],
              requests: p.limit + 1,
            },
          ]}
          authors={p.author ? { [p.id]: p.author.model } : undefined}
          requestsFor={(ids) => ids.length * (p.limit + 1)}
          close={closeSetup}
          run={(config) => {
            closeSetup()
            return run(config)
          }}
        />
      )}
      {resetting && (
        <Dialog title="重开这一题" close={() => reset(false)}>
          <p>本题的手动查询和作答记录将被清空。</p>
          <div className="bottomActions row">
            <button onClick={() => reset(false)}>取消</button>
            <button
              className="primary"
              onClick={() => {
                setPlay(newPlay(p))
                notify('')
                reset(false)
              }}
            >
              确认重开
            </button>
          </div>
        </Dialog>
      )}
    </div>
  )
}
