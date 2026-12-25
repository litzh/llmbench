import '@llmbench/harness-ui/style.css'
import { createRoot } from 'react-dom/client'
import { AgentWorkspace } from '@llmbench/harness-ui'
import { useBrowserHost } from '@llmbench/harness-ui/browser'
import { useMemoryHost } from '@llmbench/harness-ui/memory'

function BrowserDemo() {
  return <AgentWorkspace host={useBrowserHost()} />
}

function MemoryDemo() {
  return <AgentWorkspace host={useMemoryHost()} />
}

const Demo = new URLSearchParams(location.search).has('memory') ? MemoryDemo : BrowserDemo
createRoot(document.getElementById('root')!).render(<Demo />)
