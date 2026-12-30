import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Download,
  Flame,
  Gauge,
  ImageDown,
  PauseCircle,
  RefreshCw,
  Users,
  Wallet,
  Target,
  Phone,
  Undo2,
} from 'lucide-react';
import { api } from '../../api/client';
import { Badge } from '../../components/ui/Badge';
import ExportButton from '../ui/ExportButton';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import KpiCard, { type KpiFreshness } from './KpiCard';
import { BoardFoot, CaliberStrip } from './CaliberStrip';
import SubjectTurnoverCard from './SubjectTurnoverCard';
import { downloadCsv, type CsvColumn } from '../../lib/exportCsv';
import { buildLedgerSheet, ledgerSheetFilename } from '../../lib/ledgerSheet';
import { downloadPendingSheetPng } from '../../lib/exportImage';
import { cn } from '../../lib/utils';
import type { ManagerLedger, ManagerLedgerRow, SubjectTurnover } from '../../lib/renewal';

/**
 * 学管综合管理台账：一位学管一行，把开会要用的数放一起。
 *
 * 这里只做「读」，所有口径由服务端 managerLedger.ts 决定并在顶部口径条写明：
 * 学管不做续科率；未支付券按学生当前学管归；没有业绩表的批次留空而不是填 0。
 */

type SortKey =
  'hours' | 'paused' | 'consume' | 'turnover' | 'students' | 'rate' | 'deposit' | 'perf' | 'refund' | 'todos';

const SORTS: { key: SortKey; label: string; numeric: boolean; title: string }[] = [
  { key: 'hours', label: '剩余课时', numeric: true, title: '最新余额快照里这位学管名下学生的剩余课时合计' },
  {
    key: 'paused',
    label: '停课课时',
    numeric: true,
    title: '状态为「停课」的学生还压着多少课时：这些人课消为 0，最该先打',
  },
  { key: 'consume', label: '本月课消', numeric: true, title: '本月课消小时，取自课时与消耗（按月）' },
  { key: 'turnover', label: '周转率', numeric: true, title: '本月课消 ÷ 剩余课时：越低说明课时压得越死' },
  { key: 'students', label: '在册学生', numeric: true, title: '最新余额快照里的在册学生数' },
  { key: 'rate', label: '续生率', numeric: true, title: '续生率学生明细里已续 ÷ 覆盖学生' },
  { key: 'deposit', label: '未支付待收', numeric: true, title: '未支付定金券金额，按学生当前学管归' },
  { key: 'perf', label: '续费业绩', numeric: true, title: '个人业绩统计里的续费合同金额' },
  {
    key: 'refund',
    label: '本月退费',
    numeric: true,
    title: '个人业绩统计里这位学管名下的退费合同金额（取绝对值）：业绩涨了但退费也涨，说明续进来的又走了',
  },
  { key: 'todos', label: '今日待办', numeric: true, title: '今日行动里属于这位学管的条数' },
];

function yuan(value: number): string {
  return '¥' + Math.round(value).toLocaleString('zh-CN');
}

function hours(value: number): string {
  return value.toFixed(1) + 'h';
}

function pct(value: number | null): string {
  return value == null ? '—' : value.toFixed(2) + '%';
}

/** 表格里的退费：没退过写 0（方便一眼看出谁真的没退），整批没有业绩表才写破折号 */
function refundText(row: { refund: number | null; refundContracts: number }): string {
  if (row.refund === null) return '—';
  if (row.refund === 0) return '0';
  return yuan(row.refund) + (row.refundContracts > 0 ? '（' + row.refundContracts + ' 单）' : '');
}

function rateTone(rate: number | null): string {
  if (rate == null) return 'text-slate-500 dark:text-slate-400';
  if (rate >= 70) return 'text-emerald-600 dark:text-emerald-400';
  if (rate >= 50) return 'text-amber-600 dark:text-amber-400';
  return 'text-red-600 dark:text-red-400';
}

function sortValue(row: ManagerLedgerRow, key: SortKey): number {
  switch (key) {
    case 'hours':
      return row.hours;
    case 'paused':
      return row.pausedHours;
    case 'consume':
      return row.consumeHours;
    case 'turnover':
      return row.turnoverRate ?? -1;
    case 'students':
      return row.students;
    case 'rate':
      return row.renewRate ?? -1;
    case 'deposit':
      return row.depositUnpaid;
    case 'perf':
      return row.perf ?? -1;
    case 'refund':
      return row.refund ?? -1;
    case 'todos':
      return row.todos;
    default:
      return 0;
  }
}

