import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileUp, Trash2, TrendingUp, AlertTriangle, Loader2, CheckCircle2 } from 'lucide-react';
import { api } from '../api/client';
import { useToast } from '../components/ui/Toast';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { cn, relativeTime } from '../lib/utils';
import { fileSize, type ManagerPerfRow, type ReportSummary, type TeacherStatRow } from '../lib/renewal';
import ImportIssueCenter, { type ImportErrorRow, type ImportIssueDetails } from '../components/renewal/ImportIssueCenter';
import ActualPerfPaste from '../components/renewal/ActualPerfPaste';
import HistorySyncCard from '../components/renewal/HistorySyncCard';
import DataHubPanel from '../components/renewal/DataHubPanel';

type ImportErrorDetails = {
  reportId: number | null;
  loading: boolean;
  rows: ImportErrorRow[];
  error: string;
};

type Reconciliation = {
  baseCount: number | null;
  prepaidCount: number | null;
  nongradPrepaid: number | null;
  managerCount: number;
};

function parseIssueDetails(value: unknown): ImportIssueDetails {
  let parsed = value;
  if (typeof value === 'string' && value.trim()) {
    try { parsed = JSON.parse(value); } catch { return {}; }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  return Object.fromEntries(
    Object.entries(parsed).filter(([, item]) => (
      item === null || ['string', 'number', 'boolean'].includes(typeof item)
    )),
  ) as ImportIssueDetails;
}

/**
 * 数据接入页：一处登录 BI / BOSS / 教学平台，一处看本地库现状。
 *
 * Excel 上传只作补充：补 BI 不出的已结课次与历史预排课。
 * 上传后后端解析入库，看板页即可出图。新上传的批次会覆盖上一批（看板只留最新一份）。
 * 公式缓存缺失（Excel 保存时没写公式结果）是导出文件的常态，不属于需要用户处理的问题，
 * 上传后的「待核对」只统计其余警告。
 */
export default function RenewalUpload() {
  const toast = useToast();
  const [reports, setReports] = useState<ReportSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [picked, setPicked] = useState<File | null>(null);
  const [doneReport, setDoneReport] = useState<ReportSummary | null>(null);
  const [deduplicated, setDeduplicated] = useState(false);
  const [reconciliation, setReconciliation] = useState<Reconciliation | null>(null);
  const [reconciliationError, setReconciliationError] = useState(false);
  // 需要用户核对的条数（已排除公式缓存缺失）；null 表示还没数出来，回落到批次总数
  const [reviewCount, setReviewCount] = useState<number | null>(null);
  const [ignoredFormulaCount, setIgnoredFormulaCount] = useState(0);
  const [importErrors, setImportErrors] = useState<ImportErrorDetails>({
    reportId: null,
    loading: false,
    rows: [],
    error: '',
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const importErrorRequestRef = useRef(0);
  const currentErrorReportIdRef = useRef<number | null>(null);

  const clearImportErrors = useCallback(() => {
    importErrorRequestRef.current += 1;
    currentErrorReportIdRef.current = null;
    setImportErrors({ reportId: null, loading: false, rows: [], error: '' });
  }, []);

  useEffect(() => {
    loadReports();
  }, []);

  async function loadReports() {
    setLoading(true);
    try {
      const res = await api.get('/renewal/reports') as { reports: ReportSummary[] };
      setReports(res.reports || []);
    } catch {
      toast.error('加载批次列表失败');
    } finally {
      setLoading(false);
    }
  }

  /** 拖拽时必须在事件内同步读 files：事件结束后 dataTransfer 会被浏览器清空 */
  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const files = e.dataTransfer?.files;
    const first = files && files[0];
    if (!first) return;
    if (!/\.(xlsx|xls)$/i.test(first.name)) {
      toast.error('请上传 xlsx / xls 文件');
      return;
    }
    setPicked(first);
    setDoneReport(null);
    setReconciliation(null);
    setReconciliationError(false);
    setReviewCount(null);
    setIgnoredFormulaCount(0);
    clearImportErrors();
  }, [toast, clearImportErrors]);

  const pick = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    setPicked(file);
    if (file) {
      setDoneReport(null);
      setReconciliation(null);
      setReconciliationError(false);
      setReviewCount(null);
      setIgnoredFormulaCount(0);
      clearImportErrors();
    }
  }, [clearImportErrors]);

  async function doUpload() {
    if (!picked) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', picked);
      const res = await api.upload<{ report: ReportSummary; deduplicated?: boolean }>('/renewal/upload', form);
      const report = res.report;
      setDoneReport(report);
      setDeduplicated(res.deduplicated === true);
      setReconciliation(null);
      setReconciliationError(false);
      clearImportErrors();
      setPicked(null);
      // 公式缓存缺失是导出常态，不进「待核对」：先拉一次明细，只数其余警告
      let issues: ImportErrorRow[] = [];
      if (report.errorCount > 0) {
        issues = await fetchImportIssues(report.reportId).catch(() => []);
      }
      const ignored = issues.filter(row => row.errorType === 'formula_cache_missing').length;
      const meaningful = report.errorCount > 0 && issues.length > 0
        ? issues.filter(row => row.errorType !== 'formula_cache_missing').length
        : report.errorCount;
      setIgnoredFormulaCount(ignored);
      setReviewCount(meaningful);
      if (res.deduplicated) toast.info('这份文件已上传过，已定位到原批次');
      else if (meaningful > 0) toast.info('批次已保存，另有 ' + meaningful + ' 条非公式警告待核对');
      else toast.success(ignored > 0 ? '上传完成（公式缓存缺失已忽略）' : '上传并解析完成');
      await Promise.all([loadReports(), loadReconciliation(report)]);
      if (report.errorCount > 0) await showErrors(report);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '上传失败');
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  async function removeReport(id: number) {
    if (!window.confirm('删除该批次后，对应看板和明细会一起清空。确定删除吗？')) return;
    try {
      await api.delete('/renewal/reports/' + id);
      if (currentErrorReportIdRef.current === id || doneReport?.reportId === id) {
        clearImportErrors();
        setDoneReport(null);
        setReconciliation(null);
        setReconciliationError(false);
        setDeduplicated(false);
      }
      toast.success('已删除');
      await loadReports();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败');
    }
  }

  /** 上传后先对账，再由用户主动进入看板，避免错误批次被当成完整数据。 */
  async function loadReconciliation(report: ReportSummary) {
    try {
      const [stageRes, managerRes] = await Promise.all([
        api.get('/renewal/dashboard/teacher-stats?tab=stage&reportId=' + report.reportId) as Promise<{ rows: TeacherStatRow[] }>,
        api.get('/renewal/analytics/manager-perf?reportId=' + report.reportId) as Promise<{ rows: ManagerPerfRow[] }>,
      ]);
      const sum = (selector: (row: TeacherStatRow) => number | null | undefined) => {
        let available = false;
        const total = (stageRes.rows || []).reduce((acc, row) => {
          const value = selector(row);
          if (typeof value !== 'number' || !Number.isFinite(value)) return acc;
          available = true;
          return acc + value;
        }, 0);
        return available ? total : null;
      };
      setReconciliation({
        baseCount: sum((row) => row.baseCount),
        prepaidCount: sum((row) => row.prepaidCount),
        nongradPrepaid: sum((row) => row.extra?.prepaid_nongrad),
        managerCount: (managerRes.rows || []).length,
      });
    } catch {
      setReconciliationError(true);
    }
  }

  /** 拉解析问题明细（后端 /reports/:id/errors）；上传后的计数与导入问题中心共用 */
  async function fetchImportIssues(reportId: number): Promise<ImportErrorRow[]> {
    const res = await api.get('/renewal/reports/' + reportId + '/errors') as { errors: {
      sheet_name?: string | null; row_number?: number | null; column_number?: number | null;
      error_type?: string | null; severity?: 'error' | 'warning'; error_message: string;
      sheetName?: string | null; rowNumber?: number | null; columnNumber?: number | null;
      errorType?: string | null; errorMessage?: string;
      field_name?: string | null; details_json?: string | null;
      fieldName?: string | null; details?: ImportIssueDetails | string | null;
    }[] };
    return (res.errors || []).map((e) => ({
      sheetName: e.sheetName ?? e.sheet_name ?? null,
      rowNumber: e.rowNumber ?? e.row_number ?? null,
      columnNumber: e.columnNumber ?? e.column_number ?? null,
      errorType: e.errorType ?? e.error_type ?? null,
      severity: e.severity === 'warning' ? 'warning' as const : 'error' as const,
      errorMessage: e.errorMessage ?? e.error_message,
      fieldName: e.fieldName ?? e.field_name ?? null,
      details: parseIssueDetails(e.details ?? e.details_json),
    }));
  }

  /** 点批次行拉取解析错误明细（后端 /reports/:id/errors） */
  async function showErrors(report: ReportSummary | number) {
    const reportId = typeof report === 'number' ? report : report.reportId;
    const requestId = ++importErrorRequestRef.current;
    currentErrorReportIdRef.current = reportId;
    setImportErrors({ reportId, loading: true, rows: [], error: '' });
    try {
      const rows = await fetchImportIssues(reportId);
      if (requestId !== importErrorRequestRef.current || currentErrorReportIdRef.current !== reportId) return;
      setImportErrors({ reportId, loading: false, rows, error: '' });
    } catch (err) {
      if (requestId !== importErrorRequestRef.current || currentErrorReportIdRef.current !== reportId) return;
      setImportErrors({
        reportId,
        loading: false,
        rows: [],
        error: err instanceof Error ? err.message : '加载错误明细失败',
      });
    }
  }

  const latest = reports[0];
  const effectiveReviewCount = reviewCount ?? doneReport?.errorCount ?? 0;
  const doneHasIssues = Boolean(doneReport && (effectiveReviewCount > 0 || doneReport.status === 'committed_with_warnings'));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-800 dark:text-slate-100">数据接入</h1>
        <p className="mt-1 text-sm text-slate-400 dark:text-slate-500">
          续科率、续生率、业绩、排课这些数已经直接从 BI 和 Boss 同步，不用再传 Excel。
          Excel 只在两种情况下还需要：补课次结算（BI 不出已结课次）和补预排课程的历史月份。
        </p>
      </div>

      <DataHubPanel onChanged={() => void loadReports()} />

      <Card>
        <CardBody className="p-5">
          <div
            onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
            onDragLeave={() => setDragActive(false)}
            onDrop={onDrop}
            onClick={() => inputRef.current?.click()}
            role="button"
            tabIndex={0}
            aria-label="选择或拖拽上传续费统计表"
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click(); }}
            className={cn(
              'flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-12 text-center transition-colors',
              dragActive ? 'border-brand-400 bg-brand-50/60 dark:bg-brand-900/30' : 'border-slate-200 dark:border-slate-700/60 bg-slate-50/50 dark:bg-slate-900/40 hover:border-brand-300 hover:bg-brand-50/30',
            )}
          >
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-500 ring-1 ring-brand-100 dark:ring-brand-800/50">
              <FileUp className="h-6 w-6" />
            </div>
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
              {picked ? picked.name : '把续费统计表拖到这里，或点击选择文件'}
            </p>
            <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">
              {picked ? fileSize(picked.size) : '可选：仅支持 xlsx / xls，单文件不超过 60MB'}
            </p>
            <input ref={inputRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={pick} />
          </div>

          <div className="mt-4 flex items-center justify-between gap-3">
            <p className="text-xs text-slate-400 dark:text-slate-500">上传后先展示识别结果与对账警告；相同文件重复上传会定位到原批次，同一个月的 BI / Boss 数据会并进同一条批次。</p>
            <Button onClick={doUpload} loading={uploading} disabled={!picked} icon={<FileUp className="h-4 w-4" />}>
              {uploading ? '解析中…' : '上传并解析'}
            </Button>
          </div>
        </CardBody>
      </Card>

      {doneReport && (
        <Card>
          <CardBody className="p-5">
            <div className="flex items-start gap-3">
              {doneHasIssues
                ? <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
                : <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500" />}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                    {doneHasIssues ? '解析完成，请先核对' : '解析完成'}：{doneReport.fileName}
                  </p>
                  {deduplicated && <Badge tone="info">原批次</Badge>}
                </div>
                <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-500">
                  {doneReport.centerName ? doneReport.centerName + ' · ' : ''}
                  {doneReport.statMonth || '未识别月份'} · 解析行数 {doneReport.rowCount ?? '—'} · 待核对 {effectiveReviewCount} 条
                  {ignoredFormulaCount > 0 && '（已忽略 ' + ignoredFormulaCount + ' 条公式缓存缺失）'}
                </p>
                <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="上传对账摘要">
                  {([
                    ['学段学生基数', reconciliation?.baseCount],
                    ['总预存', reconciliation?.prepaidCount],
                    ['非毕业班预存', reconciliation?.nongradPrepaid],
                    ['学管人数', reconciliation?.managerCount],
                  ] as const).map(([label, value]) => (
                    <div key={label} className="rounded-xl bg-slate-50 dark:bg-slate-900/50 px-3 py-3">
                      <p className="text-xs text-slate-400 dark:text-slate-500">{label}</p>
                      <p className="mt-1 text-lg font-semibold text-slate-700 dark:text-slate-200">{value ?? '—'}</p>
                    </div>
                  ))}
                </div>
                {reconciliationError && <p className="mt-2 text-xs text-amber-600">批次已保存，对账摘要加载失败；请进入看板后重试。</p>}
                <div className="mt-4">
                  <Link to={'/renewal?reportId=' + doneReport.reportId} className="inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:text-brand-700 dark:hover:text-brand-300">
                    <TrendingUp className="h-4 w-4" /> 查看这个批次的看板
                  </Link>
                </div>
              </div>
            </div>
          </CardBody>
        </Card>
      )}

      <ActualPerfPaste reportId={doneReport?.reportId ?? latest?.reportId ?? null} />

      {/* 回填跑完会新增若干月份的报告，这里重新拉一次批次列表，免得侧栏还是旧的那几条 */}
      <HistorySyncCard onDone={() => { void loadReports(); }} />

      {importErrors.reportId !== null && (
        <ImportIssueCenter
          reportId={importErrors.reportId}
          loading={importErrors.loading}
          rows={importErrors.rows}
          error={importErrors.error}
          onRetry={() => {
            if (importErrors.reportId !== null) void showErrors(importErrors.reportId);
          }}
          onClose={clearImportErrors}
        />
      )}

      <Card>
        <CardHeader title="历史批次" description="点击待核对数量查看问题位置；删除为整批回滚" icon={<CheckCircle2 className="h-5 w-5" />} />
        <CardBody className="p-0">
          {loading ? (
            <div className="flex items-center justify-center py-10 text-sm text-slate-400 dark:text-slate-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 加载中…
            </div>
          ) : reports.length === 0 ? (
            <EmptyState
              icon={<FileUp className="h-7 w-7" />}
              title="还没有任何续费统计批次"
              description="上传你做好的汇总表，看板就会自动出图。"
            />
          ) : (
            <div className="overflow-x-auto">
              <table aria-label="历史批次" className="w-full text-left text-sm">
                <thead className="bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3 font-medium">文件</th>
                    <th className="px-5 py-3 font-medium">月份</th>
                    <th className="px-5 py-3 font-medium">解析行数</th>
                    <th className="px-5 py-3 font-medium">状态</th>
                    <th className="px-5 py-3 font-medium">上传时间</th>
                    <th className="px-5 py-3 text-right font-medium">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {reports.map((r) => (
                    <tr key={r.reportId} className={cn('hover:bg-slate-50/60 dark:hover:bg-slate-900/50', latest && r.reportId === latest.reportId && 'bg-brand-50/40')}>
                      <td className="px-5 py-3">
                        <div className="max-w-[320px] truncate font-medium text-slate-700 dark:text-slate-200" title={r.fileName}>{r.fileName}</div>
                        <div className="text-xs text-slate-400 dark:text-slate-500">
                          {r.centerName || '-'} · {fileSize(r.fileSize)}
                        </div>
                      </td>
                      <td className="px-5 py-3 text-slate-600 dark:text-slate-300">{r.statMonth || '-'}</td>
                      <td className="px-5 py-3 text-slate-600 dark:text-slate-300">{r.rowCount ?? '-'}</td>
                      <td className="px-5 py-3">
                        {r.status === 'processing' ? (
                          <Badge tone="info">解析中</Badge>
                        ) : r.status === 'failed' ? (
                          <button onClick={() => showErrors(r)} className="inline-flex" title="查看导入失败原因">
                            <Badge tone="danger">导入失败{r.errorCount > 0 ? ` · ${r.errorCount} 条` : ''}</Badge>
                          </button>
                        ) : r.errorCount > 0 ? (
                          <button onClick={() => showErrors(r)} className="inline-flex" title="查看导入问题与警告">
                            <Badge tone="warning">{r.errorCount} 条{r.status === 'committed_with_warnings' ? '警告' : '错误'}</Badge>
                          </button>
                        ) : (
                          <Badge tone="success">正常</Badge>
                        )}
                      </td>
                      <td className="px-5 py-3 text-slate-600 dark:text-slate-300">{relativeTime(r.uploadedAt)}</td>
                      <td className="px-5 py-3 text-right">
                        <Button variant="ghost" size="sm" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => removeReport(r.reportId)}>
                          删除
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
