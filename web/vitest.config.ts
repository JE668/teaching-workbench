import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'src/shared'),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
    restoreMocks: true,
    // jsdom 环境创建占默认池约 1/3 耗时（107 个文件各建一次）。
    // vmThreads 保持每文件隔离，但环境创建成本大幅下降：实测 599 用例
    // 8.99s -> 5.09s（-43%）。CI 仍用 --pool=forks 显式覆盖（保守不动），
    // 本地开发与本地覆盖率走这里。
    pool: 'vmThreads',
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'json-summary'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/*.test.{ts,tsx}',
        'src/**/*.d.ts',
        'src/main.tsx',
        'src/test/**',
        // 根目录 shared/ 的镜像副本：覆盖率由它自己的单元测试负责，
        // 在前后端各算一次只会让两边数字互相打架。
        'src/shared/**',
      ],
      // include 覆盖 src 下全部源码（含从未被用例 import 的文件，按 0% 计），
      // 所以数字比「只统计被加载文件」更严格也更诚实。
      // 门槛 = 当前实测值（行 60.5 / 语句 58.3 / 函数 50.4 / 分支 48.8）下压约 1.5 个点，
      // 目的是「防倒退」而不是刷数字：新代码掉下去会让 CI 红，想提高再逐步上调。
      thresholds: { lines: 59, statements: 57, functions: 49, branches: 47 },
    },
  },
});
