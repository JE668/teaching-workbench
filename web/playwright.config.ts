import { defineConfig } from '@playwright/test';

const AI_PORT = 3999; // 模拟 SenseNova
const API_PORT = 3111; // 后端（避开开发常用的 3000）
const WEB_PORT = 4173; // 前端 preview
const VOLUNTEER_PORT = 5932; // 志愿填报 Flask 微服务
const TEACHING_DATA_PORT = 5931; // 教学数据 Flask 微服务

const AI_URL = 'http://127.0.0.1:' + AI_PORT;
const API_URL = 'http://127.0.0.1:' + API_PORT;
const WEB_URL = 'http://127.0.0.1:' + WEB_PORT;

// 微服务共用一个 venv；venv 缺失（全新 checkout）时先自举，避免 e2e:full 单命令失效
const VENV_BOOTSTRAP =
  'test -x ../server/microservices/.venv/bin/python || (python3 -m venv ../server/microservices/.venv && ../server/microservices/.venv/bin/pip install --quiet -r ../server/microservices/teaching-data-tool/requirements.txt)';

const isCI = !!process.env.CI;

export default defineConfig({
  testDir: './e2e',
  testIgnore: ['**/smoke.spec.ts'],
  timeout: 60_000,
  expect: { timeout: 10_000 },

  // 用例共享同一个后端与数据库，串行执行避免相互干扰
  fullyParallel: false,
  workers: 1,
  retries: isCI ? 1 : 0,
  forbidOnly: isCI,

  // 第一个 project 先跑环境哨兵：断言 3111 上是 test 模式后端。
  // 挡住「残留后端被 reuseExistingServer 静默复用 → 内置目录被灌进库 →
  // 一批行数断言离奇崩掉」的本地环境事故（真实发生过）。
  projects: [
    { name: 'env-guard', testMatch: /00-env-guard\.spec\.ts/ },
    { name: 'e2e', testMatch: /specs\/.*\.spec\.ts/, dependencies: ['env-guard'] },
  ],

  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : [['list']],

  use: {
    baseURL: WEB_URL,
    // 复用系统 Chrome，不下载 Playwright 自带浏览器
    // （macOS 13 已不被新版 Playwright 支持；CI 的 ubuntu runner 自带 Chrome）
    // E2E_CHROME_PATH：本地/沙箱没有系统 Chrome 时，指向 Chrome for Testing 的可执行文件
    ...(process.env.E2E_CHROME_PATH ? { executablePath: process.env.E2E_CHROME_PATH } : { channel: 'chrome' as const }),
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },

  webServer: [
    {
      command: 'node e2e/mock-sensenova.cjs',
      url: AI_URL + '/health',
      reuseExistingServer: false,
      stdout: 'ignore',
      stderr: 'pipe',
      env: {
        MOCK_PORT: String(AI_PORT),
        // 放慢流式节奏，使"逐字出现"可被稳定观测（默认 25ms 太快，采样会扑空）
        MOCK_CHUNK_DELAY_MS: '150',
      },
    },
    {
      command: 'npm --prefix ../server run start',
      url: API_URL + '/health',
      reuseExistingServer: false,
      stdout: 'ignore',
      stderr: 'pipe',
      env: {
        NODE_ENV: 'test',
        // 后端启动时自清 .e2e-data，全新库起步（见 server/src/index.ts）
        E2E_FRESH_DB: '1',
        PORT: String(API_PORT),
        HOST: '127.0.0.1',
        // 数据落在独立目录，不碰开发数据
        DATA_DIR: '../server/.e2e-data',
        JWT_SECRET: 'e2e-only-secret',
        SENSENOVA_API_KEY: 'e2e-key',
        SENSENOVA_BASE_URL: AI_URL + '/v1',
        SENSENOVA_REASONING_EFFORT: 'none',
        DEFAULT_ADMIN_USER: 'admin',
        DEFAULT_ADMIN_PASS: 'e2e-admin-pass',
        // 公开注册生产默认关闭；E2E 里大量用例通过 /api/auth/register 创建干净账号
        ALLOW_REGISTRATION: '1',
        CORS_ORIGINS: '',
      },
    },
    {
      command: 'npm run preview -- --port ' + WEB_PORT + ' --strictPort',
      url: WEB_URL,
      reuseExistingServer: false,
      stdout: 'ignore',
      stderr: 'pipe',
      env: { E2E_API_TARGET: API_URL },
    },
    // 志愿填报微服务（静态 JSON 数据，2023-2026 中山数据）
    {
      command:
        'bash -c "' +
        VENV_BOOTSTRAP +
        '; cd ../server/microservices/volunteer-info && PORT=' +
        VOLUNTEER_PORT +
        ' ../.venv/bin/python app.py"',
      url: 'http://127.0.0.1:' + VOLUNTEER_PORT + '/api/volunteer/health',
      reuseExistingServer: false,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    // 教学数据微服务（pandas 重依赖，venv 自举较慢时首次 e2e 会多花一两分钟）
    {
      command:
        'bash -c "' +
        VENV_BOOTSTRAP +
        '; cd ../server/microservices/teaching-data-tool && PORT=' +
        TEACHING_DATA_PORT +
        ' ../.venv/bin/python data_tool.py"',
      url: 'http://127.0.0.1:' + TEACHING_DATA_PORT + '/api/teaching-data/health',
      reuseExistingServer: false,
      stdout: 'ignore',
      stderr: 'pipe',
    },
  ],
});
