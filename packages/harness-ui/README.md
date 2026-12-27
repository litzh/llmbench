# 嵌入 Web Harness

独立组件和宿主接口由 [Web Harness](https://github.com/litzh/web-harness/blob/77db14cb415924d6521a2f2753ceee5aeecbb14f/docs/ui.md) 维护，安装及运行见 [开发文档](../../docs/development/README.md#独立验证-harness)。完整调试界面从 `web-harness/studio` 引入。平台按需使用 `web-harness/ui` 下的工作区、设置与回放组件。

```tsx
import { AgentWorkspace } from 'web-harness/ui'
import { useBrowserHost } from 'web-harness/ui/browser'
import 'web-harness/ui/style.css'

export function App() {
  const host = useBrowserHost()
  return (
    <main style={{ display: 'flex', height: '100dvh' }}>
      <AgentWorkspace host={host} />
    </main>
  )
}
```

用同样的参数渲染 `AgentChat` 可隐藏会话侧栏。需要自定义页面时可单独引入 `HarnessSettings` 和 `TraceViewer`。设置组件通过 `<AgentContext.Provider value={host}>` 获取宿主。基础样式表包含页面主题、表单、按钮及对话框的全局规则。

## 宿主接入

| 入口 | 执行和存储 |
| --- | --- |
| `useMemoryHost()`，从 `web-harness/ui/memory` 引入 | 浏览器 Worker 执行 QuickJS，页面重新加载后清空记录、选项和预设 |
| `useBrowserHost()`，从 `web-harness/ui/browser` 引入 | 浏览器 Worker 执行 QuickJS。会话沿用 IndexedDB 的 `llmbench-harness-v3` 和原表结构。连接和能力预设分别保存 |
| `createLocalHost(sessions, remote)` | 调用宿主的远程执行接口。控制台通过 HTTP 读写 Node.js 和 SQLite，密钥保留在服务端 |

自定义宿主实现 [AgentHost](https://github.com/litzh/web-harness/blob/77db14cb415924d6521a2f2753ceee5aeecbb14f/src/ui/agentHost.ts)。会话仓库负责读取摘要和完整记录，写入失败时向工作区报告错误。设置仓库保存默认值、预设和活动记录编号，恢复配置时由宿主重新绑定连接。连接提供方校验模型地址、选项和密钥。使用浏览器执行器时通过运行环境提供沙箱，使用远程服务时通过 `remote` 实现对话、停止、自测和活动查询。持久化配置使用 `SavedSetup`，不写入明文密钥。

[工作台](../workbench-ui/HarnessShell.tsx)通过 `render` 组合导航、批次、评测页面和备份对话框。独立应用不需要注册这些入口。网站和本地工作台复用[同一组操作](../../tests/agent-workspace.ts)验证配置、手动工具调用、中止和刷新回放。
