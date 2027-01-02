import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { cn } from '../../lib/utils';
import { downloadCsv, type CsvColumn } from '../../lib/exportCsv';
import { fetchManagerLedger, type ManagerLedger, type ManagerLedgerStudent } from '../../lib/operations';

/** 学管综合台账：学管汇总 → 学生 → 学生×科目；金额以外的指标都是小时。 */
type BalanceBand = 'all' | 'positive' | 'zero' | 'unallocated' | 'none';

const BALANCE_LABELS: Record<BalanceBand, string> = {
  all: '全部余额',
  positive: '仍有余额（> 0）',
  zero: '余额为 0',
  unallocated: '有未分配余额',
  none: '无余额记录',
};
const SOURCE_LABELS: Record<ManagerLedgerStudent['restHoursSource'], string> = {
  register: '在册余额',
  'subject-sum': '科目余额合计',
  none: '无余额记录',
};

export const LEDGER_CSV_COLUMNS: CsvColumn<ManagerLedgerStudent>[] = [
  { label: '学管', value: (row) => row.managerName || '未分配学管' },
  { label: '学管工号', value: (row) => row.managerNo },
  { label: '学生', value: (row) => row.studentName },
  { label: '学生ID', value: (row) => row.studentId },
  { label: '年级', value: (row) => row.grade },
  { label: '学生状态', value: (row) => row.status },
  { label: '在册余额(小时)', value: (row) => row.restHours },
  { label: '余额来源', value: (row) => SOURCE_LABELS[row.restHoursSource] },
  { label: '科目余额合计(小时)', value: (row) => row.subjectRestHours },
  { label: '未分配余额(小时)', value: (row) => row.unallocatedHours },
  { label: '在读科目数', value: (row) => row.subjectCount },
  { label: '本月课消(小时)', value: (row) => row.consumeHours },
  { label: '有课消科目数', value: (row) => row.consumeSubjectCount },
];

function hours(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : value.toFixed(1) + 'h';
}

function managerLabel(ledger: ManagerLedger, key: string): string {
  const manager = ledger.managers.find((item) => item.managerKey === key);
  return manager?.managerName || '未分配学管';
}

function formatStamp(raw: string | null): string {
  if (!raw) return '—';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    date.getFullYear() +
    '-' +
    pad(date.getMonth() + 1) +
    '-' +
    pad(date.getDate()) +
    ' ' +
    pad(date.getHours()) +
    ':' +
    pad(date.getMinutes())
  );
}

function Figure({
  label,
  value,
  hint,
  tone = 'slate',
}: {
  label: string;
  value: string;
  hint: string;
  tone?: 'slate' | 'sky' | 'emerald' | 'amber' | 'violet';
}) {
  const tones = {
    slate: 'border-slate-200 bg-white dark:border-slate-700/60 dark:bg-slate-900',
    sky: 'border-sky-200 bg-sky-50/70 dark:border-sky-800/50 dark:bg-sky-900/20',
    emerald: 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-800/50 dark:bg-emerald-900/20',
    amber: 'border-amber-200 bg-amber-50/70 dark:border-amber-800/50 dark:bg-amber-900/20',
    violet: 'border-violet-200 bg-violet-50/70 dark:border-violet-800/50 dark:bg-violet-900/20',
  };
  return (
    <div className={cn('rounded-2xl border p-4 shadow-sm', tones[tone])}>
      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">{value}</p>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{hint}</p>
    </div>
  );
}

/**
 * 第三层明细行：直接渲染在点击的学生行下方（表格 tbody 内），
 * 避免 399 名学生的长表格把明细推到表格末尾、点击后看不到任何反馈。
 */
