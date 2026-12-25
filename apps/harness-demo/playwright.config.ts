import { defineConfig } from '@playwright/test'

const url = 'http://127.0.0.1:4347/harness-demo/'

export default defineConfig({
  testDir: 'tests',
  outputDir: '../../test-results/harness-demo',
  reporter: process.env.GITHUB_ACTIONS ? [['dot'], ['github']] : undefined,
  workers: 1,
  use: { baseURL: url, launchOptions: { executablePath: process.env.CHROMIUM_BIN } },
  webServer: {
    command: 'npm run preview -- --port 4347 --strictPort --bypass-lock',
    url,
    reuseExistingServer: false,
  },
})
