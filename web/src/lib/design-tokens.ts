/**
 * 设计令牌 - 统一的设计语言
 * 所有颜色、间距、圆角、阴影、动画等设计决策的单一事实来源
 */

// ============ 色彩系统 ============
export const colors = {
  // 品牌色 - 专业教育蓝紫渐变
  brand: {
    50: '#f0f4ff',
    100: '#e0e9ff',
    200: '#c7d7fe',
    300: '#a5bdfd',
    400: '#819bfd', // 与 design-tokens.css 对齐（原 #819bfb 是手误，CSS 里一直是 d）
    500: '#6366f1', // 主品牌色
    600: '#4f46e5',
    700: '#4338ca',
    800: '#3730a3',
    900: '#312e81',
    950: '#1e1b4b',
  },

  // 语义色
  semantic: {
    success: {
      50: '#f0fdf4',
      100: '#dcfce7',
      500: '#22c55e',
      600: '#16a34a',
      700: '#15803d',
    },
    warning: {
      50: '#fffbeb',
      100: '#fef3c7',
      500: '#f59e0b',
      600: '#d97706',
      700: '#b45309',
    },
    danger: {
      50: '#fef2f2',
      100: '#fee2e2',
      500: '#ef4444',
      600: '#dc2626',
      700: '#b91c1c',
    },
    info: {
      50: '#eff6ff',
      100: '#dbeafe',
      500: '#3b82f6',
      600: '#2563eb',
      700: '#1d4ed8',
    },
  },

  // 中性色 - 精心调校的灰度
  neutral: {
    0: '#ffffff',
    25: '#fcfcfd',
    50: '#f8fafc',
    100: '#f1f5f9',
    200: '#e2e8f0',
    300: '#cbd5e1',
    400: '#94a3b8',
    500: '#64748b',
    600: '#475569',
    700: '#334155',
    800: '#1e293b',
    900: '#0f172a',
    950: '#020617',
  },

  // 背景层级
  bg: {
    primary: '#ffffff',
    secondary: '#f8fafc',
    tertiary: '#f1f5f9',
    inverse: '#0f172a',
    brand: '#f0f4ff',
    brandHover: '#e0e9ff',
  },

  // 边框
  border: {
    light: '#e2e8f0',
    DEFAULT: '#cbd5e1',
    dark: '#94a3b8',
    focus: '#6366f1',
  },

  // 文字
  text: {
    primary: '#0f172a',
    secondary: '#475569',
    tertiary: '#94a3b8',
    inverse: '#ffffff',
    muted: '#94a3b8',
    link: '#6366f1',
    linkHover: '#4f46e5',
  },
} as const;

// ============ 间距系统 ============
export const spacing = {
  0: '0',
  1: '0.25rem',   // 4px
  2: '0.5rem',    // 8px
  3: '0.75rem',   // 12px
  4: '1rem',      // 16px
  5: '1.25rem',   // 20px
  6: '1.5rem',    // 24px
  8: '2rem',      // 32px
  10: '2.5rem',   // 40px
  12: '3rem',     // 48px
  16: '4rem',     // 64px
  20: '5rem',     // 80px
  24: '6rem',     // 96px
} as const;

// ============ 圆角系统 ============
export const radius = {
  none: '0',
  xs: '0.25rem',    // 4px
  sm: '0.375rem',   // 6px
  md: '0.5rem',     // 8px
  lg: '0.75rem',    // 12px
  xl: '1rem',       // 16px
  '2xl': '1.25rem', // 20px
  '3xl': '1.5rem',  // 24px
  full: '9999px',
} as const;

// ============ 阴影系统 ============
export const shadows = {
  none: 'none',
  xs: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
  sm: '0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)',
  md: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)',
  lg: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)',
  xl: '0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)',
  '2xl': '0 25px 50px -12px rgb(0 0 0 / 0.25)',
  inner: 'inset 0 2px 4px 0 rgb(0 0 0 / 0.05)',

  // 特殊阴影
  card: '0 1px 3px 0 rgb(0 0 0 / 0.08), 0 1px 2px -1px rgb(0 0 0 / 0.08)',
  cardHover: '0 4px 12px 0 rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)',
  dropdown: '0 10px 40px -10px rgb(0 0 0 / 0.15), 0 2px 10px -2px rgb(0 0 0 / 0.1)',
  modal: '0 25px 50px -12px rgb(0 0 0 / 0.25)',
  glow: '0 0 0 1px #6366f1, 0 0 20px 5px rgb(99 102 241 / 0.3)',
  glowSuccess: '0 0 0 1px #22c55e, 0 0 20px 5px rgb(34 197 94 / 0.3)',
  glowWarning: '0 0 0 1px #f59e0b, 0 0 20px 5px rgb(245 158 11 / 0.3)',
  glowDanger: '0 0 0 1px #ef4444, 0 0 20px 5px rgb(239 68 68 / 0.3)',
} as const;