function StudentDetailRow({
  id,
  student,
  colSpan,
  onClose,
}: {
  id: string;
  student: ManagerLedgerStudent;
  colSpan: number;
  onClose: () => void;
}) {
  const cellRef = useRef<HTMLTableCellElement>(null);
  useEffect(() => {
    const node = cellRef.current;
    if (node && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest' });
  }, []);
  const emptyHint =
    student.consumeHours > 0
      ? '该生只有月课消记录，没有在读或待开课的科目余额快照。'
      : student.restHours !== null
        ? '该生在册快照有余额，但暂无科目余额快照，本月也没有课消记录。'
        : '该生暂无科目余额快照，本月也没有课消记录。';
  return (
    <tr className="bg-brand-50/30 dark:bg-brand-900/10">
      <td id={id} ref={cellRef} colSpan={colSpan} className="p-3" data-testid="ledger-student-detail">
        <div className="rounded-2xl border border-brand-200 bg-white p-4 shadow-sm dark:border-brand-900/60 dark:bg-slate-900">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h4 className="text-base font-semibold text-slate-800 dark:text-slate-100">
                第三层 · {student.studentName} 的科目明细
              </h4>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {student.studentId} · {student.managerName || '未分配学管'} · {student.grade || '年级未填'} ·{' '}
                {student.status}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-2 py-1 text-xs text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              收起科目明细
            </button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
              在册总余额 <b className="tabular-nums">{hours(student.restHours)}</b>（
              {SOURCE_LABELS[student.restHoursSource]}）
            </span>
            <span className="rounded-lg bg-sky-50 px-2.5 py-1 text-sky-800 dark:bg-sky-900/30 dark:text-sky-300">
              科目余额合计 <b className="tabular-nums">{hours(student.subjectRestHours)}</b>
            </span>
            {student.unallocatedHours > 0 && (
              <span className="rounded-lg bg-amber-50 px-2.5 py-1 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">
                未分配余额 <b className="tabular-nums">{hours(student.unallocatedHours)}</b>
                ：在册总额高于在读科目合计，合同可能待开课或未分配，请核实
              </span>
            )}
            <span className="rounded-lg bg-emerald-50 px-2.5 py-1 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300">
              本月已消耗 <b className="tabular-nums">{hours(student.consumeHours)}</b>
            </span>
          </div>
          {student.subjects.length > 0 ? (
            <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
              <table
                className="w-full min-w-[720px] text-left text-xs"
                aria-label={student.studentName + ' 的科目明细'}
              >
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400">
                  <tr>
                    {['科目', '科目剩余课时', '科目状态', '产品类型', '最近变更', '本月课消'].map((heading) => (
                      <th key={heading} scope="col" className="whitespace-nowrap px-3 py-2 font-medium">
                        {heading}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {student.subjects.map((item) => (
                    <tr key={item.subject}>
                      <td className="whitespace-nowrap px-3 py-2.5 font-medium text-slate-800 dark:text-slate-100">
                        {item.subject}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{hours(item.remainingHours)}</td>
                      <td className="px-3 py-2.5">{item.statuses.length > 0 ? item.statuses.join(' / ') : '—'}</td>
                      <td className="px-3 py-2.5">
                        {item.productTypes.length > 0 ? item.productTypes.join(' / ') : '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-slate-500 dark:text-slate-400">
                        {item.lastChangeDate || '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{hours(item.consumeHours)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p
              data-testid="ledger-subject-empty"
              className="mt-3 rounded-xl border border-dashed border-slate-300 px-3 py-4 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400"
            >
              暂无学生×科目明细：{emptyHint}
            </p>
          )}
        </div>
      </td>
    </tr>
  );
}

export default function ManagerLedgerView({ refreshKey = 0 }: { refreshKey?: number }) {
  const [ledger, setLedger] = useState<ManagerLedger | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [query, setQuery] = useState('');
  const [managerKey, setManagerKey] = useState('all');
  const [status, setStatus] = useState('all');
  const [balanceBand, setBalanceBand] = useState<BalanceBand>('all');
  const [subject, setSubject] = useState('all');
  const [selectedStudentKey, setSelectedStudentKey] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetchManagerLedger()
      .then((result) => {
        if (active) {
          setLedger(result);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : '学管综合台账读取失败');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshKey, reloadVersion]);

  const statuses = useMemo(
    () => [...new Set((ledger?.students ?? []).map((row) => row.status).filter(Boolean))].sort(),
    [ledger],
  );
  const subjects = useMemo(
    () =>
      [
        ...new Set((ledger?.students ?? []).flatMap((row) => row.subjects.map((item) => item.subject)).filter(Boolean)),
      ].sort(),
    [ledger],
  );

  const filteredStudents = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return (ledger?.students ?? []).filter((row) => {
      if (managerKey !== 'all' && row.managerKey !== managerKey) return false;
      if (status !== 'all' && row.status !== status) return false;
      if (subject !== 'all' && !row.subjects.some((item) => item.subject === subject)) return false;
      if (balanceBand === 'positive' && !(row.restHours !== null && row.restHours > 0)) return false;
      if (balanceBand === 'zero' && !(row.restHours !== null && row.restHours <= 0)) return false;
      if (balanceBand === 'unallocated' && !(row.unallocatedHours > 0)) return false;
      if (balanceBand === 'none' && row.restHours !== null) return false;
      if (!keyword) return true;
      return [row.studentName, row.studentId, row.managerName ?? '', row.grade ?? ''].some((value) =>
        value.toLowerCase().includes(keyword),
      );
    });
  }, [ledger, query, managerKey, status, balanceBand, subject]);

  const filtering =
    query.trim() !== '' || managerKey !== 'all' || status !== 'all' || balanceBand !== 'all' || subject !== 'all';
  const clearFilters = () => {
    setQuery('');
    setManagerKey('all');
    setStatus('all');
    setBalanceBand('all');
    setSubject('all');
  };
  const exportRows = () => {
    if (!ledger) return;
    downloadCsv(
      '学管综合台账-' + (ledger.month || '当前') + (filtering ? '-筛选结果' : ''),
      LEDGER_CSV_COLUMNS,
      filteredStudents,
    );
  };

  return (
    <section className="space-y-5" aria-label="学管综合台账">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">学管综合管理台账</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            从学管到单个学生，再下钻到学生 × 科目：余额在哪里、哪些科目待开课、本月实际用了多少课时。
          </p>
        </div>
        {ledger && (
          <button
            type="button"
            onClick={exportRows}
            disabled={filteredStudents.length === 0}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            导出当前学生（{filteredStudents.length}）
          </button>
        )}
      </div>

      {loading && (
        <div
          role="status"
          className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900"
        >
          正在读取学管综合台账…
        </div>
      )}
      {error && !loading && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-300"
        >
          {error}
          <button type="button" onClick={() => setReloadVersion((v) => v + 1)} className="ml-3 font-medium underline">
            重试
          </button>
        </div>
      )}
      {!loading && !error && !ledger && (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white/60 px-4 py-10 text-center dark:border-slate-700 dark:bg-slate-900/40">
          <p className="text-sm font-medium text-slate-700 dark:text-slate-200">还没有可用的学管台账</p>
          <p className="mx-auto mt-2 max-w-xl text-xs leading-5 text-slate-500 dark:text-slate-400">
            到「数据同步」更新当月的续生率学生明细、在册余额与预排课消快照。系统会选你最新一个同时有在册学生或科目余额的批次，不需要再选一次。
          </p>
          <Link
            to="/data-governance?view=sync"
            className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline dark:text-brand-300"
          >
            去数据同步
          </Link>
        </div>
      )}

      {ledger && !loading && !error && (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200">
              本地口径汇总
            </span>
            <span>
              统计月份 {ledger.month || '未识别'} · 余额快照 {ledger.snapshotAt || '—'} · 读取于{' '}
              {formatStamp(ledger.fetchedAt)}
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6" data-testid="ledger-kpis">
            <Figure
              label="覆盖学生"
              value={String(ledger.totals.students)}
              hint={`在册 ${ledger.totals.registerStudents} 人 · 有余额 ${ledger.totals.balanceStudents} 人`}
            />
            <Figure label="在册余额" value={hours(ledger.totals.restHours)} hint="优先取在册学生总余额" tone="sky" />
            <Figure
              label="科目余额合计"
              value={hours(ledger.totals.subjectRestHours)}
              hint={`${ledger.totals.balanceRows} 条余额快照按学生×科聚合`}
              tone="sky"
            />
            <Figure
              label="未分配余额"
              value={hours(ledger.totals.unallocatedHours)}
              hint="在册总余额 − 在读科目余额，待核实合同"
              tone="amber"
            />
            <Figure
              label="本月课消"
              value={hours(ledger.totals.consumeHours)}
              hint={`${ledger.totals.consumeStudents} 人有课消 · ${ledger.totals.consumeRows} 条月课消记录`}
              tone="emerald"
            />
            <Figure
              label="待开课科目"
              value={String(ledger.totals.pendingSubjects)}
              hint={`${ledger.totals.subjectCount} 个在读/待开学科目 · 提前确认排课`}
              tone="violet"
            />
          </div>
          <p className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs leading-5 text-slate-600 dark:border-slate-700/60 dark:bg-slate-900/50 dark:text-slate-400">
            {ledger.note}
          </p>

          <div>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">
                第一层 · 学管汇总（{ledger.managers.length}）
              </h3>
              <span className="text-xs text-slate-500">点学管姓名可直接筛出他名下的学生</span>
            </div>
            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700/60 dark:bg-slate-900">
              <table className="w-full min-w-[980px] text-left text-xs" aria-label="学管汇总">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400">
                  <tr>
                    {[
                      '学管',
                      '学生',
                      '在读 / 停课 / 待开课',
                      '余额科目数',
                      '待开课科目',
                      '在册余额',
                      '科目余额合计',
                      '未分配余额',
                      '本月课消',
                      '人均课消',
                    ].map((heading) => (
                      <th key={heading} scope="col" className="whitespace-nowrap px-3 py-2.5 font-medium">
                        {heading}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {ledger.managers.map((manager) => {
                    const label = manager.managerName || '未分配学管';
                    const active = managerKey === manager.managerKey;
                    return (
                      <tr key={manager.managerKey} className={cn(active && 'bg-brand-50/60 dark:bg-brand-900/20')}>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <button
                            type="button"
                            aria-label={'按学管筛选 ' + label}
                            aria-pressed={active}
                            onClick={() => setManagerKey(active ? 'all' : manager.managerKey)}
                            className={cn(
                              'rounded text-left font-medium hover:underline',
                              active ? 'text-brand-700 dark:text-brand-300' : 'text-slate-800 dark:text-slate-100',
                            )}
                          >
                            {label}
                            {manager.managerNo && (
                              <span className="ml-1.5 font-normal text-slate-500">{manager.managerNo}</span>
                            )}
                          </button>
                        </td>
                        <td className="px-3 py-2.5 tabular-nums">{manager.students}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">
                          <span className="text-emerald-700 dark:text-emerald-400">{manager.inClassStudents}</span> /{' '}
                          <span className="text-amber-700 dark:text-amber-400">{manager.stopStudents}</span> /{' '}
                          <span className="text-violet-700 dark:text-violet-400">{manager.pendingStudents}</span>
                        </td>
                        <td className="px-3 py-2.5 tabular-nums">{manager.subjectCount}</td>
                        <td
                          className={cn(
                            'px-3 py-2.5 tabular-nums',
                            manager.pendingSubjects > 0 && 'font-semibold text-violet-700 dark:text-violet-400',
                          )}
                        >
                          {manager.pendingSubjects}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 tabular-nums font-medium">
                          {hours(manager.restHours)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">
                          {hours(manager.subjectRestHours)}
                        </td>
                        <td
                          className={cn(
                            'whitespace-nowrap px-3 py-2.5 tabular-nums',
                            manager.unallocatedHours > 0 && 'font-medium text-amber-700 dark:text-amber-400',
                          )}
                        >
                          {hours(manager.unallocatedHours)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{hours(manager.consumeHours)}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{hours(manager.avgConsumeHours)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">第二层 · 学生明细</h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400" data-testid="ledger-filter-summary">
                  筛出 {filteredStudents.length} / 共 {ledger.students.length} 名学生
                  {managerKey !== 'all' ? ' · 当前学管 ' + managerLabel(ledger, managerKey) : ''}
                </p>
              </div>
              {filtering && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  清空筛选
                </button>
              )}
            </div>
            <div className="grid gap-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm dark:border-slate-700/60 dark:bg-slate-900 sm:grid-cols-2 xl:grid-cols-5">
              <input
                type="search"
                aria-label="搜索学管台账学生"
                placeholder="搜姓名 / 学生ID / 学管 / 年级"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 outline-none placeholder:text-slate-500 focus:border-brand-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              />
              <select
                aria-label="按学管筛选"
                value={managerKey}
                onChange={(event) => setManagerKey(event.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              >
                <option value="all">全部学管</option>
                {ledger.managers.map((manager) => (
                  <option key={manager.managerKey} value={manager.managerKey}>
                    {manager.managerName || '未分配学管'}
                    {manager.managerNo ? '（' + manager.managerNo + '）' : ''}
                  </option>
                ))}
              </select>
              <select
                aria-label="按学生状态筛选"
                value={status}
                onChange={(event) => setStatus(event.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              >
                <option value="all">全部状态</option>
                {statuses.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
              <select
                aria-label="按余额情况筛选"
                value={balanceBand}
                onChange={(event) => setBalanceBand(event.target.value as BalanceBand)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              >
                {Object.entries(BALANCE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                aria-label="按科目筛选"
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              >
                <option value="all">全部科目</option>
                {subjects.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>
            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700/60 dark:bg-slate-900">
              <table className="w-full min-w-[920px] text-left text-xs" aria-label="学管台账学生明细">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400">
                  <tr>
                    {['学生', '学管', '年级', '状态', '在册余额', '余额科目数', '未分配余额', '本月课消', '科目'].map(
                      (heading) => (
                        <th key={heading} scope="col" className="whitespace-nowrap px-3 py-2.5 font-medium">
                          {heading}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredStudents.map((student) => {
                    const active = selectedStudentKey === student.key;
                    const detailId = 'ledger-student-detail-' + student.key.replace(/[^A-Za-z0-9_-]/g, '_');
                    return (
                      <Fragment key={student.key}>
                        <tr className={cn(active && 'bg-brand-50/60 dark:bg-brand-900/20')}>
                          <td className="whitespace-nowrap px-3 py-2.5">
                            <div className="font-medium text-slate-800 dark:text-slate-100">{student.studentName}</div>
                            <div className="mt-0.5 font-mono text-[11px] text-slate-500">{student.studentId}</div>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-slate-600 dark:text-slate-300">
                            {student.managerName || '未分配学管'}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5">{student.grade || '—'}</td>
                          <td className="whitespace-nowrap px-3 py-2.5">
                            <span
                              className={cn(
                                'rounded-full px-2 py-0.5 text-[11px] font-medium',
                                student.status === '在读'
                                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                                  : student.status === '停课'
                                    ? 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'
                                    : student.status === '待开课'
                                      ? 'bg-violet-50 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300'
                                      : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
                              )}
                            >
                              {student.status}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5">
                            <div className="font-medium tabular-nums text-slate-800 dark:text-slate-100">
                              {hours(student.restHours)}
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500">
                              {SOURCE_LABELS[student.restHoursSource]}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 tabular-nums">{student.subjectCount}</td>
                          <td
                            className={cn(
                              'whitespace-nowrap px-3 py-2.5 tabular-nums',
                              student.unallocatedHours > 0 && 'font-medium text-amber-700 dark:text-amber-400',
                            )}
                          >
                            {student.unallocatedHours > 0 ? hours(student.unallocatedHours) : '—'}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{hours(student.consumeHours)}</td>
                          <td className="px-3 py-2.5">
                            <button
                              type="button"
                              aria-label={'查看 ' + student.studentName + ' 的科目明细'}
                              aria-expanded={active}
                              aria-controls={detailId}
                              onClick={() => setSelectedStudentKey(active ? null : student.key)}
                              className="whitespace-nowrap rounded-md border border-slate-300 px-2 py-1 text-xs font-medium text-slate-600 hover:border-brand-400 hover:text-brand-700 dark:border-slate-700 dark:text-slate-300 dark:hover:text-brand-300"
                            >
                              {active ? '已展开' : '科目明细'}
                            </button>
                          </td>
                        </tr>
                        {active && (
                          <StudentDetailRow
                            id={detailId}
                            student={student}
                            colSpan={9}
                            onClose={() => setSelectedStudentKey(null)}
                          />
                        )}
                      </Fragment>
                    );
                  })}
                  {filteredStudents.length === 0 && (
                    <tr>
                      <td colSpan={9} className="px-3 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                        没有符合当前筛选条件的学生。
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
