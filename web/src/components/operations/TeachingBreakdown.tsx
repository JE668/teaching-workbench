import { Fragment, useEffect, useMemo, useState } from 'react';
import { Card, CardBody } from '../ui/Card';
import ExportButton from '../ui/ExportButton';
import { downloadCsv } from '../../lib/exportCsv';
import { buildPendingSheet, GROUPING_LABEL, type PendingGrouping } from '../../lib/pendingSheet';
import { downloadPendingSheetPng, pendingSheetFilename } from '../../lib/exportImage';
import type { OpsTeachingGroup, OpsTeachingServiceBoard } from '../../lib/operations';

const RATE_TONE = (rate: number | null) =>
  rate === null
    ? 'text-slate-500 dark:text-slate-400'
    : rate >= 80
      ? 'text-emerald-600 dark:text-emerald-400'
      : rate >= 50
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-red-600 dark:text-red-400';

const RATE_BAR = (rate: number | null) =>
  rate === null
    ? 'bg-slate-300 dark:bg-slate-600'
    : rate >= 80
      ? 'bg-emerald-500'
      : rate >= 50
        ? 'bg-amber-500'
        : 'bg-red-500';

const PAGE_SIZE = 20;

export type DateScope = 'all' | 'today' | 'week' | 'lastweek' | 'overdue';

