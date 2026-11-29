import zhCN from '../locales/zh-CN.json';

type LocaleMessages = typeof zhCN;

/** 当前支持的语言 */
export type SupportedLocale = 'zh-CN';

/** 语言包映射 */
const localeMap: Record<SupportedLocale, LocaleMessages> = {
  'zh-CN': zhCN,
};

/** 当前语言（可通过 localStorage 或 URL 切换） */
let currentLocale: SupportedLocale = 'zh-CN';

/** 设置当前语言 */
export function setLocale(locale: SupportedLocale) {
  currentLocale = locale;
  localStorage.setItem('app-locale', locale);
}

/** 获取当前语言 */
export function getLocale(): SupportedLocale {
  if (typeof window !== 'undefined') {
    const stored = localStorage.getItem('app-locale') as SupportedLocale;
    if (stored && localeMap[stored]) {
      currentLocale = stored;
    }
  }
  return currentLocale;
}

/** 获取当前语言的消息对象 */
export function getMessages(): LocaleMessages {
  return localeMap[getLocale()];
}

/**
 * 翻译函数
 * @param key 点号分隔的键路径，如 'common.save'、'followups.title'
 * @param params 占位符替换参数，如 { name: '张三' }
 */
export function t(key: string, params?: Record<string, string | number>): string {
  const messages = getMessages();
  const keys = key.split('.');
  let value: any = messages;

  for (const k of keys) {
    if (value && typeof value === 'object' && k in value) {
      value = value[k];
    } else {
      // 键不存在，返回键本身作为 fallback
      console.warn(`[i18n] Missing translation key: ${key}`);
      return key;
    }
  }

  if (typeof value !== 'string') {
    console.warn(`[i18n] Translation value is not string: ${key}`);
    return key;
  }

  // 简单占位符替换 {key}
  if (params) {
    return value.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? `{${k}}`));
  }

  return value;
}

/** 带命名空间的翻译 Hook（用于组件内） */
export function createTranslator(namespace: string) {
  return (key: string, params?: Record<string, string | number>) => t(`${namespace}.${key}`, params);
}

/** React Hook 版本（如果需要响应式语言切换） */
export function useTranslation(namespace?: string) {
  const translate = namespace ? createTranslator(namespace) : t;
  const locale = getLocale();

  return {
    t: translate,
    locale,
    setLocale,
    messages: getMessages(),
  };
}

// 初始化：从 localStorage 恢复语言
if (typeof window !== 'undefined') {
  const stored = localStorage.getItem('app-locale') as SupportedLocale;
  if (stored && localeMap[stored]) {
    currentLocale = stored;
  }
}