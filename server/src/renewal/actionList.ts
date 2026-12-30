import { getRateStudents } from './analytics.js';
import { getPlanBoard, getPlanDaySnapshot, isoToday } from './biPlan.js';
import { getChurnRadar } from './churnRadar.js';

/**
 * 今日行动：只呈现当前批次能确认真值的经营动作。
 *   hours     本周即将结课（本周有排课，剩余课时不超过本周排课的两倍；含本周排完归零）
 *   unrenewed 续生率未续（续生率学生明细 renewed = 0）
 *   noPlan    未排课（上周有课、本周无排课，且仍有剩余课时或余额未知；余额已耗尽的交给续费动作）
 *
 *   classToday 今日上课（仅当 BI「排课数据总览(实时)」存在该自然日完整快照；按学生合并科目/课时）
 *   churn     科次流失雷达（学生×科目；沉默风险或连续两周低效，缺快照的待核实项不进入行动）
 *
 * 无日快照、零行日快照与同步失败是不同状态；不会拿周排课或定金券凑数。
 */
export type ActionKind = 'classToday' | 'hours' | 'unrenewed' | 'noPlan' | 'churn';

export interface ActionListItem {
  key: string;
  kind: ActionKind;
  studentKey: string;
  studentName: string;
  studentId: string | null;
  owner: string;
  grade: string | null;
  /** 科目（排课口径）或课程产品（续生率口径） */
  subject: string | null;
  remainingHours: number | null;
  /** classToday＝今日排课课时；hours＝本周排课课时；noPlan＝上周排课课时；unrenewed＝null */
  planHours: number | null;
  /** 本周排完后预计剩余课时（仅 hours 有值） */
  afterHours: number | null;
  studentStatus: string | null;
  /** 同一学生在两类及以上行动中出现 */
  alsoOther: boolean;
  /** 0=紧急，1=重点，2=跟进 */
  rank: number;
  riskReason: string;
  advice: string;
}

export interface ActionListStats {
  total: number;
  students: number;
  urgent: number;
  classToday: number;
  hours: number;
  hoursRunout: number;
  unrenewed: number;
  noPlan: number;
  /** 科次流失雷达中已确认的沉默/低效科次（不含待核实） */
  churn: number;
  multiStudents: number;
  multiItems: number;
}

/** 单个学管今天的配额完成情况：谁手上还压着多少条没进今日名单 */
export interface ActionFocusOwner {
  owner: string;
  /** 这位学管今天总共要跟的条数 */
  total: number;
  /** 已经排进今日名单的条数（不超过配额） */
  picked: number;
  /** 还在本周池里、今天不打也不丢 */
  pending: number;
}

/**
 * 今日聚焦：清单一天能跟的就那么多，剩下的排队而不是堆在页面上。
 * 规则：按已有紧急度排序挑，一个学生今天只推一条（其余行动在他的 alsoOther 里），每个学管不超过 quotaPerOwner 条。
 */
export interface ActionFocusPlan {
  quotaPerOwner: number;
  items: ActionListItem[];
  /** 今天没进名单、留在本周池的条数 */
  deferred: number;
  byOwner: ActionFocusOwner[];
}

export interface ActionListPayload {
  date: string;
  items: ActionListItem[];
  stats: ActionListStats;
  /** 今日聚焦；老接口/老夹具没有这个字段时页面退回全量名单 */
  focus?: ActionFocusPlan;
}

function validDate(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(value + 'T00:00:00');
  if (Number.isNaN(parsed.getTime())) return null;
  // new Date('2026-02-30') 会滚到 3 月 2 日，必须回写比对才算合法日期
  const pad = (n: number) => String(n).padStart(2, '0');
  const back = parsed.getFullYear() + '-' + pad(parsed.getMonth() + 1) + '-' + pad(parsed.getDate());
  return back === value ? value : null;
}

function studentKeyOf(name: string | null, id: string | null): string {
  const clean = (name || '').trim();
  if (id) return 'id:' + id;
  return clean ? 'name:' + clean : '';
}

