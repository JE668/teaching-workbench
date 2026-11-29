import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function localDateStr(date?: Date): string {
  const d = date ?? new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function localNowISO(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${localDateStr(d)} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/**
 * 把后端存储的无时区日期串按北京时间（UTC+8）解析。
 * 后端用 datetime('now','+8 hours') 存挂钟串；若用 new Date(str)
 * 按浏览器本地时区解析，跨时区的机器会算错相对时间。
 */
function parseStoredDate(value: string): Date | null {
  if (!value) return null;
  // 纯数字串（无时区标记）：补上 +08:00 偏移解析
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    const [, y, mo, d, h = '0', mi = '0', s = '0'] = m;
    return new Date(Date.UTC(+y, +mo - 1, +d, +h - 8, +mi, +s));
  }
  const date = new Date(value);
  return isNaN(date.getTime()) ? null : date;
}

export function formatDate(dateString?: string | null): string {
  if (dateString === null || dateString === undefined || dateString === '') return '-';
  const date = parseStoredDate(dateString);
  if (!date) return dateString;
  return date.toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

export function relativeTime(dateString?: string | null): string {
  if (dateString === null || dateString === undefined || dateString === '') return '-';
  const date = parseStoredDate(dateString);
  if (!date) return dateString;
  const now = new Date();
  const diffS = Math.floor((now.getTime() - date.getTime()) / 1000);

  if (diffS < 60) return '刚刚';
  const diffMin = Math.floor(diffS / 60);
  if (diffMin < 60) return `${diffMin}分钟前`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH}小时前`;
  const diffD = Math.floor(diffH / 24);
  if (diffD < 30) return `${diffD}天前`;
  // 超过 30 天回退为绝对日期
  return date.toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

export function truncate(str: string, length: number): string {
  if (str.length <= length) return str;
  return str.slice(0, length) + '...';
}

/**
 * 字数统计口径：不含空白与标点（与后端口径一致）。
 */
export function countWords(text: string): number {
  const cleaned = text.replace(/[\s\p{P}\p{S}]/gu, '');
  return Array.from(cleaned).length;
}

/**
 * 复制文本到剪贴板。安全上下文下用 Clipboard API，
 * 否则回退到 execCommand('copy')。成功返回 true，失败返回 false。
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export { clsx } from 'clsx';
export { twMerge } from 'tailwind-merge';
