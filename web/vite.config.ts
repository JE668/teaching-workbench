import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// 后端地址：E2E 场景下通过环境变量指向测试实例
// 开发/预览时的后端地址。
// 优先读 VITE_API_TARGET（直观）；保留 E2E_API_TARGET 兼容既有脚本。
// 注意默认值 3000 可能与本机其它项目冲突，必要时用环境变量覆盖：
//   VITE_API_TARGET=http://localhost:3010 npm run dev
const API_TARGET = process.env.VITE_API_TARGET || process.env.E2E_API_TARGET || 'http://localhost:3000';

const proxy = {
  '/api': { target: API_TARGET, changeOrigin: true },
  '/uploads': { target: API_TARGET, changeOrigin: true },
  // Docker/NAS 探活端点。dev 下手动打开 /health 也能看到真实状态。
  '/health': { target: API_TARGET, changeOrigin: true },
};

// W9: 生产构建时注入 CSP meta 标签（防 XSS 注入的最坏情况）。
// 长期方案：服务端下 httpOnly cookie + Set-Cookie CSP header。
// dev 不注入以保留 Vite HMR；build/preview 走这份。
const CSP_META =
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline' data:; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'\">";
const injectCsp = (): Plugin => ({
  name: 'inject-csp-meta',
  apply: 'build',
  transformIndexHtml(html) {
    return html.replace('<!--%CSP_META%-->', CSP_META);
  },
});

export default defineConfig({
  plugins: [react(), injectCsp()],
  resolve: {
    alias: [
      // 优先用 src/shared 内的镜像副本（Docker 构建上下文里只有 web/，
      // CI 在构建前 cp -r shared web/src/shared）；本地兜底回仓库根 shared/
      { find: '@shared', replacement: path.resolve(import.meta.dirname, 'src/shared') },
      { find: '@shared', replacement: path.resolve(import.meta.dirname, '../shared') },
    ],
  },
  // 路由级分包之后，再手动切一层 vendor，避免每个页面 chunk 都各自重复打包 react。
  // 注意：这里只放「稳定不变的第三方库」。
  // 业务模块（含 framer-motion，被多个页面共享）交给 Rollup 的动态分块处理，
  // 强行指定会触发 "Manually-specified chunks contain circular dependencies" 警告。
  build: {
    // FUSE 挂载盘等禁止 unlink 的环境下，清空 dist 会 EPERM。
    // 改为构建前不强制清空（emptyOutDir 默认行为改为覆盖写入）。
    emptyOutDir: false,
    rollupOptions: {
      output: {
        // Vite 8 (rolldown) 只接受函数形式的 manualChunks
        manualChunks(id: string) {
          if (id.includes('node_modules/lucide-react')) return 'icons';
          if (
            id.includes('node_modules/react') ||
            id.includes('node_modules/react-dom') ||
            id.includes('node_modules/react-router')
          )
            return 'react';
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy,
  },
  // 供 E2E 使用：以生产构建产物启动，并同样反代 API
  // 注意：必须显式指定 host，否则 vite preview 只监听 IPv6 [::1]，
  // 导致走 IPv4 的服务探活（如 Playwright）一直等不到就绪。
  preview: {
    host: '127.0.0.1',
    port: 4173,
    proxy,
  },
});
