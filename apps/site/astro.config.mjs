import { defineConfig } from 'astro/config'
import react from '@astrojs/react'

export default defineConfig({
  site: process.env.SITE_URL || 'https://litzh.github.io',
  base: process.env.BASE_PATH || '/llmbench/',
  trailingSlash: 'always',
  output: 'static',
  integrations: [react()],
  vite: {
    // Keep Worker URLs relative to their modules.
    optimizeDeps: { exclude: ['switch', 'blackbox', 'strudel-ear', 'web-harness'] },
  },
  devToolbar: { enabled: false },
})
