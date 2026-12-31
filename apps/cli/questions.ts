import { ensure } from '@llmbench/common'
import {
  importStructure,
  lockQuestionVersions,
  newQuestion,
  readQuestions,
  testQuestion,
} from '@llmbench/publishing/questions'
import { regrade } from '@llmbench/publishing/regrade'

export async function questionCommand(
  contentDir: string,
  cmd: string,
  id?: string,
  flags?: { type?: string; title?: string; id?: string },
) {
  if (cmd === 'import-structure') {
    ensure(id, '请提供工坊导出的 structure.json 路径')
    const created = importStructure(contentDir, id, flags?.id)
    console.log('已导入结构题', created.id, created.folder)
    return
  }
  if (cmd === 'new') {
    const created = newQuestion(contentDir, flags?.type, flags?.title)
    console.log('已创建草稿', created.folder, '完成后设置 status 为 active 并运行 questions check')
    return
  }
  if (cmd === 'regrade') {
    ensure(id, '请提供结果包路径')
    const result = await regrade(contentDir, id)
    console.log(JSON.stringify(result, null, 2))
    if (result.report.mismatch || result.report.incompatible) process.exitCode = 1
    return
  }
  ensure(
    ['list', 'inspect', 'check', 'test', 'lock'].includes(cmd),
    '用法：questions import-structure <文件> | list | inspect <题号> | new --type static|blackbox|custom | check | test [题号] | lock | regrade <结果包>',
  )
  if (cmd === 'lock') {
    const count = await lockQuestionVersions(contentDir)
    console.log('已记录', count, '道启用题目的版本')
    return
  }
  const { questions } = await readQuestions(contentDir)
  const selected = id
    ? questions.filter((q) => q.id === id)
    : questions.filter((q) => q.status !== 'retired')
  ensure(!id || selected.length, '找不到题目 ' + id)
  if (cmd === 'list') {
    for (const q of selected) console.log(q.id, q.title, q.type, q.status, 'v' + q.version)
    return
  }
  if (cmd === 'inspect') {
    ensure(id, '请选择题号')
    const q = selected[0]
    const info =
      q.type === 'static' ? { ...q, assets: q.assets.map(({ data: _, ...asset }) => asset) } : q
    console.log(JSON.stringify(info, null, 2))
    return
  }
  for (const q of selected) {
    await testQuestion(q)
    console.log(q.id, q.title, '用例与离线交卷通过')
  }
  console.log(selected.length, '道题目校验通过')
}
