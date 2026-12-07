/**
 * 志愿填报模拟的共享常量与小组件。
 *
 * 数据口径（与 microservices/volunteer-info 的 config 对齐）：
 * - A 类计划考 生物 / 地理 / 历史 / 道法；B 类计划考 生物 / 地理 / 物理 / 化学
 * - 等级 A+ > A > B+ > B > C，任意一科 C 会触发「公办与参公计划不可报」的限制
 */

export const YEARS = ['2026', '2025', '2024', '2023'] as const;

export const GRADE_OPTIONS = ['A+', 'A', 'B+', 'B', 'C'] as const;

export type GradeKey = 'bio' | 'geo' | 'his' | 'pol' | 'phy' | 'che';
export type PlanType = 'A' | 'B';

/** 计划类型 → 实际上要考的科目（前端表单、后端 SUBJECT_MAP 必须一致） */
export const SUBJECTS_BY_PLAN: Record<PlanType, { key: GradeKey; label: string }[]> = {
  A: [
    { key: 'bio', label: '生物' },
    { key: 'geo', label: '地理' },
    { key: 'his', label: '历史' },
    { key: 'pol', label: '道法' },
  ],
  B: [
    { key: 'bio', label: '生物' },
    { key: 'geo', label: '地理' },
    { key: 'phy', label: '物理' },
    { key: 'che', label: '化学' },
  ],
};

/** 筛选器统一样式（h-9，和搜索框同一高度，排一行不会高低不齐） */
export const selectCls =
  'h-9 rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-700 outline-none focus:border-brand-400 dark:border-slate-700/60 dark:bg-slate-900 dark:text-slate-200';

/** 导出 CSV：带 BOM，Excel 打开不乱码 */
export function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const esc = (v: string | number) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const csv = [headers, ...rows].map((r) => r.map(esc).join(',')).join('\n');
  const blob = new Blob([new TextEncoder().encode('\ufeff' + csv)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const defaultGrades = (plan: PlanType): Record<string, string> =>
  Object.fromEntries(SUBJECTS_BY_PLAN[plan].map((s) => [s.key, 'A']));

/** 微服务直接返回裸数组；历史包络 { rows: [] } 兼容保留 */
export const toRows = (r: unknown): any[] => (Array.isArray(r) ? r : ((r as any)?.rows || []));

/** 分差的正负号文本（+5 / -3 / 0） */
export const signed = (v: unknown): string => {
  const n = Number(v);
  if (!Number.isFinite(n)) return '-';
  return (n > 0 ? '+' : '') + n;
};

/** 空值统一的占位，表格里不要出现 blank 单元格 */
export const dash = (v: unknown): string => {
  if (v === null || v === undefined || v === '') return '-';
  const s = String(v).trim();
  return s === '' || s === '/' ? '-' : s;
};
