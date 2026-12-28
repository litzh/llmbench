import { useState } from 'react'
import { Upload } from 'lucide-react'
import type { SessionView } from '@llmbench/local/store'
import { uploadHtml } from './api'

export function HtmlUploadCard({
  s,
  refresh,
  notify,
}: {
  s: SessionView
  refresh: () => void
  notify: (info: string) => void
}) {
  const [freeze, setFreeze] = useState(true)
  const [uploading, setUploading] = useState(false)

  async function onPick(file: File) {
    setUploading(true)
    try {
      const updated = await uploadHtml(s.id, await file.arrayBuffer(), freeze)
      refresh()
      const report = updated.reports[0]
      if (report?.status !== 'completed' || !report.eligible)
        throw Error(report?.error || '作品未通过检查，请查看测试报告。')
      if (freeze && !updated.final) throw Error('作品已上传，但未能冻结，请检查测试报告。')
      notify(updated.final ? '已上传 HTML 并冻结提交' : '已上传 HTML 并完成检查')
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setUploading(false)
    }
  }

  return (
    <section className="panel lm-upload">
      <div className="am-line">
        <h2>
          <Upload />
          直接上传 HTML 作品
        </h2>
        <label className="lm-check">
          <input type="checkbox" checked={freeze} onChange={(e) => setFreeze(e.target.checked)} />
          通过检查后自动冻结
        </label>
      </div>
      <p>如果你已在外部让模型生成了单文件 HTML，可直接在此上传，无需再通过任务链接提交。</p>
      <label className="am-primary lm-filebtn">
        <Upload />
        {uploading ? '上传检查中…' : '选择 HTML 文件'}
        <input
          type="file"
          accept=".html,.htm,text/html"
          disabled={uploading}
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void onPick(f)
            e.target.value = ''
          }}
        />
      </label>
    </section>
  )
}
