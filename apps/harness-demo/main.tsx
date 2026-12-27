import 'web-harness/ui/style.css'
import { createRoot } from 'react-dom/client'
import { AgentWorkspace } from 'web-harness/ui'
import { useBrowserHost } from 'web-harness/ui/browser'
import { useMemoryHost } from 'web-harness/ui/memory'

function BrowserDemo() {
  return <AgentWorkspace host={useBrowserHost()} />
}

function MemoryDemo() {
  return <AgentWorkspace host={useMemoryHost()} />
}

const Demo = new URLSearchParams(location.search).has('memory') ? MemoryDemo : BrowserDemo
createRoot(document.getElementById('root')!).render(<Demo />)
