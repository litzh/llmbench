import { defineConfig } from 'astro/config'
import react from '@astrojs/react'

export default defineConfig({
  site: process.env.SITE_URL || 'https://litzh.github.io',
  base: process.env.BASE_PATH || '/llmbench/',
  trailingSlash: 'always',
  output: 'static',
  integrations: [react()],
  devToolbar: { enabled: false },
})
