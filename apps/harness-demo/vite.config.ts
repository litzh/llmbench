import { relative, resolve } from 'node:path'
import { defineConfig, normalizePath, type Plugin } from 'vite'

// Check resolved imports, including lazy chunks and Web Workers.
function checkDependencies(): Plugin {
  const root = resolve(import.meta.dirname, '../..')
  const allowed = [
    'apps/harness-demo/',
    'packages/common/',
    'packages/model/',
    'packages/harness/',
    'packages/harness-ui/',
  ]
  return {
    name: 'check-harness-demo-dependencies',
    apply: 'build',
    generateBundle() {
      for (const id of this.getModuleIds()) {
        const path = normalizePath(relative(root, id))
        const workspace = /^(apps|packages|domains|games|content|tools)\//.test(path)
        const audio = /node_modules\/(@strudel|superdough)\//.test(path)
        if (audio || (workspace && !allowed.some((prefix) => path.startsWith(prefix))))
          this.error('独立 Agent 示例引入了额外模块 ' + path)
      }
    },
  }
}

export default defineConfig({
  base: '/harness-demo/',
  plugins: [checkDependencies()],
  worker: { plugins: () => [checkDependencies()] },
})
