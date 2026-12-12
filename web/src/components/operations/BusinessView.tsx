import { useCallback, useEffect, useState } from 'react';
import { Card, CardBody } from '../ui/Card';
import { CaliberStrip, BoardFoot } from '../renewal/CaliberStrip';
import { downloadCsv } from '../../lib/exportCsv';
import { cn } from '../../lib/utils';
import { wan2 as wan } from '../../lib/money';
import { DrillModal, type Drill } from './DrillModal';
import PlanPanel from './PlanPanel';
import SourcesPanel from './SourcesPanel';
import MetricTiles from './MetricTiles';
import { fetchMetricBoard, fetchMetricRaw, syncMetrics, type MetricBoard, type MetricReport } from '../../lib/metrics';
import {
  fetchBusiness,
  fetchBusinessLessons,
  OPS_BASIS_LABEL,
  type OpsBusiness,
  type OpsChurnItem,
  type OpsLessonWarningItem,
  type OpsProductKey,
  type OpsWarningBucket,
} from '../../lib/operations';

/**
 * 经营总览：本月按产品（1对1 / 1对多 / 合计）拆课时与营收，加科次流失和排课断档预警。
 *
 * 三件事在这一块必须同时成立，否则读的人会误判：
 *  1. 课时/科次是「本月课次月」，金额是「业绩快照的统计月」——两个月份口径不同，卡片上各自标出来；
 *  2. 每个数字都能点开看是哪几节课、哪几笔钱，并且能导出（用户明确要求「点击后出现明细」）；
 *  3. 预警不是「没上课」四个字，要分得清是课时用完了（谈续费）还是排课没排（谈排课）。
 */

const SKY = '#0ea5e9';
const AMBER = '#f59e0b';
const PURPLE = '#8b5cf6';
const GREEN = '#16a34a';
const RED = '#ef4444';
const GRAY = '#94a3b8';

function hours(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + ' h';
}

/** 原始行里的值 → 表格单元格：对象/数组原样 JSON，null 给空串 */
function cellText(value: unknown): string | number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  return JSON.stringify(value);
}