function ownerOf(value: string | null): string {
  return (value || '').trim() || '未分配';
}

function fmtHours(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

const KIND_ORDER: Record<ActionKind, number> = { hours: 0, noPlan: 1, churn: 2, unrenewed: 3, classToday: 4 };

/** 每个学管每天建议跟进的条数：一天真能打通电话、说清楚情况的上限 */
export const DEFAULT_FOCUS_QUOTA = 5;
const MAX_FOCUS_QUOTA = 20;

/** 今日聚焦：把一份长名单收成「今天先打这几个」，其余进本周池 */
export function buildFocusPlan(items: ActionListItem[], quotaInput?: number): ActionFocusPlan {
  const raw = Number.isFinite(quotaInput) ? Math.round(quotaInput as number) : DEFAULT_FOCUS_QUOTA;
  const quotaPerOwner = Math.max(1, Math.min(MAX_FOCUS_QUOTA, raw));
  const totals = new Map<string, number>();
  for (const item of items) totals.set(item.owner, (totals.get(item.owner) ?? 0) + 1);

  const picked = new Map<string, number>();
  const seenStudent = new Set<string>();
  const focusItems: ActionListItem[] = [];
  // items 已按 紧急度 → 行动类型 → 剩余课时 排好，直接顺着挑就是优先级
  for (const item of items) {
    const used = picked.get(item.owner) ?? 0;
    if (used >= quotaPerOwner) continue;
    // 同一个学生今天只推一条：打一次电话就能把几件事一起说清
    if (seenStudent.has(item.studentKey)) continue;
    seenStudent.add(item.studentKey);
    picked.set(item.owner, used + 1);
    focusItems.push(item);
  }

  const byOwner: ActionFocusOwner[] = [...totals.entries()]
    .map(([owner, total]) => {
      const count = picked.get(owner) ?? 0;
      return { owner, total, picked: count, pending: total - count };
    })
    .sort((a, b) => b.pending - a.pending || a.owner.localeCompare(b.owner, 'zh-CN'));

  return { quotaPerOwner, items: focusItems, deferred: items.length - focusItems.length, byOwner };
}

/**
 * 今日行动清单（服务端统一口径）。
 * date 只决定排课看板的自然周锚点；不传 or 非法时按北京时间今天。
 */
export function getActionList(
  reportId: number,
  dateInput?: string,
  options: { focusQuota?: number } = {},
): ActionListPayload {
  const date = validDate(dateInput) ?? isoToday();
  const board = getPlanBoard(reportId, date);
  const rateStudents = getRateStudents(reportId);
  const items: ActionListItem[] = [];

  // 0) 今日上课：以指定日期的整日快照为准，同一学生多科/多次课合并展示
  const daySnapshot = getPlanDaySnapshot(reportId, date);
  if (daySnapshot) {
    const classes = new Map<
      string,
      {
        name: string;
        id: string | null;
        owner: string;
        grade: string | null;
        status: string | null;
        subjects: string[];
        count: number;
        hours: number;
      }
    >();
    for (const row of daySnapshot.rows) {
      const studentKey = studentKeyOf(row.studentName, row.studentId);
      if (!studentKey) continue;
      const current = classes.get(studentKey) ?? {
        name: row.studentName.trim(),
        id: row.studentId || null,
        owner: ownerOf(row.manager),
        grade: row.grade,
        status: row.studentStatus,
        subjects: [],
        count: 0,
        hours: 0,
      };
      if (row.subject && !current.subjects.includes(row.subject)) current.subjects.push(row.subject);
      current.count += row.courseNum && row.courseNum > 0 ? row.courseNum : 1;
      current.hours += row.planHours ?? 0;
      classes.set(studentKey, current);
    }
    for (const [studentKey, row] of classes) {
      items.push({
        key: 'classToday:' + studentKey,
        kind: 'classToday',
        studentKey,
        studentName: row.name || '未填学生',
        studentId: row.id,
        owner: row.owner,
        grade: row.grade,
        subject: row.subjects.length > 0 ? row.subjects.join('、') : null,
        remainingHours: null,
        planHours: row.hours,
        afterHours: null,
        studentStatus: row.status,
        alsoOther: false,
        rank: 1,
        riskReason:
          '今天有 ' +
          row.count +
          ' 次课，共 ' +
          fmtHours(row.hours) +
          'h' +
          (row.subjects.length > 0 ? '（' + row.subjects.join('、') + '）' : ''),
        advice: '上课前确认到课安排，课后及时向家长反馈学习情况',
      });
    }
  }

  // 1) 本周即将结课：本周有排课，且剩余课时 <= 本周排课 * 2（含本周排完归零）
  for (const row of board.finish) {
    if (!(row.hours > 0)) continue;
    const remaining = row.remainingHours;
    if (remaining === null) continue;
    const studentKey = studentKeyOf(row.studentName, row.studentId);
    if (!studentKey) continue;
    const runout = row.bucket === 'runout';
    const afterHours = row.afterHours ?? Math.max(0, remaining - row.hours);
    items.push({
      key: 'hours:' + studentKey,
      kind: 'hours',
      studentKey,
      studentName: row.studentName || '未填学生',
      studentId: row.studentId,
      owner: ownerOf(row.manager),
      grade: row.grade,
      subject: row.subjects.length > 0 ? row.subjects.join('、') : null,
      remainingHours: remaining,
      planHours: row.hours,
      afterHours,
      studentStatus: row.studentStatus,
      alsoOther: false,
      rank: runout ? 0 : 1,
      riskReason: runout
        ? '本周排课 ' + fmtHours(row.hours) + 'h，剩余 ' + fmtHours(remaining) + 'h，本周排完就归零'
        : '本周排课 ' + fmtHours(row.hours) + 'h，剩余 ' + fmtHours(remaining) + 'h，两周内结课',
      advice: runout ? '立即约谈续费，本周锁定续科方案' : '本周约谈续费，提前确认续科方案',
    });
  }

  // 2) 未排课：上周有课、本周没有排课；已经 0 余额的不再让学管去「排课」
  for (const row of board.gap) {
    if (row.remainingHours !== null && row.remainingHours <= 0.5) continue;
    const studentKey = studentKeyOf(row.studentName, row.studentId);
    if (!studentKey) continue;
    const remaining = row.remainingHours;
    const bucket: 'idle' | 'low' | 'unknown' =
      row.bucket === 'idle' ? 'idle' : row.bucket === 'low' ? 'low' : 'unknown';
    const base = '上周排课 ' + fmtHours(row.hours) + 'h，本周未排课';
    const riskReason =
      bucket === 'idle'
        ? base + '；仍有剩余 ' + fmtHours(remaining ?? 0) + 'h'
        : bucket === 'low'
          ? base + '；剩余仅 ' + fmtHours(remaining ?? 0) + 'h，断档易流失'
          : base + '；剩余课时未知';
    const advice =
      bucket === 'idle'
        ? '今天联系家长确认排课时间，补上本周排课'
        : bucket === 'low'
          ? '先约谈续费，同时确认本周补排时间'
          : '核对剩余课时并确认本周排课安排';
    items.push({
      key: 'noPlan:' + studentKey,
      kind: 'noPlan',
      studentKey,
      studentName: row.studentName || '未填学生',
      studentId: row.studentId,
      owner: ownerOf(row.manager),
      grade: row.grade,
      subject: row.subjects.length > 0 ? row.subjects.join('、') : null,
      remainingHours: remaining,
      planHours: row.hours,
      afterHours: null,
      studentStatus: row.studentStatus,
      alsoOther: false,
      rank: bucket === 'idle' ? 0 : bucket === 'low' ? 1 : 2,
      riskReason,
      advice,
    });
  }

  // 3) 续生率未续：直接取续生率学生明细里 renewed = 0 的真实名单
  const seenUnrenewed = new Set<string>();
  for (const row of rateStudents) {
    if (row.renewed) continue;
    const studentKey = studentKeyOf(row.studentName, row.studentId);
    if (!studentKey || seenUnrenewed.has(studentKey)) continue;
    seenUnrenewed.add(studentKey);
    const last1 = Number.isFinite(row.classLast1) ? row.classLast1 : 0;
    const enroll = row.enrollDays === null ? '' : '，入学 ' + row.enrollDays + ' 天';
    const riskReason = '续生率未续，上月课消 ' + last1 + ' 节' + enroll;
    const advice =
      last1 <= 0
        ? '今天联系家长，了解停课原因并安排复课或续费'
        : row.enrollDays !== null && row.enrollDays <= 30
          ? '本周约谈家长，新签学生尽快确认续费意向'
          : '本周约谈续费，确认续费意向与方案';
    items.push({
      key: 'unrenewed:' + studentKey,
      kind: 'unrenewed',
      studentKey,
      studentName: (row.studentName || '').trim() || '未填学生',
      studentId: row.studentId,
      owner: ownerOf(row.managerName),
      grade: row.grade,
      subject: row.courseProduct,
      remainingHours: null,
      planHours: null,
      afterHours: null,
      studentStatus: null,
      alsoOther: false,
      rank: last1 <= 0 ? 1 : 2,
      riskReason,
      advice,
    });
  }

  // 4) 科次流失雷达：只把已确认的沉默/低效科次接入行动；缺考勤或排课快照的待核实项留在雷达，不催办。
  const churn = getChurnRadar(reportId, date);
  for (const row of churn.rows) {
    if (row.riskLevel === 'pending') continue;
    items.push({
      key: row.key,
      kind: 'churn',
      studentKey: row.studentKey,
      studentName: row.studentName,
      studentId: row.studentId,
      owner: row.owner,
      grade: row.grade,
      subject: row.subject,
      remainingHours: row.remainingHours,
      planHours: null,
      afterHours: null,
      studentStatus: '在读',
      alsoOther: false,
      rank: row.riskLevel === 'silent' ? 0 : 1,
      riskReason: row.riskReason,
      advice: row.advice,
    });
  }

  items.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    const kind = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    if (kind !== 0) return kind;
    if (a.remainingHours !== null && b.remainingHours !== null && a.remainingHours !== b.remainingHours) {
      return a.remainingHours - b.remainingHours;
    }
    if (a.remainingHours === null && b.remainingHours !== null) return 1;
    if (a.remainingHours !== null && b.remainingHours === null) return -1;
    return a.studentName.localeCompare(b.studentName, 'zh-CN') || a.key.localeCompare(b.key, 'zh-CN');
  });

  const groups = new Map<string, ActionListItem[]>();
  for (const item of items) {
    const list = groups.get(item.studentKey) ?? [];
    list.push(item);
    groups.set(item.studentKey, list);
  }
  for (const group of groups.values()) {
    if (group.length > 1) {
      for (const item of group) item.alsoOther = true;
    }
  }

  const hours = items.filter((item) => item.kind === 'hours');
  const classToday = items.filter((item) => item.kind === 'classToday');
  const unrenewed = items.filter((item) => item.kind === 'unrenewed');
  const noPlan = items.filter((item) => item.kind === 'noPlan');
  const churnItems = items.filter((item) => item.kind === 'churn');
  const multi = items.filter((item) => item.alsoOther);
  const stats: ActionListStats = {
    total: items.length,
    students: groups.size,
    urgent: items.filter((item) => item.rank === 0).length,
    classToday: classToday.length,
    hours: hours.length,
    hoursRunout: hours.filter((item) => item.rank === 0).length,
    unrenewed: unrenewed.length,
    noPlan: noPlan.length,
    churn: churnItems.length,
    multiStudents: new Set(multi.map((item) => item.studentKey)).size,
    multiItems: multi.length,
  };
  return { date, items, stats, focus: buildFocusPlan(items, options.focusQuota) };
}
