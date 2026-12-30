/**
 * 逐日续生矩阵：把「续生率」名册里带 renew_time 的已续学生按自然日归到学管。
 * 口径：
 * - 分母 = 整月该学管名册基数（与续生率同源，不随日期缩水），所以累计续生率只会逐日上升；
 * - 分子 = 截至当日的已续学生数（renewed=true 且有本月续费时间）；
 * - 已续但没有续费时间、或续费时间不在本月的，不硬塞到任何一天，单独列出来。
 */
import type { RateStudentRow } from './renewal';

export const UNASSIGNED_MANAGER = '未分配';

export interface DailyRenewalDay {
  date: string;
  /** 几号（1-31） */
  day: number;
  /** 当日续费人数 */
  daily: number;
  /** 截至当日的累计续费人数 */
  cumulative: number;
  /** 截至当日的累计续生率（0-100），没有基数时为 null */
  rate: number | null;
}

export interface DailyRenewalManagerRow {
  manager: string;
  /** 整月名册基数 */
  base: number;
  /** 整月已续人数（含没有续费时间的） */
  renewed: number;
  days: DailyRenewalDay[];
}

export interface DailyRenewalMatrix {
  month: string | null;
  dates: string[];
  rows: DailyRenewalManagerRow[];
  total: { base: number; renewed: number; days: DailyRenewalDay[] };
  /** 已续但没有续费时间的学生 */
  noDate: RateStudentRow[];
  /** 已续但续费时间不在本月的学生 */
  outOfMonth: RateStudentRow[];
}

export function managerKeyOf(student: Pick<RateStudentRow, 'managerName'>): string {
  return (student.managerName ?? '').trim() || UNASSIGNED_MANAGER;
}

/** 源表续费时间形如 '2026-12-01 21:35:35'，只取日期部分；解析不出返回 null。 */
export function renewDateOf(student: Pick<RateStudentRow, 'renewTime'>): string | null {
  const raw = (student.renewTime ?? '').trim();
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(raw);
  if (!m) return null;
  const mm = m[2].padStart(2, '0');
  const dd = m[3].padStart(2, '0');
  return m[1] + '-' + mm + '-' + dd;
}

function pad2(n: number): string {
  return n < 10 ? '0' + n : String(n);
}

const WEEKDAY = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** 从 YYYY-MM-DD 取星期；用本地年月日构造，避免把它当 UTC 解析后挪一天 */
export function dateWeekday(date: string): string {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  const d = Number(date.slice(8, 10));
  if (!y || !m || !d) return '';
  return WEEKDAY[new Date(y, m - 1, d).getDay()];
}