function money(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  const rounded = Math.round(value * 100) / 100;
  return '¥' + rounded.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

const BUCKETS: Array<{ key: OpsWarningBucket; label: string; hint: string; color: string }> = [
  { key: 'exhausted', label: '课时已用尽', hint: '≤ 0.5h，先谈续费', color: RED },
  { key: 'low', label: '不足 8h', hint: '两三节课就断', color: AMBER },
  { key: 'idle', label: '有课时未排', hint: '排课问题，不是续费问题', color: PURPLE },
  { key: 'unknown', label: '课时未知', hint: '没有在册科次记录', color: GRAY },
];

function StatCard({
  label, value, hint, accent, onClick, excelNote,
}: {
  label: string;
  value: string;
  hint?: string;
  accent?: string;
  onClick?: () => void;
  excelNote?: string;
}) {
  const body = (
    <>
      <div className="flex items-center gap-1.5">
        {accent && <span className="h-2 w-2 rounded-full" style={{ backgroundColor: accent }} aria-hidden />}
        <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
      </div>
      <p className="mt-1.5 text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">{value}</p>
      {hint && <p className="mt-0.5 text-[11px] leading-4 text-slate-400 dark:text-slate-500">{hint}</p>}
      {excelNote && <p className="mt-0.5 text-[11px] leading-4 text-slate-400 dark:text-slate-500">{excelNote}</p>}
    </>
  );
  if (!onClick) {
    return <div className="rounded-xl border border-slate-200/80 bg-white px-4 py-3 dark:border-slate-700/60 dark:bg-slate-900/60">{body}</div>;
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-xl border border-slate-200/80 bg-white px-4 py-3 text-left transition-colors hover:border-brand-300 hover:bg-brand-50/40 dark:border-slate-700/60 dark:bg-slate-900/60 dark:hover:border-brand-700 dark:hover:bg-brand-900/10"
    >
      {body}
      <span className="mt-1 inline-block text-[11px] font-medium text-brand-600 dark:text-brand-400">看明细 →</span>
    </button>
  );
}

const PRODUCT_COLOR: Record<OpsProductKey, string> = { '1v1': SKY, '1vM': PURPLE, other: GRAY };

export default function BusinessView({ reportId }: { reportId: number | null }) {
  const [data, setData] = useState<OpsBusiness | null>(null);
  const [month, setMonth] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drill, setDrill] = useState<Drill | null>(null);
  const [drillLoading, setDrillLoading] = useState(false);
  const [metrics, setMetrics] = useState<MetricBoard | null>(null);
  const [metricNotice, setMetricNotice] = useState<string | null>(null);
  const [metricSyncing, setMetricSyncing] = useState(false);
  const [warnFilter, setWarnFilter] = useState<OpsWarningBucket | 'all'>('all');

  const load = useCallback(async (id: number, targetMonth: string | null) => {
    setLoading(true);
    setError(null);
    try {
      const next = await fetchBusiness(id, targetMonth);
      setData(next);
      setMonth(next.month);
    } catch (err) {
      setError(err instanceof Error ? err.message : '经营总览加载失败');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (reportId !== null) void load(reportId, month);
    // month 变化由下面的 select 直接触发 load，这里只在切换批次时重拉
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportId]);

  // BI 指标跟着经营总览的月份走：同一个月，课时用 BI、指标也用 BI，不给两个月份打架
  const businessMonth = data?.month ?? null;
  useEffect(() => {
    if (!businessMonth) { setMetrics(null); return () => undefined; }
    let alive = true;
    fetchMetricBoard(businessMonth)
      .then(next => { if (alive) setMetrics(next); })
      .catch(() => { if (alive) setMetrics(null); });
    return () => { alive = false; };
  }, [businessMonth]);

  const biReports = (metrics?.groups ?? [])
    .flatMap(group => group.reports)
    .filter(report => report.source === 'bi');

  const openMetric = useCallback(async (report: MetricReport): Promise<Drill | null> => {
    const raw = await fetchMetricRaw(report.code, month);
    const keys: string[] = [];
    for (const row of raw.payload) {
      for (const key of Object.keys(row)) if (!keys.includes(key)) keys.push(key);
    }
    if (keys.length === 0) {
      throw new Error(report.title + ' 这个月还没有原始行：先在右边点一次同步');
    }
    const labels = new Map(report.metrics.map(metric => [metric.key, metric.label]));
    return {
      title: report.title + ' · 原始行',
      note: raw.month + ' · ' + raw.rows + ' 行' +
        (raw.truncated ? '（超过上限，只存了前一部分）' : '') +
        ' · 表头是 BI 的原始字段名，没翻译的一列就是 BI 这边没给中文标签',
      headers: keys.map(key => labels.get(key) ?? key),
      rows: raw.payload.map(row => keys.map(key => cellText(row[key]))),
      filename: 'bi-' + report.code + '-' + raw.month + '.csv',
    };
  }, [month]);

  const syncBiMetrics = useCallback(async () => {
    setMetricSyncing(true);
    setMetricNotice(null);
    try {
      const result = await syncMetrics(6);
      const list = result.results ?? [];
      const ok = list.filter(item => item.status === 'succeeded').length;
      const empty = list.filter(item => item.status === 'empty').length;
      const failed = list.filter(item => item.status === 'failed' || item.status === 'auth_expired').length;
      setMetricNotice(
        '同步完成：' + ok + ' 张拿到数' +
        (empty > 0 ? '，' + empty + ' 张空' : '') +
        (failed > 0 ? '，' + failed + ' 张失败（点卡片看原话）' : ''),
      );
      if (reportId !== null) await load(reportId, month);
      const next = await fetchMetricBoard(month);
      setMetrics(next);
    } catch (err) {
      setMetricNotice(err instanceof Error ? err.message : 'BI 指标同步失败');
    } finally {
      setMetricSyncing(false);
    }
  }, [load, month, reportId]);

  const openLessons = useCallback(async (productKey: OpsProductKey | null, label: string) => {
    if (!reportId || !month) return;
    setDrillLoading(true);
    try {
      const rows = await fetchBusinessLessons(reportId, month, productKey);
      setDrill({
        title: month + ' · ' + label + ' 课次明细',
        note: rows.length >= 3000 ? '接口最多返回 3000 行，请按月导出' : '一行一节课，1对多会在同一课程 ID 下出现多个学生',
        headers: ['上课日期', '学生', '学生ID', '年级', '老师', '学管', '科目', '产品', '排课小时', '实扣小时', '课程状态'],
        rows: rows.map(row => [
          row.date ?? '', row.studentName, row.studentId ?? '', row.grade ?? '',
          row.teacher ?? '', row.manager ?? '', row.subject ?? '', row.productType ?? '',
          row.scheduledHours ?? '', row.actualHours ?? '', row.status ?? '',
        ]),
        filename: '课次明细-' + month + '-' + label,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : '课次明细读取失败');
    } finally {
      setDrillLoading(false);
    }
  }, [reportId, month]);

  if (error) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-4 dark:border-red-900/50 dark:bg-red-900/20" role="alert">
        <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
        {reportId !== null && (
          <button onClick={() => void load(reportId, month)} className="mt-2 text-xs font-medium text-red-700 underline dark:text-red-300">重试</button>
        )}
      </div>
    );
  }
  if (loading && !data) {
    return <div className="py-16 text-center text-sm text-slate-400 dark:text-slate-500">正在汇总课次与业绩…</div>;
  }
  if (!data) {
    return <div className="py-16 text-center text-sm text-slate-400 dark:text-slate-500">还没有可用的经营数据，先到「续费数据接入」导入一次</div>;
  }

  const { lessons, revenue, churn, warning } = data;
  const byProduct = new Map(lessons.byProduct.map(line => [line.key, line]));
  /**
   * 这个月的数出自哪张表，决定卡片怎么写提示语。
   * BI 已辅导没有「排课」这一维（只回已上了多少），所以排课小时和执行率必须留空，
   * 不能写成 0h / —，否则看着像排课数据丢了。
   */
  const basis = lessons.basis;
  const basisLabel = OPS_BASIS_LABEL[basis];
  const isBi = basis === 'bi';
  const snapshot = data.months.find(item => item.month === data.month)?.snapshotAt ?? null;
  const scheduledText = isBi && lessons.scheduledHours === 0 ? '—' : hours(lessons.scheduledHours);
  const visibleWarn = warnFilter === 'all' ? warning.items : warning.items.filter(item => item.bucket === warnFilter);

  const openChurn = (items: OpsChurnItem[], label: string) => {
    setDrill({
      title: churn.month + ' · ' + label,
      note: '结课取「续结比」的新增结课事件；停课取在册科次明细里科目状态=停课、停结课日期落在这个月的科次',
      headers: ['学生', '学生ID', '类型', '科目', '年级', '学管', '老师', '日期', '带走课时'],
      rows: items.map(item => [
        item.studentName, item.studentId ?? '', item.kindLabel, item.subject ?? '', item.grade ?? '',
        item.manager ?? '', item.teacher ?? '', item.date ?? '', item.hours ?? '',
      ]),
      filename: '科次流失-' + churn.month + '-' + label,
    });
  };

  const openRevenue = (label: string) => {
    setDrill({
      title: (revenue.month ?? data.meta.statMonth ?? '') + ' · ' + label,
      note: '业绩快照没有月份维度，这批钱就是这个统计月的；产品归类里「小班/其他」不进个性化现金流',
      headers: ['产品', '新签金额', '续费金额', '退费', '合计'],
      rows: revenue.byProduct.map(line => [line.label, line.newAmount, line.renewAmount, line.refundAmount, line.totalAmount]),
      filename: '营收明细-' + (revenue.month ?? ''),
    });
  };

  const openWarning = () => {
    setDrill({
      title: '排课断档名单 ' + warning.thisWeek.start + ' ~ ' + warning.thisWeek.end,
      note: warning.note,
      headers: ['学生', '学生ID', '年级', '学管', '剩余课时', '上周课时', '最后上课日', '判断'],
      rows: (warnFilter === 'all' ? warning.items : visibleWarn).map(item => [
        item.studentName, item.studentId ?? '', item.grade ?? '', item.manager ?? '',
        item.remainingHours ?? '', item.lastWeekHours, item.lastLessonDate ?? '',
        BUCKETS.find(bucket => bucket.key === item.bucket)?.label ?? '',
      ]),
      filename: '排课断档-' + warning.thisWeek.start,
    });
  };

  const exportProducts = () => {
    downloadCsv<Array<string | number>>('经营总览-' + data.month, [
      { label: '产品', value: row => row[0] },
      { label: '科次', value: row => row[1] },
      { label: '学生', value: row => row[2] },
      { label: '排课小时', value: row => row[3] },
      { label: '已结算小时', value: row => row[4] },
      { label: '新签金额', value: row => row[5] },
      { label: '续费金额', value: row => row[6] },
    ], lessons.byProduct.map(line => [
      line.label, line.sessions, line.students, line.scheduledHours, line.actualHours, line.newAmount, line.renewAmount,
    ]));
  };

  const sumRow = (label: string) => [
    label, lessons.sessions, lessons.students, lessons.scheduledHours, lessons.actualHours,
    revenue.newAmount, revenue.renewAmount,
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        {/* 月份不再让人在这里选：这份批次的统计月就是它自己的月，选批次即选月份。
            以前这里挂的是 Excel 课次流水里的月份（9/10/11 月都有），
            于是「右上选了 12 月批次、页面却显示 11 月」，看着像数据错。 */}
        <span className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 dark:border-slate-700/60 dark:bg-slate-900 dark:text-slate-200">
          <span className="text-slate-500 dark:text-slate-400">统计月</span>
          <strong className="font-semibold tabular-nums">{data.month}</strong>
          <span className="text-[11px] text-slate-400 dark:text-slate-500">{basisLabel}</span>
        </span>
        {data.meta.statMonth && data.meta.statMonth !== data.month && (
          <span className="text-[11px] text-slate-400 dark:text-slate-500">该批次统计月是 {data.meta.statMonth}</span>
        )}
        <span className="text-[11px] text-slate-400 dark:text-slate-500">
          {drillLoading ? '明细加载中…' : '点任意卡片或表格行看明细，明细窗口里可导出 CSV'}
        </span>
      </div>

      <CaliberStrip
        note={warning.note}
        items={[
          {
            label: '课次月份',
            value: data.month + '（' + basisLabel + '）',
            note: isBi
              ? 'BI 已辅导按上课时间归月，快照 ' + (snapshot ?? data.dataThrough ?? '未知')
              : '按扣费时间归月；业绩金额另按快照统计月 ' + (revenue.month ?? '未知'),
          },
          {
            label: '数据截至',
            value: data.dataThrough ?? '—',
            note: isBi ? 'BI 这张快照的同步日期' : '预排课程导出的最后一节课',
          },
          { label: '本月科次', value: lessons.sessions + ' 节 / ' + lessons.students + ' 人', note: '课程 ID 去重，1对多不重复计' },
          { label: '营收来源', value: revenue.source === 'live' ? 'Boss 实时快照' : '个人业绩统计表', note: revenue.syncedAt ? '同步于 ' + revenue.syncedAt : '批次导入时的业绩值' },
        ]}
      />

      {/* 一屏七块、要滚三轮：给一串跳转锚点，先选看哪一块，不用一路滚到底 */}
      <nav aria-label="页面内跳转" className="flex flex-wrap items-center gap-2 text-[11px]">
        {[
          { id: 'biz-kpi', label: '总览' },
          { id: 'biz-product', label: '按产品' },
          { id: 'biz-metrics', label: 'BI 指标' },
          { id: 'biz-plan', label: '排课' },
          { id: 'biz-churn', label: '流失' },
          { id: 'biz-gap', label: '断档' },
          { id: 'biz-sources', label: '来源' },
        ].map(item => (
          <a key={item.id} href={'#' + item.id}
            className="rounded-full border border-slate-200 px-2.5 py-1 text-slate-600 transition-colors hover:border-brand-300 hover:text-brand-600 dark:border-slate-700 dark:text-slate-300 dark:hover:text-brand-300">
            {item.label}
          </a>
        ))}
      </nav>

      <div id="biz-kpi" className="grid scroll-mt-4 gap-3 sm:grid-cols-2 xl:grid-cols-6">
        <StatCard
          label="合计课时"
          value={hours(lessons.actualHours)}
          hint={isBi
            ? basisLabel + ' · 快照 ' + (snapshot ?? data.dataThrough ?? '—')
            : '排课 ' + scheduledText + ' · 执行率 ' + (lessons.execution === null ? '—' : lessons.execution.toFixed(1) + '%')}
          onClick={() => void openLessons(null, '全部产品')}
        />
        <StatCard label="1对1 课时" value={hours(byProduct.get('1v1')?.actualHours)} hint={(byProduct.get('1v1')?.sessions ?? 0) + ' 科次 · ' + (byProduct.get('1v1')?.students ?? 0) + ' 人'} accent={PRODUCT_COLOR['1v1']} onClick={() => void openLessons('1v1', '1对1')} />
        <StatCard label="1对多 课时" value={hours(byProduct.get('1vM')?.actualHours)} hint={(byProduct.get('1vM')?.sessions ?? 0) + ' 科次 · ' + (byProduct.get('1vM')?.students ?? 0) + ' 人'} accent={PRODUCT_COLOR['1vM']} onClick={() => void openLessons('1vM', '1对多')} />
        <StatCard label="本月辅导科次" value={lessons.sessions + ' 节'} hint={'覆盖 ' + lessons.students + ' 名学生'} onClick={() => void openLessons(null, '全部产品')} />
        <StatCard
          label="科次流失"
          value={churn.total + ' 科次'}
          hint={churn.total > 0
            ? '结课 ' + churn.finish + ' · 停课 ' + churn.stop + '（带走 ' + hours(churn.stopHours) + '）'
            : churn.latestMonth
              ? '这个月还没有结课/停课事件（结课表通常会滞后），最近有数据的是 ' + churn.latestMonth
              : '这个月还没有结课/停课事件'}
          excelNote={'统计月 ' + churn.month}
          accent={AMBER}
          onClick={() => openChurn(churn.items, '科次流失明细')}
        />
        <StatCard
          label="新签个性化现金流"
          value={wan(revenue.newPersonal)}
          hint={'1对1 ' + wan(byProduct.get('1v1')?.newAmount ?? 0) + ' · 1对多 ' + wan(byProduct.get('1vM')?.newAmount ?? 0)}
          accent={GREEN}
          excelNote={'业绩月 ' + (revenue.month ?? '未知')}
          onClick={() => openRevenue('新签个性化现金流')}
        />
      </div>

      <Card>
        <CardBody className="p-0">
          <div className="flex flex-wrap items-start justify-between gap-3 px-6 pb-2 pt-5">
            <div>
              <h3 id="biz-product" className="scroll-mt-4 text-sm font-semibold text-slate-800 dark:text-slate-100">按产品拆课时与营收</h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                课时与科次看 {data.month}（{basisLabel}）；金额是 {revenue.month ?? '未知'} 的业绩快照，两个口径不同月，不要相加比较
              </p>
            </div>
            <button
              type="button"
              onClick={exportProducts}
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              导出本表
            </button>
          </div>
          <div className="overflow-x-auto px-6 pb-5 pt-2">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead className="text-[11px] text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-2 font-medium">产品</th>
                  <th className="py-2 text-right font-medium">科次</th>
                  <th className="py-2 text-right font-medium">学生</th>
                  <th className="py-2 text-right font-medium">排课小时</th>
                  <th className="py-2 text-right font-medium">已结算小时</th>
                  <th className="py-2 text-right font-medium">新签金额</th>
                  <th className="py-2 text-right font-medium">续费金额</th>
                </tr>
              </thead>
              <tbody>
                {lessons.byProduct.map(line => (
                  <tr
                    key={line.key}
                    onClick={() => void openLessons(line.key, line.label)}
                    className="cursor-pointer border-t border-slate-100 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/60"
                  >
                    <td className="py-2 text-slate-700 dark:text-slate-200">
                      <span className="mr-1.5 inline-block h-2 w-2 rounded-full align-middle" style={{ backgroundColor: PRODUCT_COLOR[line.key] }} aria-hidden />
                      {line.label}
                    </td>
                    <td className="py-2 text-right tabular-nums">{line.sessions}</td>
                    <td className="py-2 text-right tabular-nums">{line.students}</td>
                    <td className="py-2 text-right tabular-nums">{isBi && line.scheduledHours === 0 ? '—' : hours(line.scheduledHours)}</td>
                    <td className="py-2 text-right tabular-nums">{hours(line.actualHours)}</td>
                    <td className="py-2 text-right tabular-nums">{money(line.newAmount)}</td>
                    <td className="py-2 text-right tabular-nums">{money(line.renewAmount)}</td>
                  </tr>
                ))}
                <tr
                  className="cursor-pointer border-t-2 border-slate-200 font-medium text-slate-800 dark:border-slate-700 dark:text-slate-100"
                  onClick={() => void openLessons(null, '全部产品')}
                >
                  {sumRow('合计').map((cell, index) => (
                    <td key={index} className={cn('py-2 tabular-nums', index === 0 ? 'text-left' : 'text-right')}>
                      {index === 0
                        ? '合计'
                        : index === 5 || index === 6
                          ? money(Number(cell))
                          : index === 3
                            ? scheduledText
                            : index === 4
                              ? hours(Number(cell))
                              : cell}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
            <p className="mt-2 text-[11px] text-slate-400 dark:text-slate-500">
              点产品行看这个月的逐节课次；点合计看全部。1对多的「科次」按课程 ID 计，学生数会大于科次。
              {isBi ? ' 这个月的数来自 BI 已辅导，只有「上了多少」，没有排课计划和执行率。' : ''}
            </p>
          </div>
        </CardBody>
      </Card>

      <div id="biz-metrics" className="scroll-mt-4">
        <MetricTiles
          title={'BI 月度指标 · ' + data.month}
          hint="营收、现金流、返学率、续结比、激停比、饱和度与周平均都按 BI 月报聚合；点「看明细」看 BI 的原始行，不用再登 BI"
          reports={biReports}
          onDrill={openMetric}
          columnClass="xl:grid-cols-4"
          footer={(
            <div className="flex flex-wrap items-center justify-end gap-2">
              {metricNotice && (
                <span className="text-[11px] text-slate-500 dark:text-slate-400">{metricNotice}</span>
              )}
              <button
                type="button"
                onClick={() => void syncBiMetrics()}
                disabled={metricSyncing}
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {metricSyncing ? '同步中…' : '同步最近 6 个月'}
              </button>
            </div>
          )}
        />
      </div>

      <div id="biz-plan" className="scroll-mt-4">
        <PlanPanel reportId={reportId} />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardBody className="p-0">
            <div className="flex flex-wrap items-start justify-between gap-3 px-6 pb-2 pt-5">
              <div>
                <h3 id="biz-churn" className="scroll-mt-4 text-sm font-semibold text-slate-800 dark:text-slate-100">科次流失（{churn.month}）</h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">结课 = 续结比的新增结课；停课 = 在册科次里本月被冻结的科次</p>
              </div>
              <button
                type="button"
                onClick={() => openChurn(churn.items, '科次流失明细')}
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                明细与导出
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 px-6 pb-3 sm:grid-cols-4">
              {[
                { label: '结课', value: churn.finish, note: churn.finishStudents + ' 名学生' },
                { label: '停课', value: churn.stop, note: churn.stopStudents + ' 名学生' },
                { label: '流失合计', value: churn.total, note: '结课 + 停课' },
                { label: '停课带走课时', value: hours(churn.stopHours), note: '还剩多少没上' },
              ].map(item => (
                <div key={item.label} className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">{item.label}</p>
                  <p className="text-sm font-semibold tabular-nums text-slate-800 dark:text-slate-100">{item.value}</p>
                  <p className="text-[10px] text-slate-400 dark:text-slate-500">{item.note}</p>
                </div>
              ))}
            </div>
            <div className="max-h-64 overflow-auto px-6 pb-5">
              <table className="w-full text-left text-xs">
                <thead className="text-[11px] text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-1.5 font-medium">学生</th>
                    <th className="py-1.5 font-medium">类型</th>
                    <th className="py-1.5 font-medium">科目</th>
                    <th className="py-1.5 text-right font-medium">带走课时</th>
                    <th className="py-1.5 text-right font-medium">日期</th>
                  <th className="py-1.5 pl-6 font-medium">学管</th>
                  </tr>
                </thead>
                <tbody>
                  {churn.items.slice(0, 40).map((item, index) => (
                    <tr key={index} className="border-t border-slate-100 dark:border-slate-800">
                      <td className="py-1.5 text-slate-700 dark:text-slate-200">{item.studentName}</td>
                      <td className="py-1.5">
                        <span className={cn('rounded px-1.5 py-0.5 text-[10px]', item.kind === 'stop' ? 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>
                          {item.kindLabel}
                        </span>
                      </td>
                      <td className="py-1.5 text-slate-600 dark:text-slate-300">{item.subject ?? '—'}</td>
                      <td className="py-1.5 text-right tabular-nums text-slate-600 dark:text-slate-300">{item.hours === null ? '—' : hours(item.hours)}</td>
                      <td className="py-1.5 text-right text-slate-500 dark:text-slate-400">{item.date ? item.date.slice(5) : '—'}</td>
                      <td className="whitespace-nowrap py-1.5 pl-6 text-slate-500 dark:text-slate-400">{item.manager ?? '—'}</td>
                    </tr>
                  ))}
                  {churn.items.length === 0 && (
                    <tr><td colSpan={6} className="py-6 text-center text-slate-400">这个月没有结课或停课</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardBody className="p-0">
            <div className="flex flex-wrap items-start justify-between gap-3 px-6 pb-2 pt-5">
              <div>
                <h3 id="biz-gap" className="scroll-mt-4 text-sm font-semibold text-slate-800 dark:text-slate-100">排课断档（按已结课次）</h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {warning.lastWeek.start.slice(5)}~{warning.lastWeek.end.slice(5)} 有课、{warning.thisWeek.start.slice(5)}~{warning.thisWeek.end.slice(5)} 一节课都没排
                </p>
                <p className="mt-0.5 text-[11px] leading-4 text-slate-400 dark:text-slate-500">
                  只认 Excel 已结算课次，最新到 {warning.dataThrough ? warning.dataThrough.slice(5) : '未知'}；今天这一周的缺口看上面「本周排课」。
                </p>
              </div>
              <button
                type="button"
                onClick={openWarning}
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                导出名单
              </button>
            </div>
            <div className="flex flex-wrap gap-2 px-6 pb-3">
              <button
                type="button"
                onClick={() => setWarnFilter('all')}
                className={cn('rounded-full border px-2.5 py-1 text-[11px] font-medium', warnFilter === 'all' ? 'border-slate-300 bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900' : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300')}
              >
                全部 {warning.counts.total}
              </button>
              {BUCKETS.map(bucket => (
                <button
                  key={bucket.key}
                  type="button"
                  onClick={() => setWarnFilter(bucket.key)}
                  title={bucket.hint}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-[11px] font-medium',
                    warnFilter === bucket.key
                      ? 'border-transparent text-white'
                      : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300',
                  )}
                  style={warnFilter === bucket.key ? { backgroundColor: bucket.color } : undefined}
                >
                  {bucket.label} {warning.counts[bucket.key]}
                </button>
              ))}
            </div>
            <div className="max-h-64 overflow-auto px-6 pb-5">
              <table className="w-full text-left text-xs">
                <thead className="text-[11px] text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-1.5 font-medium">学生</th>
                    <th className="py-1.5 text-right font-medium">剩余课时</th>
                    <th className="py-1.5 pr-2 text-right font-medium">上周课时</th>
                    <th className="py-1.5 pl-2 font-medium">判断</th>
                    <th className="py-1.5 pl-6 font-medium">学管</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleWarn.slice(0, 60).map((item: OpsLessonWarningItem, index: number) => {
                    const meta = BUCKETS.find(bucket => bucket.key === item.bucket)!;
                    return (
                      <tr key={index} className="border-t border-slate-100 dark:border-slate-800">
                        <td className="py-1.5 text-slate-700 dark:text-slate-200">
                          {item.studentName}
                          <span className="ml-1 text-[10px] text-slate-400">{item.grade ?? ''}</span>
                        </td>
                        <td className="py-1.5 text-right tabular-nums text-slate-600 dark:text-slate-300">{item.remainingHours === null ? '未知' : hours(item.remainingHours)}</td>
                        <td className="py-1.5 pr-2 text-right tabular-nums text-slate-600 dark:text-slate-300">{hours(item.lastWeekHours)}</td>
                        <td className="whitespace-nowrap py-1.5 pl-2">
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: meta.color }} aria-hidden />
                            {meta.label}
                          </span>
                        </td>
                        <td className="whitespace-nowrap py-1.5 pl-6 text-slate-500 dark:text-slate-400">{item.manager ?? '—'}</td>
                      </tr>
                    );
                  })}
                  {visibleWarn.length === 0 && (
                    <tr><td colSpan={5} className="py-6 text-center text-slate-400">这一类没有学生</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </CardBody>
        </Card>
      </div>

      <SourcesPanel reportId={reportId} />

      <BoardFoot>
        口径：课时与科次按月份来源走 —— 这个月有 BI 已辅导就用 BI（只有上了多少，没有排课与执行率），
        否则用 Excel 已结算课次（1对多按课程 ID 去重）；金额取业绩快照的统计月，和课次月份可能不同月。
        剩余课时两处都优先取 BI 本月的实时余额（月初结转，在读，不含停课/结课），BI 取不到才退回 Excel
        导出那版 —— 那时数字停在导出日，本周上掉的课还没扣，角标与说明会写清这次用的是哪一份。
        断档名单按 Excel 里最后两个完整自然周算「谁断了」（末尾不是周日时自动回退一周，当前数据截至
        {' '}{warning.dataThrough ?? '未知'}），余额是现在的数，两者时点不同属正常；
        今天这一周的缺口看上面「本周排课」。
      </BoardFoot>

      {drill && <DrillModal drill={drill} onClose={() => setDrill(null)} />}
    </div>
  );
}