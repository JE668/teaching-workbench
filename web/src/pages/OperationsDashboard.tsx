import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { cn } from '../lib/utils';
import type { ReportSummary } from '../lib/renewal';
import { fetchOperationsOverview, fetchOperationsTrend, type OperationsOverview, type OperationsTrend } from '../lib/operations';
import BiSyncButton from '../components/renewal/BiSyncButton';
import BusinessView from '../components/operations/BusinessView';
import ConsumptionView from '../components/operations/ConsumptionView';
import RevenueView from '../components/operations/RevenueView';

/**
 * 经营看板：经营总览 + 课时消耗 + 营业收入。
 *
 * 与续费看板共用同一份批次（reportId），因为课时消耗与业绩都是按学习中心、按月导出的；
 * 但三块指标回答的是不同问题，所以单独一页、不放进取续费的 tab 里。
 *
 * 经营总览自己按课次月份取数（课次月份与业绩统计月常常不同月），所以它不依赖上面的 overview 预取。
 */

type OpsView = 'business' | 'consumption' | 'revenue';

/**
 * 当前自然月，格式与批次的 statMonth 一致（YYYY-MM）。
 * 用本地时区：服务端把月份也按 +08:00 算，两边同一天不会跨月。
 */
function currentStatMonth(now = new Date()): string {
  return now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
}

/**
 * 默认选哪个批次：当月优先，其次保住用户手选的那个，最后才退回最新上传。
 * 不按列表第一个取——列表按上传时间倒序，上个月补传一次 Excel 就会把看板悄悄拽回上个月。
 */
function pickReportId(list: ReportSummary[], prefer: number | null): number | null {
  if (list.length === 0) return null;
  if (prefer !== null && list.some(report => report.reportId === prefer)) return prefer;
  const month = currentStatMonth();
  const hit = list.find(report => report.statMonth === month);
  if (hit) return hit.reportId;
  return list[0].reportId;
}

const VIEWS: { key: OpsView; label: string; hint: string }[] = [
  { key: 'business', label: '经营总览', hint: '1对1/1对多课时与营收、科次流失、排课断档预警' },
  { key: 'consumption', label: '课时消耗', hint: '用了多少课时、老师怎么分、库存还能撑几个月' },
  { key: 'revenue', label: '营业收入', hint: '合同确认金额、产品与年级结构、学管贡献' },
];

export default function OperationsDashboard() {
  const [reports, setReports] = useState<ReportSummary[]>([]);
  const [reportId, setReportId] = useState<number | null>(null);
  const [view, setView] = useState<OpsView>('business');
  const [data, setData] = useState<OperationsOverview | null>(null);
  const [trend, setTrend] = useState<OperationsTrend | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** prefer：同步回来的批次 ID；不带就按「当月 → 手选 → 最新」挑 */
  const loadReports = useCallback(async (prefer: number | null = null) => {
    try {
      const res = await api.get('/renewal/reports') as { reports?: ReportSummary[] };
      const list = Array.isArray(res.reports) ? res.reports : [];
      setReports(list);
      setReportId(prev => pickReportId(list, prefer ?? prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : '报表列表加载失败');
    }
  }, []);

  useEffect(() => { void loadReports(); }, [loadReports]);

  const load = useCallback(async (id: number) => {
    setLoading(true);
    setError(null);
    try {
      setData(await fetchOperationsOverview(id));
    } catch (err) {
      setError(err instanceof Error ? err.message : '经营数据加载失败');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // 经营总览走 /operations/business 自己的接口，不必为它预取 overview
    if (reportId !== null && view !== 'business') void load(reportId);
  }, [reportId, view, load]);

  /** 跨批次趋势与批次无关（取账号下所有已提交批次），所以只拉一次；失败不影响主视图 */
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const next = await fetchOperationsTrend();
        if (alive) setTrend(next);
      } catch {
        if (alive) setTrend(null);
      }
    })();
    return () => { alive = false; };
  }, []);

  const thisMonth = currentStatMonth();
  const currentReport = reports.find(report => report.reportId === reportId) ?? null;
  const monthReport = reports.find(report => report.statMonth === thisMonth) ?? null;
  const current = VIEWS.find(item => item.key === view)!;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">经营看板</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            课时消耗与营业收入 · {current.hint}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={reportId ?? ''}
            onChange={event => setReportId(Number(event.target.value))}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm focus:border-brand-400 focus:outline-none dark:border-slate-700/60 dark:bg-slate-900 dark:text-slate-200"
            aria-label="选择报表批次"
          >
            {reports.length === 0 && <option value="">暂无批次</option>}
            {reports.map(report => (
              <option key={report.reportId} value={report.reportId}>
                {(report.centerName || report.fileName) + ' · ' + (report.statMonth || '未识别月份')}
                {report.statMonth === thisMonth ? ' · 当月' : ''}
              </option>
            ))}
          </select>
          <BiSyncButton onSynced={id => void loadReports(id)} />
        </div>
      </div>

      {reports.length > 0 && !monthReport && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs leading-5 text-amber-800 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-200">
          <span className="font-medium">{thisMonth} 还没有批次。</span>
          <span>
            现在看的是 {currentReport?.statMonth || '上一次批次'}
            {currentReport?.uploadedAt ? '（' + currentReport.uploadedAt.slice(5, 10) + ' 上传）' : ''}。
            点右上「同步数据」把 {thisMonth} 从 BI 拉进来，或到「续费上传」导入当月 Excel。
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 dark:border-slate-800" role="tablist">
        {VIEWS.map(item => (
          <button
            key={item.key}
            role="tab"
            aria-selected={view === item.key}
            onClick={() => setView(item.key)}
            className={cn(
              '-mb-px border-b-2 px-4 py-2.5 text-sm font-medium transition-colors',
              view === item.key
                ? 'border-brand-500 text-brand-600 dark:text-brand-400'
                : 'border-transparent text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200',
            )}
          >
            {item.label}
          </button>
        ))}
        {currentReport && (
          <span className="ml-auto pb-2 text-xs text-slate-400 dark:text-slate-500">
            数据批次：{currentReport.centerName || currentReport.fileName} · {currentReport.statMonth || '未识别月份'}
          </span>
        )}
      </div>

      {view === 'business' && reportId !== null && <BusinessView reportId={reportId} />}

      {view === 'business' && reports.length === 0 && (
        <div className="py-16 text-center text-sm text-slate-400 dark:text-slate-500">
          还没有可用的批次：点右上「同步数据」从 BI 拉一次，或到「续费上传」导入 Excel
        </div>
      )}

      {view !== 'business' && error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 dark:border-red-900/50 dark:bg-red-900/20" role="alert">
          <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
          {reportId !== null && (
            <button onClick={() => void load(reportId)} className="mt-2 text-xs font-medium text-red-700 underline dark:text-red-300">重试</button>
          )}
        </div>
      )}

      {view !== 'business' && !error && loading && !data && (
        <div className="py-16 text-center text-sm text-slate-400 dark:text-slate-500">正在读取课时与业绩数据…</div>
      )}

      {view !== 'business' && !error && !loading && reports.length === 0 && (
        <div className="py-16 text-center text-sm text-slate-400 dark:text-slate-500">
          还没有可用的批次：点右上「同步数据」从 BI 拉一次，或到「续费上传」导入 Excel
        </div>
      )}

      {view !== 'business' && data && view === 'consumption' && (
        <ConsumptionView data={data.consumption} trend={trend} meta={data.meta} />
      )}
      {view !== 'business' && data && view === 'revenue' && (
        <RevenueView data={data.revenue} trend={trend} reportId={reportId} />
      )}
    </div>
  );
}