import { defineConfig } from '@playwright/test'
const url = 'http://127.0.0.1:4337/llmbench/'
export default defineConfig({
  testDir: 'tests',
  reporter: process.env.GITHUB_ACTIONS ? [['dot'], ['github']] : undefined,
  workers: 1,
  timeout: 30000,
  expect: { timeout: 5000 },
  use: { baseURL: url, launchOptions: { executablePath: process.env.CHROMIUM_BIN } },
  webServer: {
    command: 'npm run preview -- --port 4337 --ignore-lock',
    url,
    timeout: 25000,
    reuseExistingServer: false,
  },
})