/** 明细的日期是课程发生日；识别不了就留空，不能归到「今天」或「逾期」。 */
export function isoDateOf(raw: string): string | null {
  const hit = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(raw.trim());
  if (!hit) return null;
  const month = Number(hit[2]);
  const day = Number(hit[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const iso = hit[1] + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
  const check = new Date(iso + 'T12:00:00Z');
  return Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== iso ? null : iso;
}

export function localToday(): string {
  const now = new Date();
  return (
    now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0')
  );
}

/** 周一到周日；用 UTC 正午计算日期，避免夏令时或时区把边界推一天。 */
function weekBounds(today: string): { start: string; end: string } {
  const base = new Date(today + 'T12:00:00Z');
  const mondayOffset = (base.getUTCDay() + 6) % 7;
  const start = new Date(base.getTime() - mondayOffset * 86400000);
  const end = new Date(start.getTime() + 6 * 86400000);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

/** 上周一到上周日（相对传入的“今天”）。 */
export function previousWeekBounds(today: string): { start: string; end: string } {
  const shift = new Date(today + 'T12:00:00Z');
  shift.setUTCDate(shift.getUTCDate() - 7);
  return weekBounds(shift.toISOString().slice(0, 10));
}

const DETAIL_LABELS: Record<string, string> = {
  studentExtId: '学生编号',
  teacherExtId: '老师编号',
  studentName: '学生',
  teacherName: '老师',
  subjectName: '科目',
  examTypeName: '评估类型',
  examType: '评估类型编号',
  termType: '学期',
  stateName: '状态',
  courseDate: '上课日期',
  courseStartTime: '开始时间',
  courseTime: '上课时间',
  sumDay: '上课日期数值',
  deadline: '截止日期',
  courseId: '个辅方案编号',
  courseExtId: '课次编号',
  mustUploadNum: '应完成',
  uploadNum: '已完成',
  notUploadNum: '待完成',
  overdueNotUploadNum: '逾期未完成',
  overdueUploadNum: '逾期已完成',
  totalMustUploadNum: '累计应完成',
  totalNotUploadNum: '累计待完成',
  totalOverdueNotUploadNum: '累计逾期未完成',
  totalUploadNum: '累计已完成',
  tutorTypeName: '辅导类型',
  gradeName: '年级',
  productTypeName: '产品类型',
  courseNum: '课次',
  prepareStateName: '备课状态',
  courseStateName: '课程状态',
  teacherName2: '老师2',
};

/** 四块完成率按科组摊开。格子既可读又能点：点一个科组，下面的未完成看板只留这个组。 */
export function TeachingGroupMatrix({
  groups,
  activeGroup,
  onPickGroup,
  onPickBlock,
  activeModel,
}: {
  groups: OpsTeachingGroup[];
  activeGroup: string;
  onPickGroup: (group: string) => void;
  /** 点住一个科组 × 模块格子：下面只留这个科组，这个模块的未完成，例如数学组阶段评估。 */
  onPickBlock?: (group: string, model: string) => void;
  activeModel?: string;
}) {
  if (groups.length === 0) return null;
  return (
    <Card>
      <CardBody>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">科组完成率 · 四块横向对比</h3>
            <p className="mt-0.5 text-xs leading-5 text-slate-500 dark:text-slate-400">
              同一块看三个科组谁拖后腿；点科组名看整个科组，点任意格子直接看「这个科组 × 这个模块」的未完成，再点取消。
            </p>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">数字 = 已完成 / 应完成</p>
        </div>
        <div className="mt-4 overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead>
              <tr className="text-left text-[11px] text-slate-500 dark:text-slate-400">
                <th className="pb-2 pr-4 font-medium">科组</th>
                {groups[0]?.blocks.map((block) => (
                  <th key={block.code} className="px-3 pb-2 font-medium">
                    {block.label}
                  </th>
                ))}
                <th className="pl-3 pb-2 text-right font-medium">合计</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => {
                const active = activeGroup === group.label;
                return (
                  <tr key={group.key} className="border-t border-slate-100 align-top dark:border-slate-800">
                    <td className="py-3 pr-4">
                      <button
                        type="button"
                        onClick={() => onPickGroup(group.label)}
                        className={
                          'rounded-md px-1.5 py-0.5 text-left font-medium transition ' +
                          (active
                            ? 'bg-brand-50 text-brand-700 ring-1 ring-brand-200 dark:bg-brand-900/30 dark:text-brand-300 dark:ring-brand-800'
                            : 'text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800')
                        }
                      >
                        {group.label}
                      </button>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{group.rows} 行明细</p>
                    </td>
                    {group.blocks.map((block) => {
                      const cellActive = activeGroup === group.label && activeModel === block.code;
                      const missing = block.missing ?? Math.max(0, block.must - block.done);
                      return (
                        <td key={block.code} className="px-1 py-2">
                          <button
                            type="button"
                            disabled={!onPickBlock}
                            aria-pressed={onPickBlock ? cellActive : undefined}
                            aria-label={
                              onPickBlock ? group.label + ' ' + block.label + ' 未完成 ' + missing : undefined
                            }
                            title={onPickBlock ? '只看' + group.label + '的' + block.label + '未完成' : undefined}
                            onClick={() => onPickBlock?.(group.label, block.code)}
                            className={
                              'w-full rounded-lg px-2 py-1 text-left transition ' +
                              (cellActive
                                ? 'bg-amber-50 ring-1 ring-amber-300 dark:bg-amber-900/20 dark:ring-amber-800'
                                : onPickBlock
                                  ? 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                                  : '')
                            }
                          >
                            <p className={'text-sm font-semibold tabular-nums ' + RATE_TONE(block.rate)}>
                              {block.rate === null ? '—' : block.rate.toFixed(2) + '%'}
                            </p>
                            <div className="mt-1 h-1.5 w-24 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                              <div
                                className={'h-full rounded-full ' + RATE_BAR(block.rate)}
                                style={{ width: Math.max(0, Math.min(100, block.rate ?? 0)) + '%' }}
                              />
                            </div>
                            <p className="mt-1 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                              {block.done.toLocaleString('zh-CN')} / {block.must.toLocaleString('zh-CN')}
                            </p>
                            <p
                              className={
                                'mt-0.5 text-[11px] tabular-nums ' +
                                (missing > 0
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-emerald-600 dark:text-emerald-400')
                              }
                            >
                              {missing > 0 ? '待补 ' + missing.toLocaleString('zh-CN') : '已齐'}
                            </p>
                          </button>
                        </td>
                      );
                    })}
                    <td className="py-3 pl-3 text-right">
                      <p className={'text-sm font-semibold tabular-nums ' + RATE_TONE(group.rate)}>
                        {group.rate === null ? '—' : group.rate.toFixed(2) + '%'}
                      </p>
                      <p className="mt-1 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                        {group.done.toLocaleString('zh-CN')} / {group.must.toLocaleString('zh-CN')}
                      </p>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </CardBody>
    </Card>
  );
}

/** 未完成看板：左边先找谁欠得最多，右边看具体是哪个学生哪节课。 */
export function TeachingUnfinishedBoard({
  board,
  modelFilter,
  groupFilter,
  onModelFilter,
  onGroupFilter,
  today: todayProp,
  dateScope: dateScopeProp,
  onDateScopeChange,
  teacherFilter: teacherFilterProp,
  onTeacherFilter,
}: {
  board: OpsTeachingServiceBoard;
  modelFilter: string;
  groupFilter: string;
  onModelFilter: (model: string) => void;
  onGroupFilter: (group: string) => void;
  /** 仅用于固定「今天」的测试时钟；页面默认取浏览器本地自然日。 */
  today?: string;
  /** 受控的追欠日期口径：待办入口点「上周」时由上层设定 */
  dateScope?: DateScope;
  onDateScopeChange?: (scope: DateScope) => void;
  /** 受控的老师口径：待办卡点某位老师时由上层设定 */
  teacherFilter?: string;
  onTeacherFilter?: (teacher: string) => void;
}) {
  const [stateFilter, setStateFilter] = useState('all');
  const [innerScope, setInnerScope] = useState<DateScope>('all');
  const dateScope = dateScopeProp ?? innerScope;
  const setDateScope = onDateScopeChange ?? setInnerScope;
  const [innerTeacher, setInnerTeacher] = useState('all');
  const teacherFilter = teacherFilterProp ?? innerTeacher;
  const setTeacherFilter = onTeacherFilter ?? setInnerTeacher;
  /** 导出图片时按什么单位分块：校区 / 科组 / 老师 */
  const [grouping, setGrouping] = useState<PendingGrouping>('campus');
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<string | null>(null);
  useEffect(() => {
    setStateFilter('all');
    setDateScope('all');
  }, [board.month]);
  useEffect(() => {
    // 受控时老师口径归上层管（待办卡下钻），这里只重置自己的那套筛选。
    if (!onTeacherFilter) setInnerTeacher('all');
  }, [board.month, modelFilter, groupFilter, stateFilter, dateScope, onTeacherFilter]);
  const states = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of board.unfinished.items) {
      map.set(item.state, (map.get(item.state) ?? 0) + 1);
    }
    return [...map.entries()].map(([state, count]) => ({ state, count }));
  }, [board.unfinished.items]);
  const scoped = board.unfinished.items.filter(
    (item) =>
      (modelFilter === 'all' || item.model === modelFilter) &&
      (groupFilter === 'all' || item.group === groupFilter) &&
      (stateFilter === 'all' || item.state === stateFilter),
  );
  const today = todayProp ?? localToday();
  const week = weekBounds(today);
  const lastWeek = previousWeekBounds(today);
  const dated = scoped.map((item) => ({ item, day: isoDateOf(item.date) }));
  const inDateScope = (day: string | null): boolean => {
    if (dateScope === 'all') return true;
    if (day === null) return false;
    if (dateScope === 'today') return day === today;
    if (dateScope === 'week') return day >= week.start && day <= week.end;
    if (dateScope === 'lastweek') return day >= lastWeek.start && day <= lastWeek.end;
    return day < today;
  };
  const dateCounts: Record<DateScope, number> = {
    all: scoped.length,
    today: dated.filter((entry) => entry.day === today).length,
    week: dated.filter((entry) => entry.day !== null && entry.day >= week.start && entry.day <= week.end).length,
    lastweek: dated.filter((entry) => entry.day !== null && entry.day >= lastWeek.start && entry.day <= lastWeek.end)
      .length,
    overdue: dated.filter((entry) => entry.day !== null && entry.day < today).length,
  };
  const dateItems = dated.filter((entry) => inDateScope(entry.day)).map((entry) => entry.item);
  const teachers = useMemo(() => {
    const map = new Map<string, { missing: number; count: number }>();
    for (const item of dateItems) {
      if (item.teacher === '—') continue;
      const old = map.get(item.teacher) ?? { missing: 0, count: 0 };
      map.set(item.teacher, { missing: old.missing + item.missing, count: old.count + 1 });
    }
    return [...map.entries()]
      .map(([teacher, value]) => ({ teacher, ...value }))
      .sort((a, b) => b.missing - a.missing || b.count - a.count);
  }, [dateItems]);
  const items = teacherFilter === 'all' ? dateItems : dateItems.filter((item) => item.teacher === teacherFilter);
  useEffect(() => {
    setPage(1);
    setExpanded(null);
  }, [board.month, modelFilter, groupFilter, stateFilter, dateScope, teacherFilter, items.length]);
  const maxMissing = teachers[0]?.missing ?? 1;
  const filteredMissing = items.reduce((sum, item) => sum + item.missing, 0);
  const totalMissing = board.unfinished.byModel.reduce((sum, item) => sum + item.missing, 0);
  const pageCount = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visible = items.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const scopeLabel: Record<DateScope, string> = {
    all: '',
    today: '今天',
    week: '本周',
    lastweek: '上周',
    overdue: '已逾期',
  };

  const exportCsv = () => {
    downloadCsv(
      '3S-未完成-' +
        (board.month ?? '当月') +
        (scopeLabel[dateScope] ? '-' + scopeLabel[dateScope] : '') +
        (teacherFilter !== 'all' ? '-' + teacherFilter.replace(/[\\/:*?"<>|]/g, '_') : ''),
      [
        { label: '模块', value: (item) => item.label },
        { label: '学生', value: (item) => item.student },
        { label: '科组', value: (item) => item.group },
        { label: '老师', value: (item) => item.teacher },
        { label: '科目', value: (item) => item.subject },
        { label: '日期', value: (item) => item.date },
        { label: '截止日期', value: (item) => (typeof item.raw?.deadline === 'string' ? item.raw.deadline : '') },
        {
          label: '学生编号',
          value: (item) => (typeof item.raw?.studentExtId === 'string' ? item.raw.studentExtId : ''),
        },
        {
          label: '老师编号',
          value: (item) => (typeof item.raw?.teacherExtId === 'string' ? item.raw.teacherExtId : ''),
        },
        {
          label: '评估类型',
          value: (item) => (typeof item.raw?.examTypeName === 'string' ? item.raw.examTypeName : ''),
        },
        { label: '学期', value: (item) => (typeof item.raw?.termType === 'string' ? item.raw.termType : '') },
        { label: '状态', value: (item) => item.state },
        { label: '应完成', value: (item) => item.must },
        { label: '已完成', value: (item) => item.done },
        { label: '缺口', value: (item) => item.missing },
      ],
      items,
    );
  };

  // 图片版给群里发催办用：只画当前筛选下欠得最多的前若干行，按选定的单位分块。
  const exportPng = () => {
    const extra = [scopeLabel[dateScope], teacherFilter !== 'all' ? teacherFilter : ''].filter(Boolean).join('-');
    const sheet = buildPendingSheet({
      items,
      grouping,
      month: board.month,
      scopeText: scopeLabel[dateScope] || undefined,
      filterText: teacherFilter !== 'all' ? '只看 ' + teacherFilter : undefined,
      generatedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
    });
    downloadPendingSheetPng(sheet, pendingSheetFilename(board.month, grouping, extra));
  };

  return (
    <Card>
      <CardBody>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">未完成看板 · 谁还欠着</h3>
            <p className="mt-0.5 text-xs leading-5 text-slate-500 dark:text-slate-400">
              一条明细的「应完成 − 已完成」大于 0 就算一条；先按老师收口，再点开具体学生。
            </p>
          </div>
          <div className="text-right">
            <p className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
              {board.unfinished.total.toLocaleString('zh-CN')}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              条未完成 · 缺口 {totalMissing.toLocaleString('zh-CN')}
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onModelFilter('all')}
            aria-pressed={modelFilter === 'all'}
            className={
              'rounded-full border px-2.5 py-1 text-[11px] font-medium ' +
              (modelFilter === 'all'
                ? 'border-slate-300 bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300')
            }
          >
            全部 {board.unfinished.total}
          </button>
          {board.unfinished.byModel.map((item) => (
            <button
              key={item.code}
              type="button"
              onClick={() => onModelFilter(item.code)}
              aria-pressed={modelFilter === item.code}
              className={
                'rounded-full border px-2.5 py-1 text-[11px] font-medium ' +
                (modelFilter === item.code
                  ? 'border-brand-300 bg-brand-50 text-brand-700 dark:border-brand-700 dark:bg-brand-900/30 dark:text-brand-300'
                  : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300')
              }
            >
              {item.label} {item.count}
            </button>
          ))}
          {board.groups.length > 1 && (
            <span className="mx-1 h-5 w-px self-center bg-slate-200 dark:bg-slate-700" aria-hidden />
          )}
          {board.groups.length > 1 && (
            <button
              type="button"
              onClick={() => onGroupFilter('all')}
              aria-pressed={groupFilter === 'all'}
              className={
                'rounded-full border px-2.5 py-1 text-[11px] font-medium ' +
                (groupFilter === 'all'
                  ? 'border-slate-300 bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300')
              }
            >
              全部科组
            </button>
          )}
          {board.groups.length > 1 &&
            board.groups.map((group) => (
              <button
                key={group.key}
                type="button"
                onClick={() => onGroupFilter(group.label)}
                aria-pressed={groupFilter === group.label}
                className={
                  'rounded-full border px-2.5 py-1 text-[11px] font-medium ' +
                  (groupFilter === group.label
                    ? 'border-brand-300 bg-brand-50 text-brand-700 dark:border-brand-700 dark:bg-brand-900/30 dark:text-brand-300'
                    : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300')
                }
              >
                {group.label}
              </button>
            ))}
          {states.length > 1 && (
            <span className="mx-1 h-5 w-px self-center bg-slate-200 dark:bg-slate-700" aria-hidden />
          )}
          {states.length > 1 && (
            <button
              type="button"
              onClick={() => setStateFilter('all')}
              className={
                'rounded-full border px-2.5 py-1 text-[11px] font-medium ' +
                (stateFilter === 'all'
                  ? 'border-slate-300 bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300')
              }
            >
              全部状态
            </button>
          )}
          {states.length > 1 &&
            states.map((item) => (
              <button
                key={item.state}
                type="button"
                onClick={() => setStateFilter(item.state)}
                className={
                  'rounded-full border px-2.5 py-1 text-[11px] font-medium ' +
                  (stateFilter === item.state
                    ? 'border-brand-300 bg-brand-50 text-brand-700 dark:border-brand-700 dark:bg-brand-900/30 dark:text-brand-300'
                    : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300')
                }
              >
                {item.state} {item.count}
              </button>
            ))}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="按课程日期追欠">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">追欠日期 · 今天 {today}</span>
          {(
            [
              ['all', '全部日期'],
              ['today', '今天'],
              ['week', '本周'],
              ['lastweek', '上周'],
              ['overdue', '已逾期'],
            ] as Array<[DateScope, string]>
          ).map(([scope, label]) => (
            <button
              key={scope}
              type="button"
              aria-pressed={dateScope === scope}
              onClick={() => setDateScope(scope)}
              title={
                scope === 'week'
                  ? '本周一至周日（含本周内早于今天的未完成项）'
                  : scope === 'lastweek'
                    ? '上周一至上周日，课程日期在上周且仍未完成'
                    : scope === 'overdue'
                      ? '课程日期早于今天且仍未完成'
                      : undefined
              }
              className={
                'rounded-full border px-2.5 py-1 text-[11px] font-medium ' +
                (dateScope === scope
                  ? 'border-amber-500 bg-amber-500 text-white'
                  : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300')
              }
            >
              {label} {dateCounts[scope]}
            </button>
          ))}
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            上周 {lastWeek.start} ~ {lastWeek.end} · 无课程日期的记录（如阶段评估）只计入全部日期
          </span>
        </div>

        {items.length === 0 ? (
          <div className="mt-6 rounded-xl border border-dashed border-slate-300 px-4 py-8 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
            {board.unfinished.total === 0
              ? '这个月没有未完成项。'
              : '当前筛选下没有未完成项，换个模块、科组或日期看看。'}
          </div>
        ) : (
          <div className="mt-4 grid gap-5 lg:grid-cols-[15rem_1fr]">
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-xs font-medium text-slate-600 dark:text-slate-300">按老师</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">{teachers.length} 位 · 点名字筛明细</p>
              </div>
              <ul className="mt-2 max-h-[32rem] space-y-2 overflow-y-auto pr-1">
                {teachers.map((teacher, index) => {
                  const active = teacherFilter === teacher.teacher;
                  return (
                    <li key={teacher.teacher}>
                      <button
                        type="button"
                        aria-pressed={active}
                        title={active ? '取消只看这位老师' : '只看' + teacher.teacher + '的未完成明细'}
                        onClick={() => setTeacherFilter(active ? 'all' : teacher.teacher)}
                        className={
                          'w-full rounded-lg px-1.5 py-1 text-left ' +
                          (active
                            ? 'bg-brand-50 ring-1 ring-brand-300 dark:bg-brand-900/30 dark:ring-brand-700'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/60')
                        }
                      >
                        <span className="flex items-baseline justify-between gap-2 text-[11px]">
                          <span className="truncate text-slate-600 dark:text-slate-300">
                            {index + 1}. {teacher.teacher}
                          </span>
                          <span className="shrink-0 tabular-nums text-slate-500 dark:text-slate-400">
                            {teacher.missing}
                          </span>
                        </span>
                        <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                          <span
                            className="block h-full rounded-full bg-brand-500"
                            style={{ width: (teacher.missing / maxMissing) * 100 + '%' }}
                          />
                        </span>
                        <span className="mt-0.5 block text-[11px] text-slate-500 dark:text-slate-400">
                          {teacher.count} 条
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-300">明细</p>
                  {teacherFilter !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setTeacherFilter('all')}
                      title="清除老师筛选，查看当前日期与模块下的全部明细"
                      className="rounded-full border border-brand-300 bg-brand-50 px-2 py-0.5 text-[11px] text-brand-700 dark:border-brand-700 dark:bg-brand-900/30 dark:text-brand-300"
                    >
                      只看 {teacherFilter} · 清除
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    当前 {items.length} 条 · 缺口 {filteredMissing}
                  </p>
                  <div className="flex items-center gap-1" role="group" aria-label="导出图片按什么单位分块">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">按</span>
                    {(['campus', 'group', 'teacher'] as PendingGrouping[]).map((unit) => (
                      <button
                        key={unit}
                        type="button"
                        aria-pressed={grouping === unit}
                        title={'导出图片时按' + GROUPING_LABEL[unit] + '分块，每块列出欠得最多的学生'}
                        onClick={() => setGrouping(unit)}
                        className={
                          'rounded-full border px-2 py-0.5 text-[11px] font-medium ' +
                          (grouping === unit
                            ? 'border-brand-300 bg-brand-50 text-brand-700 dark:border-brand-700 dark:bg-brand-900/30 dark:text-brand-300'
                            : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300')
                        }
                      >
                        {GROUPING_LABEL[unit]}
                      </button>
                    ))}
                  </div>
                  <ExportButton
                    onClick={exportPng}
                    title={'把当前筛选导出成一张 PNG，按' + GROUPING_LABEL[grouping] + '分块，可直接发群里催办'}
                    className="border-brand-300 bg-brand-50 text-brand-700 hover:border-brand-300 hover:bg-brand-100 dark:border-brand-700 dark:bg-brand-900/30 dark:text-brand-300"
                  >
                    导出图片
                  </ExportButton>
                  <ExportButton onClick={exportCsv}>导出 CSV</ExportButton>
                </div>
              </div>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full table-auto text-left text-xs">
                  <thead className="text-[11px] text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="py-1.5 pr-3 font-medium">模块</th>
                      <th className="py-1.5 pr-3 font-medium">学生</th>
                      <th className="py-1.5 pr-3 font-medium">科组</th>
                      <th className="py-1.5 pr-3 font-medium">校区</th>
                      <th className="py-1.5 pr-3 font-medium">科目</th>
                      <th className="py-1.5 pr-3 font-medium">老师</th>
                      <th className="py-1.5 pr-3 font-medium">日期</th>
                      <th className="py-1.5 pr-3 font-medium">状态</th>
                      <th className="py-1.5 pr-3 text-right font-medium">缺口</th>
                      <th className="py-1.5 text-right font-medium">详情</th>
                    </tr>
                  </thead>
                  <tbody className="text-slate-600 dark:text-slate-300">
                    {visible.map((item, index) => {
                      const rowKey = String((currentPage - 1) * PAGE_SIZE + index);
                      const open = expanded === rowKey;
                      const rawFields = Object.entries(item.raw ?? {}).filter(
                        ([, value]) =>
                          (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') &&
                          String(value).trim() !== '' &&
                          String(value) !== '0',
                      );
                      return (
                        <Fragment key={rowKey}>
                          <tr className="border-t border-slate-100 dark:border-slate-800">
                            <td className="py-1.5 pr-3 whitespace-nowrap text-slate-500 dark:text-slate-400">
                              {item.label}
                            </td>
                            <td className="max-w-[12rem] break-words py-1.5 pr-3 align-top text-slate-700 [overflow-wrap:anywhere] dark:text-slate-200">
                              {item.student}
                            </td>
                            <td className="py-1.5 pr-3 align-top text-slate-500 dark:text-slate-400">{item.group}</td>
                            <td className="max-w-[10rem] break-words py-1.5 pr-3 align-top text-slate-500 [overflow-wrap:anywhere] dark:text-slate-400">
                              {item.campus || '未标注校区'}
                            </td>
                            <td className="py-1.5 pr-3 align-top text-slate-500 dark:text-slate-400">{item.subject}</td>
                            <td className="max-w-[10rem] break-words py-1.5 pr-3 align-top text-slate-500 [overflow-wrap:anywhere] dark:text-slate-400">
                              {item.teacher}
                            </td>
                            <td className="whitespace-nowrap py-1.5 pr-3 align-top tabular-nums text-slate-500 dark:text-slate-400">
                              {item.date}
                            </td>
                            <td className="whitespace-nowrap py-1.5 pr-3 align-top text-slate-500 dark:text-slate-400">
                              {item.state}
                            </td>
                            <td className="whitespace-nowrap py-1.5 pr-3 text-right align-top font-medium tabular-nums text-amber-600 dark:text-amber-400">
                              {item.missing}
                              <span className="block text-[11px] font-normal text-slate-500 dark:text-slate-400">
                                已 {item.done} / 应 {item.must}
                              </span>
                            </td>
                            <td className="whitespace-nowrap py-1.5 text-right align-top">
                              <button
                                type="button"
                                onClick={() => setExpanded(open ? null : rowKey)}
                                aria-expanded={open}
                                aria-label={(open ? '收起 ' : '查看 ') + item.student + ' ' + item.label + ' 明细'}
                                className="rounded-md border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                              >
                                {open ? '收起' : '明细'}
                              </button>
                            </td>
                          </tr>
                          {open && (
                            <tr className="bg-slate-50/70 dark:bg-slate-800/30">
                              <td colSpan={10} className="px-3 py-2.5">
                                {rawFields.length > 0 ? (
                                  <>
                                    <p className="mb-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                                      教学平台原始字段 · {item.label} · {item.student}（只读）
                                    </p>
                                    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] sm:grid-cols-3 xl:grid-cols-4">
                                      {rawFields.map(([key, value]) => (
                                        <div key={key} className="flex min-w-0 gap-1.5">
                                          <dt className="shrink-0 text-slate-500 dark:text-slate-400">
                                            {DETAIL_LABELS[key] ?? key}
                                          </dt>
                                          <dd className="break-words text-slate-700 [overflow-wrap:anywhere] dark:text-slate-200">
                                            {String(value)}
                                          </dd>
                                        </div>
                                      ))}
                                    </dl>
                                  </>
                                ) : (
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                    这条记录来自旧快照，没有原始字段明细；重新同步后即可查看。编号、截止日期等也可在「导出
                                    CSV」里找到。
                                  </p>
                                )}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span>
                  当前筛选 {items.length} 条 · 本页显示第 {items.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1}–
                  {Math.min(currentPage * PAGE_SIZE, items.length)} 条
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPage(currentPage - 1)}
                    disabled={currentPage <= 1}
                    className="rounded-lg border border-slate-200 px-2.5 py-1 font-medium text-slate-600 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:text-slate-300"
                  >
                    上一页
                  </button>
                  <span className="tabular-nums">
                    第 {currentPage} / {pageCount} 页 · 每页 {PAGE_SIZE} 条
                  </span>
                  <button
                    type="button"
                    onClick={() => setPage(currentPage + 1)}
                    disabled={currentPage >= pageCount}
                    className="rounded-lg border border-slate-200 px-2.5 py-1 font-medium text-slate-600 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:text-slate-300"
                  >
                    下一页
                  </button>
                </div>
              </div>
              <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                「导出 CSV」包含当前模块、科组、状态、日期、老师筛选下的全部 {items.length} 条，不只是本页。
              </p>
              {board.unfinished.truncated && (
                <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
                  这份结果被提前截断，页面与导出都不完整；请重新同步后再试。
                </p>
              )}
            </div>
          </div>
        )}
        <p className="mt-3 text-[11px] leading-4 text-slate-500 dark:text-slate-400">{board.note}</p>
      </CardBody>
    </Card>
  );
}
