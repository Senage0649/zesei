import { defineConfig } from '@playwright/test';

const PORT = 8123;
export default defineConfig({
  testDir: 'tests',
  timeout: 180000,
  expect: { timeout: 15000 },
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}/`,
    acceptDownloads: true,
    locale: 'ja-JP',
    launchOptions: {
      // CHROME_PATH を指定すると、そのChromeで動かす（未指定なら Playwright の Chromium）
      executablePath: process.env.CHROME_PATH || undefined,
      // 日本語のファイル名でダウンロードされるよう UTF-8 のロケールで起動する
      env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' },
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
    },
  },
  webServer: { command: `node tests/server.mjs`, port: PORT, reuseExistingServer: true, env: { PORT: String(PORT) } },
});