/** 本地日期 YYYY-MM-DD */
export function localDateKey(d: Date): string {
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

/**
 * 这个月要展示哪些天：
 * - 过去的月份：整月每一天；
 * - 当前月： 1 号到今天；
 * - 未来月份：一天都没有（还没发生的事不画 0）。
 */
export function monthDates(month: string | null | undefined, today: Date = new Date()): string[] {
  if (!month || !/^\d{4}-\d{2}$/.test(month)) return [];
  const year = Number(month.slice(0, 4));
  const mon = Number(month.slice(5, 7));
  if (!year || mon < 1 || mon > 12) return [];
  const todayKey = localDateKey(today);
  const thisMonth = todayKey.slice(0, 7);
  if (month > thisMonth) return [];
  const lastDay = new Date(year, mon, 0).getDate();
  const end = month === thisMonth ? Math.min(lastDay, today.getDate()) : lastDay;
  const out: string[] = [];
  for (let d = 1; d <= end; d += 1) out.push(month + '-' + pad2(d));
  return out;
}

function buildDays(dates: string[], base: number, dailyCount: (date: string) => number): DailyRenewalDay[] {
  let cumulative = 0;
  return dates.map((date) => {
    const daily = dailyCount(date);
    cumulative += daily;
    return {
      date,
      day: Number(date.slice(8, 10)),
      daily,
      cumulative,
      rate: base > 0 ? (cumulative / base) * 100 : null,
    };
  });
}

export function buildDailyRenewal(
  students: RateStudentRow[],
  month: string | null | undefined,
  today: Date = new Date(),
): DailyRenewalMatrix {
  const dates = monthDates(month, today);
  const prefix = month ? month + '-' : '';
  const groups = new Map<string, RateStudentRow[]>();
  students.forEach((student) => {
    const key = managerKeyOf(student);
    const list = groups.get(key);
    if (list) list.push(student);
    else groups.set(key, [student]);
  });
  const noDate: RateStudentRow[] = [];
  const outOfMonth: RateStudentRow[] = [];
  const dailyDate = new Map<RateStudentRow, string>();
  students.forEach((student) => {
    if (!student.renewed) return;
    const date = renewDateOf(student);
    if (!date) {
      noDate.push(student);
      return;
    }
    if (!month || !date.startsWith(prefix)) {
      outOfMonth.push(student);
      return;
    }
    dailyDate.set(student, date);
  });

  const rows: DailyRenewalManagerRow[] = [...groups.entries()].map(([manager, list]) => {
    const base = list.length;
    const renewed = list.filter((student) => student.renewed).length;
    const perDay = new Map<string, number>();
    list.forEach((student) => {
      const date = dailyDate.get(student);
      if (!date) return;
      perDay.set(date, (perDay.get(date) ?? 0) + 1);
    });
    return { manager, base, renewed, days: buildDays(dates, base, (date) => perDay.get(date) ?? 0) };
  });
  rows.sort((a, b) => {
    if (a.manager === UNASSIGNED_MANAGER) return b.manager === UNASSIGNED_MANAGER ? 0 : 1;
    if (b.manager === UNASSIGNED_MANAGER) return -1;
    return b.base - a.base || a.manager.localeCompare(b.manager, 'zh-CN');
  });

  const totalPerDay = new Map<string, number>();
  dailyDate.forEach((date) => totalPerDay.set(date, (totalPerDay.get(date) ?? 0) + 1));
  const totalBase = students.length;
  const totalRenewed = students.filter((student) => student.renewed).length;
  const total = {
    base: totalBase,
    renewed: totalRenewed,
    days: buildDays(dates, totalBase, (date) => totalPerDay.get(date) ?? 0),
  };
  return { month: month ?? null, dates, rows, total, noDate, outOfMonth };
}

/** 导出用的一行：某学管某一天的当日续费与截至当日累计；整月列值每行重复带上，方便筛选/透视。 */
export interface DailyRenewalExportRow {
  manager: string;
  date: string;
  weekday: string;
  /** 名册基数（整月，= 整月续生率的分母） */
  base: number;
  /** 当日续费人数 */
  daily: number;
  /** 截至当日累计续费人数 */
  cumulative: number;
  /** 截至当日累计续生率（0-100，两位小数）；没有基数时为 null */
  rate: number | null;
  /** 整月已续人数（含没有续费时间、续费时间不在本月的） */
  monthRenewed: number;
  /** 整月续生率（0-100，两位小数）；没有基数时为 null */
  monthRate: number | null;
}

function round2(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * 把逐日续生矩阵摊平成「学管 × 日期」一行一条，供 CSV 导出。
 * - 只摊平传入的 visibleDates（通常就是屏幕上显示的日期，开了「隐藏无续费的日期」就只导有续费的那几天）；
 *   不传则导出整月全部日期。
 * - 累计续生率始终来自完整日期序列，不会因为隐藏了某些日期把累计算错。
 * - 不追加合计行：合计会把各行相加翻倍，且筛选到单个学管时「合计」与那行完全重复。
 */
export function buildDailyRenewalExport(matrix: DailyRenewalMatrix, visibleDates?: string[]): DailyRenewalExportRow[] {
  const keep = visibleDates ? new Set(visibleDates) : null;
  const out: DailyRenewalExportRow[] = [];
  for (const row of matrix.rows) {
    const monthRate = round2(row.base > 0 ? (row.renewed / row.base) * 100 : null);
    for (const day of row.days) {
      if (keep && !keep.has(day.date)) continue;
      out.push({
        manager: row.manager,
        date: day.date,
        weekday: dateWeekday(day.date),
        base: row.base,
        daily: day.daily,
        cumulative: day.cumulative,
        rate: round2(day.rate),
        monthRenewed: row.renewed,
        monthRate,
      });
    }
  }
  return out;
}

/** 已续名单里每一行的日期归属说明：正常落到本月某天时为空串。 */
export type DailyRenewalRosterNote = '' | '没有续费时间' | '续费时间无法识别' | '不在本月';
/** 下钻抽屉里的学生名单可能含未续费的，多一个「未续费」。 */
export type StudentRosterNote = DailyRenewalRosterNote | '未续费';

/** 已续学生名单的一行（供学管留档）。 */
export interface DailyRenewalRosterRow {
  manager: string;
  studentName: string;
  studentId: string;
  grade: string;
  /** 源表续费时间原文（trim 后）；没有填时为空串 */
  renewTime: string;
  /** 归属到本月的续费日期 YYYY-MM-DD；没有时间、无法识别或不在本月时为空串 */
  date: string;
  /** 归属日期的星期；没有归属日期时为空串 */
  weekday: string;
  note: DailyRenewalRosterNote;
}

/** 下钻抽屉导出的学生名单一行：在已续名单的基础上多带一个续费状态。 */
export interface StudentRosterRow extends Omit<DailyRenewalRosterRow, 'note'> {
  renewed: boolean;
  note: StudentRosterNote;
}

/**
 * 学生名单的排序与备注规则（已续名单与下钻抽屉共用）：
 * - onlyRenewed（默认 true）：只保留 renewed=true 的学生；下钻抽屉传 false 时未续费的也带上，备注「未续费」；
 * - 学管顺序优先用 managerOrder（传矩阵行的顺序）；不传时按名册人数降序、「未分配」垫底，与矩阵一致；
 * - 同一学管内本月有日期的按日期升序在前、同一天按姓名，没有归属日期的垫底；
 * - 「不在本月」的续费时间原文保留在 renewTime 里，date 为空，不冒充本月某天；
 * - strictMonth（默认 true）：统计月未知或续费时间不在该月时一律不归属到某天并备注「不在本月」；
 *   下钻抽屉没有月份上下文时传 false——只解析续费日期，不判断是否在本月。
 */
export function buildStudentRoster(
  students: RateStudentRow[],
  month: string | null | undefined,
  options: { onlyRenewed?: boolean; managerOrder?: string[]; strictMonth?: boolean } = {},
): StudentRosterRow[] {
  const onlyRenewed = options.onlyRenewed ?? true;
  const strictMonth = options.strictMonth ?? true;
  const prefix = month ? month + '-' : '';
  let order = options.managerOrder;
  if (!order) {
    const base = new Map<string, number>();
    students.forEach((student) => {
      const manager = managerKeyOf(student);
      base.set(manager, (base.get(manager) ?? 0) + 1);
    });
    order = [...base.entries()]
      .sort((a, b) => {
        if (a[0] === UNASSIGNED_MANAGER) return b[0] === UNASSIGNED_MANAGER ? 0 : 1;
        if (b[0] === UNASSIGNED_MANAGER) return -1;
        return b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN');
      })
      .map(([manager]) => manager);
  }
  const rank = new Map<string, number>();
  order.forEach((manager, index) => {
    if (!rank.has(manager)) rank.set(manager, index);
  });
  const managerRank = (manager: string): number => rank.get(manager) ?? order.length;
  const out: StudentRosterRow[] = [];
  for (const student of students) {
    if (onlyRenewed && !student.renewed) continue;
    const raw = (student.renewTime ?? '').trim();
    const parsed = renewDateOf(student);
    let date = '';
    let note: StudentRosterNote = '';
    if (!student.renewed) note = '未续费';
    else if (!parsed) note = raw ? '续费时间无法识别' : '没有续费时间';
    else if (strictMonth && (!month || !parsed.startsWith(prefix))) note = '不在本月';
    else date = parsed;
    out.push({
      manager: managerKeyOf(student),
      studentName: (student.studentName ?? '').trim(),
      studentId: (student.studentId ?? '').trim(),
      grade: (student.grade ?? '').trim(),
      renewTime: raw,
      date,
      weekday: date ? dateWeekday(date) : '',
      renewed: student.renewed,
      note,
    });
  }
  out.sort((a, b) => {
    const byManager = managerRank(a.manager) - managerRank(b.manager);
    if (byManager !== 0) return byManager;
    if (a.manager !== b.manager) return a.manager.localeCompare(b.manager, 'zh-CN');
    const da = a.date || '9999';
    const db = b.date || '9999';
    if (da !== db) return da < db ? -1 : 1;
    return a.studentName.localeCompare(b.studentName, 'zh-CN');
  });
  return out;
}

/**
 * 当前名册里「已续」的学生名单，供学管留档导出（整月口径，含没有续费时间、续费时间不在本月的）。
 * 实现见 buildStudentRoster：只保留已续，严格按统计月归属日期。
 */
export function buildDailyRenewalRoster(
  students: RateStudentRow[],
  month: string | null | undefined,
  managerOrder?: string[],
): DailyRenewalRosterRow[] {
  return buildStudentRoster(students, month, { onlyRenewed: true, managerOrder, strictMonth: true }).map(
    (row): DailyRenewalRosterRow => ({
      manager: row.manager,
      studentName: row.studentName,
      studentId: row.studentId,
      grade: row.grade,
      renewTime: row.renewTime,
      date: row.date,
      weekday: row.weekday,
      note: row.note === '未续费' ? '' : row.note,
    }),
  );
}
/** 某学管某一天续费的学生（用于点格子下钻） */
/** 某学管某一天续费的学生（用于点格子下钻） */
export function studentsRenewedOn(students: RateStudentRow[], manager: string, date: string): RateStudentRow[] {
  return students
    .filter((student) => student.renewed && managerKeyOf(student) === manager && renewDateOf(student) === date)
    .sort((a, b) => a.studentName.localeCompare(b.studentName, 'zh-CN'));
}

/** 某一天所有学管续费的学生（用于点合计行下钻） */
export function studentsRenewedOnDate(students: RateStudentRow[], date: string): RateStudentRow[] {
  return students
    .filter((student) => student.renewed && renewDateOf(student) === date)
    .sort(
      (a, b) =>
        managerKeyOf(a).localeCompare(managerKeyOf(b), 'zh-CN') || a.studentName.localeCompare(b.studentName, 'zh-CN'),
    );
}

/** 某学管整月已续的学生（用于点学管名或合计列下钻） */
export function studentsRenewedBy(students: RateStudentRow[], manager: string): RateStudentRow[] {
  return students
    .filter((student) => student.renewed && managerKeyOf(student) === manager)
    .sort(
      (a, b) =>
        (renewDateOf(a) ?? '9999').localeCompare(renewDateOf(b) ?? '9999') ||
        a.studentName.localeCompare(b.studentName, 'zh-CN'),
    );
}
