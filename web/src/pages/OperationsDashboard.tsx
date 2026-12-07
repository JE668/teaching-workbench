import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { cn } from '../lib/utils';
import type { ReportSummary } from '../lib/renewal';
import { fetchOperationsOverview, fetchOperationsTrend, type OperationsOverview, type OperationsTrend } from '../lib/operations';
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

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await api.get('/renewal/reports') as { reports?: ReportSummary[] };
        if (!alive) return;
        const list = Array.isArray(res.reports) ? res.reports : [];
        setReports(list);
        if (list.length > 0) setReportId(list[0].reportId);
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : '报表列表加载失败');
      }
    })();
    return () => { alive = false; };
  }, []);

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

  const currentReport = reports.find(report => report.reportId === reportId) ?? null;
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
              </option>
            ))}
          </select>
        </div>
      </div>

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
        <div className="py-16 text-center text-sm text-slate-400 dark:text-slate-500">还没有可用的续费统计批次，先到「续费上传」导入一次</div>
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
        <div className="py-16 text-center text-sm text-slate-400 dark:text-slate-500">还没有可用的续费统计批次，先到「续费上传」导入一次</div>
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