/** 周转率越低越危险：低于 5% 说明这个月基本没在消耗课时 */
function turnoverTone(rate: number | null): string {
  if (rate == null) return 'text-slate-500 dark:text-slate-400';
  if (rate < 5) return 'text-red-600 dark:text-red-400';
  if (rate < 10) return 'text-amber-600 dark:text-amber-400';
  return 'text-emerald-600 dark:text-emerald-400';
}

interface Props {
  reportId: number;
  /** 展开行里「看复课清单」：把当前学管带过去，停课页按学管直接筛好。 */
  onOpenPaused?: (manager: string) => void;
  freshness?: KpiFreshness;
}

export default function ManagerLedgerView({ reportId, freshness, onOpenPaused }: Props) {
  const [data, setData] = useState<ManagerLedger | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>('hours');
  const [asc, setAsc] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [onlyUnrenewed, setOnlyUnrenewed] = useState(false);
  const [onlyPaused, setOnlyPaused] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await api.get<ManagerLedger>(
        '/renewal/analytics/manager-ledger?reportId=' + reportId + '&department=' + encodeURIComponent('学习管理部'),
      );
      setData(response);
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : '学管台账加载失败');
    } finally {
      setLoading(false);
    }
  }, [reportId]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(() => {
    const list = (data?.rows ?? []).filter((row) => {
      if (onlyUnrenewed && row.notRenewed <= 0) return false;
      if (onlyPaused && row.pausedStudents <= 0) return false;
      if (!keyword.trim()) return true;
      const text = keyword.trim();
      return row.manager.includes(text) || (row.managerNo ?? '').includes(text);
    });
    const sorted = [...list].sort((a, b) => {
      const diff = sortValue(a, sortKey) - sortValue(b, sortKey);
      return asc ? diff : -diff;
    });
    return sorted;
  }, [data, keyword, onlyUnrenewed, onlyPaused, sortKey, asc]);

  const filtering = keyword.trim().length > 0 || onlyUnrenewed || onlyPaused;

  const totals = data?.totals;
  const meta = data?.meta;

  const columns: CsvColumn<ManagerLedgerRow>[] = [
    { label: '学管', value: (row) => row.manager },
    { label: '工号', value: (row) => row.managerNo ?? '' },
    { label: '在册学生', value: (row) => row.students },
    { label: '剩余课时', value: (row) => row.hours },
    { label: '续生率学生数', value: (row) => row.renewStudents },
    { label: '已续', value: (row) => row.renewed },
    { label: '未续', value: (row) => row.notRenewed },
    { label: '续生率(%)', value: (row) => row.renewRate ?? '' },
    { label: '未支付待收', value: (row) => row.depositUnpaid },
    { label: '未支付券张数', value: (row) => row.depositCoupons },
    { label: '续费业绩', value: (row) => row.perf ?? '' },
    { label: '本月退费', value: (row) => row.refund ?? '' },
    { label: '本月退费合同数', value: (row) => row.refundContracts },
    { label: '今日待办', value: (row) => row.todos },
    { label: '今日已排', value: (row) => row.picked },
    { label: '停课学生', value: (row) => row.pausedStudents },
    { label: '停课课时', value: (row) => row.pausedHours },
    { label: '本月课消', value: (row) => row.consumeHours },
    { label: '课消学生', value: (row) => row.consumeStudents },
    { label: '周转率(%)', value: (row) => row.turnoverRate ?? '' },
  ];

  function exportCsv() {
    if (!data) return;
    downloadCsv('学管台账-' + (meta?.snapshotDate ?? '最新') + '.csv', columns, rows);
  }

  /**
   * 导出一张例会图：台账 + 合计 + 科目周转。科目周转是独立接口，点导出时现取，
   * 取不到就只画台账，不因为一个次要块失败而整张图出不来。
   */
  async function exportPng() {
    if (!data) return;
    setExporting(true);
    try {
      const turnover = await api
        .get<SubjectTurnover>('/renewal/analytics/subject-turnover?reportId=' + reportId)
        .catch(() => null);
      const filterText = [
        keyword.trim() ? '搜「' + keyword.trim() + '」' : '',
        onlyUnrenewed ? '只看有未续' : '',
        onlyPaused ? '只看有停课' : '',
      ]
        .filter(Boolean)
        .join(' · ');
      const sheet = buildLedgerSheet({
        ledger: { ...data, rows },
        turnover,
        filterText: filterText || undefined,
        generatedAt: new Date().toLocaleString('zh-CN'),
      });
      downloadPendingSheetPng(sheet, ledgerSheetFilename(meta?.snapshotDate ?? null, filterText || undefined));
    } finally {
      setExporting(false);
    }
  }

  if (loading && !data) {
    return (
      <Card>
        <CardBody className="flex items-center gap-2 py-10 text-sm text-slate-500 dark:text-slate-400">
          <RefreshCw className="h-4 w-4 animate-spin" aria-hidden />
          正在汇总学管台账…
        </CardBody>
      </Card>
    );
  }

  if (error && !data) {
    return (
      <Card>
        <CardBody className="py-8">
          <EmptyState
            icon={<AlertTriangle className="h-5 w-5" aria-hidden />}
            title="学管台账没读出来"
            description={error}
            action={
              <button
                type="button"
                onClick={() => void load()}
                className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700"
              >
                重试
              </button>
            }
          />
        </CardBody>
      </Card>
    );
  }

  if (!data || !totals) return null;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <KpiCard
          label="在册学生"
          value={String(totals.students)}
          unit="人"
          tone="brand"
          freshness={freshness}
          hint={meta?.snapshotDate ? '余额快照 ' + meta.snapshotDate : undefined}
          icon={<Users className="h-4 w-4" aria-hidden />}
        />
        <KpiCard
          label="剩余课时"
          value={hours(totals.hours)}
          tone="sky"
          freshness={freshness}
          hint="所有学管合计"
          icon={<Wallet className="h-4 w-4" aria-hidden />}
        />
        <KpiCard
          label="续生率"
          value={pct(totals.renewRate)}
          tone="violet"
          freshness={freshness}
          hint={totals.renewed + ' / ' + totals.renewStudents + ' 人已续'}
          progress={totals.renewRate ?? undefined}
          progressTone="brand"
          icon={<Target className="h-4 w-4" aria-hidden />}
        />
        <KpiCard
          label="未支付待收"
          value={yuan(totals.depositUnpaid)}
          tone="amber"
          freshness={freshness}
          hint={meta ? meta.couponCount + ' 张券 · 每张按学生学管归' : undefined}
          icon={<Wallet className="h-4 w-4" aria-hidden />}
        />
        <KpiCard
          label="续费业绩"
          value={totals.perf == null ? '—' : yuan(totals.perf)}
          tone="emerald"
          freshness={freshness}
          hint={meta?.perfSource === 'none' ? '这个批次没有业绩表' : '个人业绩统计续费金额'}
          icon={<Target className="h-4 w-4" aria-hidden />}
        />
        <KpiCard
          label="本月退费"
          value={totals.refund == null ? '—' : yuan(totals.refund)}
          tone="red"
          freshness={freshness}
          hint={
            meta?.refundMonth ? meta.refundMonth + ' · ' + totals.refundContracts + ' 单退费合同' : '这个批次没有业绩表'
          }
          icon={<Undo2 className="h-4 w-4" aria-hidden />}
        />
        <KpiCard
          label="今日待办"
          value={String(totals.todos)}
          unit="条"
          tone="slate"
          freshness={freshness}
          hint={'今天已排 ' + totals.picked + ' 条'}
          icon={<Phone className="h-4 w-4" aria-hidden />}
        />
        <KpiCard
          label="停课课时"
          value={hours(totals.pausedHours)}
          tone="red"
          freshness={freshness}
          hint={
            totals.pausedStudents +
            ' 人停课 · 占剩余 ' +
            (totals.hours > 0 ? ((totals.pausedHours / totals.hours) * 100).toFixed(1) : '0.0') +
            '%'
          }
          icon={<PauseCircle className="h-4 w-4" aria-hidden />}
        />
        <KpiCard
          label="本月课消"
          value={hours(totals.consumeHours)}
          tone="emerald"
          freshness={freshness}
          hint={
            meta?.consumeMonth
              ? meta.consumeMonth + ' · ' + totals.consumeStudents + ' 人有课消'
              : '这个批次没有课消数据'
          }
          icon={<Flame className="h-4 w-4" aria-hidden />}
        />
        <KpiCard
          label="课时周转"
          value={totals.turnoverRate == null ? '—' : totals.turnoverRate.toFixed(1) + '%'}
          tone="sky"
          freshness={freshness}
          hint="本月课消 ÷ 剩余课时；低于 5% 说明课时压住了"
          icon={<Gauge className="h-4 w-4" aria-hidden />}
        />
      </div>

      <CaliberStrip
        items={[
          { label: '在册学生 / 剩余课时', value: '最新余额快照去重', note: meta?.snapshotDate ?? '该批次没有余额快照' },
          { label: '续生率', value: '续生率学生明细', note: '学管台账只做续生率，不做续科率' },
          { label: '未支付待收', value: '学生当前学管', note: '一张券挂多个学生时金额平分' },
          {
            label: '续费业绩',
            value: meta?.perfSource === 'none' ? '无业绩表' : '个人业绩统计',
            note: '按「姓名(工号)」拆姓名汇总',
          },
          {
            label: '本月退费',
            value: meta?.perfSource === 'none' ? '无业绩表' : '个人业绩统计 · 退费合同',
            note: meta?.refundMonth ? '月份 ' + meta.refundMonth + '，金额取绝对值' : '整批没有退费合同',
          },
          { label: '停课课时', value: '状态=停课的学生余额', note: '仍计在剩余课时里，不重复扣减' },
          {
            label: '课时周转',
            value: '本月课消 ÷ 剩余课时',
            note: meta?.consumeMonth ? '课消月份 ' + meta.consumeMonth : '该批次没有课消数据',
          },
        ]}
        note={meta?.notes.join('；')}
      />

      <Card>
        <CardHeader
          title="学管台账"
          description="仅学习管理部（按业绩人员部门归属）· 一位学管一行：课时怎么分的（在册/停课/本月课消）、续生率、待收、业绩、今日待办；点学管看未续与停课名单"
          action={
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                placeholder="搜学管或工号"
                aria-label="搜索学管"
                className="h-8 w-36 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-brand-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              />
              <button
                type="button"
                onClick={() => setOnlyUnrenewed((value) => !value)}
                aria-pressed={onlyUnrenewed}
                className={cn(
                  'h-8 rounded-lg border px-2.5 text-xs',
                  onlyUnrenewed
                    ? 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-900/20 dark:text-amber-300'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-900',
                )}
              >
                只看有未续
              </button>
              <button
                type="button"
                onClick={() => setOnlyPaused((value) => !value)}
                aria-pressed={onlyPaused}
                className={cn(
                  'h-8 rounded-lg border px-2.5 text-xs',
                  onlyPaused
                    ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-900/20 dark:text-red-300'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-900',
                )}
              >
                只看有停课
              </button>
              <ExportButton
                onClick={() => void exportPng()}
                disabled={exporting}
                aria-label="导出台账图片"
                className="h-8"
              >
                <ImageDown className={cn('h-3.5 w-3.5', exporting && 'animate-pulse')} aria-hidden />
                导出图片
              </ExportButton>
              <ExportButton onClick={exportCsv} className="h-8">
                <Download className="h-3.5 w-3.5" aria-hidden />
                导出 CSV
              </ExportButton>
              <button
                type="button"
                onClick={() => void load()}
                aria-label="重新读取学管台账"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-900"
              >
                <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} aria-hidden />
                刷新
              </button>
            </div>
          }
        />
        <CardBody className="p-0">
          {error && (
            <div
              className="mx-5 mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-200"
              role="alert"
            >
              刷新失败，显示的是上一次结果：{error}
            </div>
          )}
          {filtering && (
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-5 py-2 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <span>
                筛出 {rows.length} / 共 {data.rows.length} 位学管
              </span>
              <button
                type="button"
                onClick={() => {
                  setKeyword('');
                  setOnlyUnrenewed(false);
                  setOnlyPaused(false);
                }}
                className="text-brand-600 hover:underline dark:text-brand-400"
              >
                清空筛选
              </button>
            </div>
          )}
          <div className="max-h-[72vh] overflow-auto rounded-xl border border-slate-100 dark:border-slate-800">
            <table className="w-full min-w-[1360px] text-sm">
              <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-900">
                <tr className="border-b border-slate-100 text-left text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-500">
                  <th className="px-5 py-2 font-medium">学管</th>
                  {SORTS.map((sort) => (
                    <th key={sort.key} className="px-3 py-2 text-right font-medium">
                      <button
                        type="button"
                        onClick={() => {
                          if (sortKey === sort.key) setAsc((value) => !value);
                          else {
                            setSortKey(sort.key);
                            setAsc(false);
                          }
                        }}
                        className={cn(
                          'inline-flex items-center gap-0.5 hover:text-slate-600 dark:hover:text-slate-300',
                          sortKey === sort.key && 'text-slate-700 dark:text-slate-200',
                        )}
                        aria-label={'按' + sort.label + '排序'}
                      >
                        {sort.label}
                        {sortKey === sort.key && (asc ? '↑' : '↓')}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const open = expanded === row.manager;
                  return (
                    <LedgerRows
                      key={row.manager}
                      row={row}
                      open={open}
                      onOpenPaused={onOpenPaused}
                      onToggle={() => setExpanded((current) => (current === row.manager ? null : row.manager))}
                    />
                  );
                })}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={11} className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                      当前筛选下没有学管；清空筛选看全部
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-200 bg-slate-50/70 text-slate-700 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-200">
                  <td className="px-5 py-2 text-xs font-medium">合计</td>
                  <td className="px-3 py-2 text-right tabular-nums">{hours(totals.hours)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-red-600 dark:text-red-400">
                    {totals.pausedHours > 0 ? hours(totals.pausedHours) : '—'}
                    {totals.pausedStudents > 0 && (
                      <span className="ml-1 text-[11px] text-slate-500 dark:text-slate-400">
                        {totals.pausedStudents} 人
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{hours(totals.consumeHours)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {totals.turnoverRate == null ? '—' : totals.turnoverRate.toFixed(1) + '%'}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{totals.students}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{pct(totals.renewRate)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{yuan(totals.depositUnpaid)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{totals.perf == null ? '—' : yuan(totals.perf)}</td>
                  <td
                    className={cn(
                      'px-3 py-2 text-right tabular-nums',
                      totals.refund != null && totals.refund > 0 && 'text-red-600 dark:text-red-400',
                    )}
                  >
                    {refundText(totals)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{totals.todos}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </CardBody>
        <BoardFoot>
          合计行按券自己的口径：80 张券就是 80 张，不因为一张券跨两位学管被算成 113；行内张数因此可能大于合计。
          停课课时只算状态为「停课」的学生余额，仍计在剩余课时里，不重复扣减；周转率 = 本月课消 ÷
          剩余课时，没有课消数据的批次留空。 本月退费取自个人业绩统计的退费合同金额（取绝对值），没退过写
          0、整批没有业绩表才留空；业绩涨、退费也涨的学管，这一列会亮。
        </BoardFoot>
      </Card>

      <SubjectTurnoverCard reportId={reportId} />
    </div>
  );
}

function LedgerRows({
  row,
  open,
  onToggle,
  onOpenPaused,
}: {
  row: ManagerLedgerRow;
  open: boolean;
  onToggle: () => void;
  onOpenPaused?: (manager: string) => void;
}) {
  return (
    <>
      <tr
        className={cn(
          'border-b border-slate-50 align-top dark:border-slate-800/60',
          open && 'bg-slate-50/70 dark:bg-slate-900/50',
        )}
      >
        <td className="px-5 py-2.5">
          <button
            type="button"
            onClick={onToggle}
            className="inline-flex items-center gap-1 text-left font-medium text-slate-700 hover:text-brand-600 dark:text-slate-200 dark:hover:text-brand-400"
            aria-expanded={open}
            aria-label={'展开 ' + row.manager + ' 的未续学生'}
          >
            {open ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" aria-hidden />
            )}
            {row.manager}
          </button>
          {row.managerNo && (
            <span className="ml-1 text-[11px] text-slate-500 dark:text-slate-400">{row.managerNo}</span>
          )}
        </td>
        <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">{hours(row.hours)}</td>
        <td className="px-3 py-2.5 text-right tabular-nums">
          {row.pausedStudents > 0 ? (
            <>
              <span className="text-red-600 dark:text-red-400">{hours(row.pausedHours)}</span>
              <span className="ml-1 text-[11px] text-slate-500 dark:text-slate-400">{row.pausedStudents} 人</span>
            </>
          ) : (
            <span className="text-slate-500 dark:text-slate-400">—</span>
          )}
        </td>
        <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
          {row.consumeHours > 0 ? (
            hours(row.consumeHours)
          ) : (
            <span className="text-slate-500 dark:text-slate-400">—</span>
          )}
        </td>
        <td className="px-3 py-2.5 text-right tabular-nums">
          <span className={turnoverTone(row.turnoverRate)}>
            {row.turnoverRate == null ? '—' : row.turnoverRate.toFixed(1) + '%'}
          </span>
        </td>
        <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">{row.students}</td>
        <td className="px-3 py-2.5 text-right tabular-nums">
          <span className={rateTone(row.renewRate)}>{pct(row.renewRate)}</span>
          <span className="ml-1 text-[11px] text-slate-500 dark:text-slate-400">
            {row.renewed}/{row.renewStudents}
          </span>
        </td>
        <td className="px-3 py-2.5 text-right tabular-nums text-amber-700 dark:text-amber-400">
          {row.depositUnpaid > 0 ? (
            yuan(row.depositUnpaid)
          ) : (
            <span className="text-slate-500 dark:text-slate-400">—</span>
          )}
          {row.depositCoupons > 0 && (
            <span className="ml-1 text-[11px] text-slate-500 dark:text-slate-400">{row.depositCoupons} 张</span>
          )}
        </td>
        <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
          {row.perf == null ? <span className="text-slate-500 dark:text-slate-400">—</span> : yuan(row.perf)}
        </td>
        <td className="px-3 py-2.5 text-right tabular-nums">
          <span
            className={
              row.refund != null && row.refund > 0
                ? 'text-red-600 dark:text-red-400'
                : 'text-slate-600 dark:text-slate-300'
            }
          >
            {refundText(row)}
          </span>
        </td>
        <td className="px-3 py-2.5 text-right tabular-nums">
          <span className="text-slate-600 dark:text-slate-300">{row.todos}</span>
          <span className="ml-1 text-[11px] text-slate-500 dark:text-slate-400">排 {row.picked}</span>
        </td>
      </tr>
      {open && (
        <tr className="border-b border-slate-50 bg-slate-50/50 dark:border-slate-800/60 dark:bg-slate-900/40">
          <td colSpan={11} className="px-5 py-3">
            <div className="grid gap-3 lg:grid-cols-2">
              <div>
                {row.notRenewedStudents.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">这位学管名下没有未续学生。</p>
                ) : (
                  <>
                    <p className="mb-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                      未续学生 {row.notRenewed} 人
                      {row.notRenewed > row.notRenewedStudents.length
                        ? '（只列前 ' + row.notRenewedStudents.length + ' 个，完整名单导出 CSV 后看续生率页）'
                        : ''}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {row.notRenewedStudents.map((name) => (
                        <Badge key={name} variant="warning">
                          {name}
                        </Badge>
                      ))}
                    </div>
                  </>
                )}
              </div>
              <div>
                {row.pausedStudentList.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">这位学管名下没有停课学生。</p>
                ) : (
                  <>
                    <p className="mb-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                      停课学生 {row.pausedStudents} 人 · 压着 {hours(row.pausedHours)}
                      {row.pausedStudents > row.pausedStudentList.length
                        ? '（只列前 ' + row.pausedStudentList.length + ' 个）'
                        : ''}
                      {onOpenPaused && (
                        <button
                          type="button"
                          onClick={() => onOpenPaused(row.manager)}
                          className="ml-2 font-medium text-brand-600 hover:underline dark:text-brand-300"
                        >
                          看复课清单 →
                        </button>
                      )}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {row.pausedStudentList.map((name) => (
                        <Badge key={name} variant="destructive">
                          {name}
                        </Badge>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
