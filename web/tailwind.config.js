/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  // class 策略：由 useTheme + index.html 的防闪烁脚本把 light/dark 类挂在 <html> 上，
  // 而不是跟随系统媒体查询——用户手动选择后不再被系统偏好覆盖。
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: [
          'Inter',
          '-apple-system',
          'BlinkMacSystemFont',
          'PingFang SC',
          'Hiragino Sans GB',
          'Microsoft YaHei',
          'sans-serif',
        ],
      },
      colors: {
        brand: {
          50: '#eef2ff',
          100: '#e0e7ff',
          200: '#c7d2fe',
          300: '#a5b4fc',
          400: '#818cf8',
          500: '#6366f1',
          600: '#4f46e5',
          700: '#4338ca',
          800: '#3730a3',
          900: '#312e81',
          950: '#1e1b4b',
        },
      },
      boxShadow: {
        // v4 把阴影刻度整体上移了一档（旧的 shadow 变成 shadow-sm）。
        // 这里把 v3 的量值原样钉住，迁移就只是换加载方式，不让任何一处阴影变重。
        sm: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
        DEFAULT: '0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)',
        md: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)',
        lg: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)',
        xl: '0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)',
        '2xl': '0 25px 50px -12px rgb(0 0 0 / 0.25)',
        soft: '0 1px 2px 0 rgb(15 23 42 / 0.04), 0 1px 3px 0 rgb(15 23 42 / 0.06)',
        card: '0 1px 3px 0 rgb(15 23 42 / 0.04), 0 4px 12px -2px rgb(15 23 42 / 0.06)',
        // KpiCard 一直在用 hover:shadow-card-hover，但 config 从来没定义过这个键，
        // 类名一直是空转（v3 时代就不生效）。补上，顺手让悬停真的有反馈。
        'card-hover': '0 4px 12px 0 rgb(15 23 42 / 0.10), 0 2px 4px -2px rgb(15 23 42 / 0.10)',
        lift: '0 8px 24px -6px rgb(79 70 229 / 0.18), 0 2px 6px -2px rgb(15 23 42 / 0.08)',
        glow: '0 0 0 1px rgb(99 102 241 / 0.12), 0 8px 28px -8px rgb(99 102 241 / 0.35)',
      },
      borderRadius: {
        // 钉住 v3 的 rounded-sm（2px）。v4 的 rounded-sm 走 var(--radius-sm)，
        // 而本项目 design-tokens.css 里 --radius-sm 是 6px 且未进 @layer，
        // 会盖过 theme 变量——图例小方块（8~12px）会被磨成近圆形。
        sm: '0.125rem',
        xl: '0.75rem',
        '2xl': 'var(--dashboard-radius, 1rem)',
        '3xl': '1.25rem',
      },
      keyframes: {
        // 入场动画的 100% 帧刻意不写 transform：配合 fill-mode 'both'，动画结束后
        // transform 会回落到元素基值 none，不残留 translateY(0)/scale(1)。
        // 残留的非 none transform 会把元素变成 containing block，劫持内部
        // position:fixed 后代（弹窗、抽屉、侧栏）随内容滚动、定位错乱。
        'fade-up': {
          '0%': { opacity: '0', transform: 'translateY(8px)' },
          '100%': { opacity: '1' },
        },
        'fade-in': {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        'scale-in': {
          '0%': { opacity: '0', transform: 'scale(0.96)' },
          '100%': { opacity: '1' },
        },
        shimmer: {
          '100%': { transform: 'translateX(100%)' },
        },
        float: {
          '0%, 100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-6px)' },
        },
      },
      animation: {
        'fade-up': 'fade-up 0.4s cubic-bezier(0.16, 1, 0.3, 1) both',
        'fade-in': 'fade-in 0.3s ease-out both',
        'scale-in': 'scale-in 0.2s cubic-bezier(0.16, 1, 0.3, 1) both',
        shimmer: 'shimmer 1.6s infinite',
        float: 'float 4s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