// ============ 字体系统 ============
export const typography = {
  fontFamily: {
    // 与 design-tokens.css 的 --font-sans / --font-mono 保持一致（两者都在 :root 中定义）。
    // 注意：不要写 'var(--font-sans), ...' 这种把变量当普通值拼接的形式——一旦变量缺失，
    // 整条 font-family 会失效并回退到浏览器默认衬线体（见 --font-sans 缺失导致的全站 Times 事故）。
    sans: 'var(--font-sans)',
    mono: 'var(--font-mono)',
  },

  fontSize: {
    '2xs': '0.625rem',   // 10px
    xs: '0.75rem',       // 12px
    sm: '0.875rem',      // 14px
    base: '1rem',        // 16px
    lg: '1.125rem',      // 18px
    xl: '1.25rem',       // 20px
    '2xl': '1.5rem',     // 24px
    '3xl': '1.875rem',   // 30px
    '4xl': '2.25rem',    // 36px
    '5xl': '3rem',       // 48px
    '6xl': '3.75rem',    // 60px
  },

  fontWeight: {
    normal: '400',
    medium: '500',
    semibold: '600',
    bold: '700',
    extrabold: '800',
  },

  lineHeight: {
    tight: '1.25',
    snug: '1.375',
    normal: '1.5',
    relaxed: '1.625',
    loose: '2',
  },

  letterSpacing: {
    tighter: '-0.05em',
    tight: '-0.025em',
    normal: '0',
    wide: '0.025em',
    wider: '0.05em',
    widest: '0.1em',
  },
} as const;

// ============ 动画系统 ============
export const animation = {
  duration: {
    instant: '0ms',
    fast: '150ms',
    normal: '200ms',
    slow: '300ms',
    slower: '500ms',
  },

  easing: {
    linear: 'linear',
    in: 'cubic-bezier(0.4, 0, 1, 1)',
    out: 'cubic-bezier(0, 0, 0.2, 1)',
    inOut: 'cubic-bezier(0.4, 0, 0.2, 1)',
    // 弹性缓动
    spring: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
    bounce: 'cubic-bezier(0.68, -0.55, 0.265, 1.55)',
  },

  // 常用动画组合
  transitions: {
    fast: '150ms cubic-bezier(0.4, 0, 0.2, 1)',
    normal: '200ms cubic-bezier(0.4, 0, 0.2, 1)',
    slow: '300ms cubic-bezier(0.4, 0, 0.2, 1)',
    spring: '300ms cubic-bezier(0.34, 1.56, 0.64, 1)',
    bounce: '500ms cubic-bezier(0.68, -0.55, 0.265, 1.55)', // 500ms = duration.slower，别写不进 duration 的野值
  },
} as const;

// ============ 层级系统 ============
export const zIndex = {
  hide: -1,
  base: 0,
  dropdown: 1000,
  sticky: 1100,
  modal: 1300,
  popover: 1400,
  tooltip: 1500,
  toast: 1700,
} as const;

// ============ 断点系统 ============
export const breakpoints = {
  xs: '320px',
  sm: '640px',
  md: '768px',
  lg: '1024px',
  xl: '1280px',
  '2xl': '1536px',
} as const;

// ============ 组件尺寸规范 ============
export const componentSizes = {
  button: {
    xs: { height: '28px', padding: '0 8px', fontSize: '12px', gap: '4px' },
    sm: { height: '36px', padding: '0 12px', fontSize: '13px', gap: '6px' },
    md: { height: '44px', padding: '0 16px', fontSize: '14px', gap: '8px' },
    lg: { height: '52px', padding: '0 24px', fontSize: '15px', gap: '10px' },
    xl: { height: '60px', padding: '0 32px', fontSize: '16px', gap: '12px' },
  },
  input: {
    xs: { height: '28px', padding: '0 8px', fontSize: '12px' },
    sm: { height: '36px', padding: '0 12px', fontSize: '13px' },
    md: { height: '44px', padding: '0 14px', fontSize: '14px' },
    lg: { height: '52px', padding: '0 16px', fontSize: '15px' },
  },
  card: {
    padding: {
      sm: '12px',
      md: '16px',
      lg: '24px',
    },
  },
  icon: {
    xs: '12px',
    sm: '16px',
    md: '20px',
    lg: '24px',
    xl: '28px',
    '2xl': '32px',
  },
  avatar: {
    xs: '24px',
    sm: '32px',
    md: '40px',
    lg: '48px',
    xl: '56px',
    '2xl': '72px',
  },
} as const;

// ============ 网格系统 ============
export const grid = {
  container: {
    maxWidth: '1400px',
    padding: '1rem',
    paddingSm: '1.5rem',
    paddingLg: '2rem',
  },
  columns: 12,
  gap: '1.5rem',
  gapSm: '1rem',
  gapLg: '2rem',
} as const;

// ============ 导出统一的设计系统 ============
export const designSystem = {
  colors,
  spacing,
  radius,
  shadows,
  typography,
  animation,
  zIndex,
  breakpoints,
  componentSizes,
  grid,
} as const;

export type DesignSystem = typeof designSystem;