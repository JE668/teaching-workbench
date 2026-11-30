// 报告编辑：列定义 / 月份工具等纯常量与纯函数（自 ReportEdit.tsx 拆出，行为不变）
import { ATTENDANCE_OPTIONS, DIFFICULTY_OPTIONS } from '../../types/reports';

export type CellKey =
  | 'seq'
  | 'content'
  | 'type'
  | 'score'
  | 'difficulty'
  | 'scheduled_at'
  | 'attendance'
  | 'notes_done'
  | 'mistakes_done'
  | 'homework_done'
  | 'exam';

export const SUMMARY_COLS: { key: CellKey; label: string; width: string; list?: string[] }[] = [
  { key: 'seq', label: '序号', width: 'w-12' },
  { key: 'content', label: '课程内容', width: 'min-w-56' },
  { key: 'type', label: '课程类型', width: 'w-24' },
  { key: 'score', label: '期末考分值占比', width: 'w-24' },
  { key: 'difficulty', label: '学习难度', width: 'w-20', list: DIFFICULTY_OPTIONS },
  { key: 'attendance', label: '出勤', width: 'w-20', list: ATTENDANCE_OPTIONS },
  { key: 'notes_done', label: '笔记整理', width: 'w-20', list: ATTENDANCE_OPTIONS },
  { key: 'mistakes_done', label: '错题整理', width: 'w-20', list: ATTENDANCE_OPTIONS },
  { key: 'homework_done', label: '作业完成', width: 'w-20', list: ATTENDANCE_OPTIONS },
  { key: 'exam', label: '考试情况', width: 'w-24' },
];

/** 新加的总结课默认填好的 5 列——省得每节课都点四下 ✅ */
export const SUMMARY_DEFAULTS: Record<string, string> = {
  attendance: '✅️',
  notes_done: '✅️',
  mistakes_done: '✅️',
  homework_done: '✅️',
  exam: '/',
};

/**
 * 方向 B 智能提示：顺延漏上的课到本月总结时，在内容前加这个标记。
 * 随 content 持久化，明细表 / Excel / 图片 / AI 编写里都能看到，
 * 提醒老师「这门是上月规划了却没上、顺延来的，要留意补上」。
 * 老师确认补完后可以直接删掉标记。
 */
export const CARRY_OVER_MARKER = '〔上月漏上〕';

export const PLAN_COLS: { key: CellKey; label: string; width: string; list?: string[] }[] = [
  { key: 'seq', label: '序号', width: 'w-12' },
  { key: 'content', label: '课程内容', width: 'min-w-56' },
  { key: 'type', label: '课程类型', width: 'w-24' },
  { key: 'score', label: '期末考分值占比', width: 'w-24' },
  { key: 'difficulty', label: '学习难度', width: 'w-20', list: DIFFICULTY_OPTIONS },
];

export const cellInputCls =
  'h-8 w-full rounded-lg border border-transparent bg-transparent px-2 text-xs text-slate-700 dark:text-slate-200 ' +
  'hover:border-slate-200 dark:hover:border-slate-700/60 focus:border-brand-400 focus:bg-white dark:focus:bg-slate-900 focus:ring-1 focus:ring-brand-100 dark:focus:ring-brand-800/50 outline-none transition';

/** '2026-09' → '9月' */
export function monthLabel(yearMonth: string): string {
  const m = /^(\d{4})-(\d{1,2})/.exec(String(yearMonth || ''));
  return m ? `${Number(m[2])}月` : '';
}

/** '2026-09' → '2026-10' */
export function nextYearMonth(yearMonth: string): string {
  const m = /^(\d{4})-(\d{1,2})$/.exec(String(yearMonth || ''));
  if (!m) return String(yearMonth || '');
  const y = Number(m[1]);
  const mo = Number(m[2]);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
}

/** '2026-09' → '2026年9月' */
export function yearMonthText(yearMonth: string): string {
  const m = /^(\d{4})-(\d{1,2})/.exec(String(yearMonth || ''));
  return m ? `${m[1]}年${Number(m[2])}月` : String(yearMonth || '');
}
