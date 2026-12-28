import type { Report, SessionView } from '@llmbench/local/store'
import { number } from 'switch/ui/arena'

export const statuses = {
  running: '执行中',
  queued: '排队中',
  completed: '已完成',
  failed: '失败',
  skipped: '已跳过',
}

export const time = (date: string) =>
  new Date(date).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })

export function state(s: SessionView) {
  if (s.evaluation?.status === 'running') return s.project === 'html' ? '取证中' : '复测中'
  return s.closedAt ? '已关闭' : s.final ? '已冻结' : s.busy ? '测试中' : '开放中'
}

export const version = (s: SessionView, r: Report) =>
  'V' + number(s.reports.length - s.reports.findIndex((x) => x.testId === r.testId))
