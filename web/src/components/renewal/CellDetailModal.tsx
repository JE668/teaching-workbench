import { useEffect, useState, useCallback, useMemo } from 'react';
import {
  ChevronLeft, ChevronRight, ChevronUp, ChevronDown, Search, Download, X, Grid, List, HelpCircle, User, GraduationCap, Briefcase, Calendar
} from 'lucide-react';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { cn } from '../../lib/utils';
import { api } from '../../api/client';
import { GRID_STATUS_META, type GridStatus, type MatrixCellData } from '../../lib/renewal';

export interface CellDetailStudent {
  studentId: string | null;
  studentName: string;
  status: string;
  grade: string | null;
  enrollDays: number | null;
  courseProduct: string | null;
  classLast1: number | null;
  classLast2: number | null;
  coef: number | null;
  type: string | null;
  managerName: string | null;
  subjectGroup: string | null;
}

export interface CellDetailSummary {
  studentCount: number;
  prepaidCount: number;
  renewedCount: number;
  stoppedCount: number;
  closedCount: number;
  grade3Count: number;
  normalCount: number;
  prepaidRate: number | null;
  renewRate: number | null;
}

export interface CellDetailPage {
  rows: CellDetailStudent[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  hasMore: boolean;
  summary: CellDetailSummary;
}

interface CellDetailModalProps {
  /** 当前选中的单元格数据 */
  cell: MatrixCellData | null;
  /** 矩阵类型 */
  type: 'mentor' | 'grade' | 'group';
  /** 关闭回调 */
  onClose: () => void;
  /** 报表 ID */
  reportId: number;
  /** 是否显示 */
  isOpen: boolean;
}

const STATUS_OPTIONS = [
  { value: '', label: '全部状态' },
  { value: 'renewed', label: '已续费' },
  { value: 'prepaid', label: '已预存' },
  { value: 'stopped', label: '停课' },
  { value: 'closed', label: '结课' },
  { value: 'grade3', label: '高三' },
  { value: 'normal', label: '未标记' },
];


export default function CellDetailModal({
  cell,
  type,
  onClose,
  reportId,
  isOpen,
}: CellDetailModalProps) {
  const [data, setData] = useState<CellDetailPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [sortBy, setSortBy] = useState<'name' | 'status' | 'grade' | 'enrollDays' | 'classLast1' | 'classLast2'>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [statusFilter, setStatusFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
  const [selectedStudents, setSelectedStudents] = useState<Set<string>>(new Set());

  const title = useMemo(() => {
    if (!cell) return '单元格详情';
    if (type === 'mentor') return `${cell.rowLabel}（教师） × ${cell.colLabel}（学管）`;
    if (type === 'grade') return `${cell.rowLabel}（教师） × ${cell.colLabel}（年级）`;
    return `${cell.rowLabel}（科组） × ${cell.colLabel}（年级）`;
  }, [cell, type]);

  // Fetch data when cell, page, sort, filter changes
  const fetchData = useCallback(async () => {
    if (!cell || !reportId) return;
    setLoading(true);
    try {
      const params = new URLSearchParams({
        reportId: String(reportId),
        type,
        rowKey: cell.rowKey,
        colKey: cell.colKey,
        page: String(page),
        pageSize: String(pageSize),
        sortBy,
        sortDir,
        ...(statusFilter && { statusFilter }),
      });
      // 走统一 api 客户端：401 会跳登录，错误信息能显示给用户；
      // 之前用裸 fetch，response.ok 为 false 时静默不 setData，弹窗只剩空白。
      const result = await api.get<CellDetailPage>(`/renewal/analytics/cell-detail?${params}`);
      setData(result);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '学生明细加载失败');
    } finally {
      setLoading(false);
    }
  }, [cell, reportId, type, page, pageSize, sortBy, sortDir, statusFilter]);

  useEffect(() => {
    if (isOpen && cell) {
      setPage(1); // Reset to first page when opening
      fetchData();
    }
  }, [isOpen, cell, fetchData]);

  // Handle sort
  const handleSort = (column: typeof sortBy) => {
    if (sortBy === column) {
      setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(column);
      setSortDir('asc');
    }
  };

  // Handle row selection
  const toggleSelect = (studentId: string) => {
    setSelectedStudents(prev => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (!data) return;
    if (selectedStudents.size === data.rows.length) {
      setSelectedStudents(new Set());
    } else {
      setSelectedStudents(new Set(data.rows.map(r => r.studentId || r.studentName)));
    }
  };

  // Export to CSV
  const handleExport = () => {
    if (!data) return;
    const headers = ['学生姓名', '学生编号', '状态', '年级', '在读天数', '产品', '上月课消', '上上月课消', '系数', '类型', '学管', '科组'];
    const rows = data.rows.map(r => [
      r.studentName,
      r.studentId || '—',
      GRID_STATUS_META[r.status as GridStatus]?.label || r.status,
      r.grade || '—',
      r.enrollDays?.toString() || '—',
      r.courseProduct || '—',
      r.classLast1?.toString() || '—',
      r.classLast2?.toString() || '—',
      r.coef?.toString() || '—',
      r.type || '—',
      r.managerName || '—',
      r.subjectGroup || '—',
    ]);
    const csv = [headers, ...rows].map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cell-detail-${cell?.rowKey}-${cell?.colKey}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!isOpen || !cell) return null;

  const totalPages = data?.totalPages ?? 1;
  const filteredRows = data?.rows ?? [];

  // Client-side search filter
  const displayRows = useMemo(() => {
    if (!searchQuery) return filteredRows;
    const q = searchQuery.toLowerCase();
    return filteredRows.filter(r =>
      r.studentName.toLowerCase().includes(q) ||
      r.studentId?.toLowerCase().includes(q) ||
      r.grade?.toLowerCase().includes(q) ||
      r.courseProduct?.toLowerCase().includes(q) ||
      r.managerName?.toLowerCase().includes(q) ||
      r.subjectGroup?.toLowerCase().includes(q)
    );
  }, [filteredRows, searchQuery]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm" onClick={onClose} role="dialog" aria-modal="true" aria-labelledby="cell-detail-title">
      <div className="w-full max-w-6xl max-h-[90vh] bg-white dark:bg-slate-900 rounded-2xl shadow-2xl overflow-hidden flex flex-col" onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="border-b border-slate-200 dark:border-slate-700/60 px-5 py-4 flex flex-wrap items-center justify-between gap-3 bg-slate-50/50 dark:bg-slate-900/40">
          <div className="flex items-center gap-3">
            <h3 id="cell-detail-title" className="text-lg font-semibold text-slate-800 dark:text-slate-100">{title}</h3>
            {/* 这里曾经把模板字符串直接写进 JSX 文本，界面上显示的是字面的 "$..."，人数永远是错的 */}
            <Badge variant="brand" className="text-xs">{data?.total ?? cell.studentCount} 人</Badge>
            {data && (
              <>
                <Badge variant="success" className="text-xs">
                  预存 {data.summary.prepaidCount} ({data.summary.prepaidRate?.toFixed(1) ?? '—'}%)
                </Badge>
                <Badge variant="brand" className="text-xs">
                  续费 {data.summary.renewedCount} ({data.summary.renewRate?.toFixed(1) ?? '—'}%)
                </Badge>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={handleExport} disabled={!data || data.rows.length === 0}>
              <Download className="h-4 w-4 mr-1" />
              导出 CSV
            </Button>
            <button onClick={onClose} className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400" aria-label="关闭">
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Toolbar */}
        <div className="border-b border-slate-200 dark:border-slate-700/60 px-4 py-3 flex flex-wrap items-center gap-3 bg-white dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <label className="text-xs text-slate-500 dark:text-slate-400">状态筛选：</label>
            <select
              value={statusFilter}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => { setStatusFilter(e.target.value); setPage(1); }}
              className="w-36 h-9 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 px-2 py-1.5 text-sm text-slate-700 dark:text-slate-200 focus:border-brand-400"
            >
              {STATUS_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2 ml-auto">
            <label className="text-xs text-slate-500 dark:text-slate-400">每页：</label>
            <select
              value={String(pageSize)}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => { setPageSize(Number(e.target.value)); setPage(1); }}
              className="w-24 h-9 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 px-2 py-1.5 text-sm text-slate-700 dark:text-slate-200 focus:border-brand-400"
            >
              <option value="25">25</option>
              <option value="50">50</option>
              <option value="100">100</option>
            </select>
          </div>
          <div className="relative flex-1 max-w-md ml-auto">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 dark:text-slate-500" />
            <input
              type="search"
              placeholder="搜索姓名、编号、年级、产品…"
              value={searchQuery}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => { setSearchQuery(e.target.value); setPage(1); }}
              className="w-full h-9 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 pl-10 pr-3 text-sm text-slate-700 dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-brand-400"
            />
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setViewMode('table')}
              className={`p-2 rounded ${viewMode === 'table' ? 'bg-brand-50 text-brand-600' : 'text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
              aria-label="表格视图"
            >
              <Grid className="h-4 w-4" />
            </button>
            <button
              onClick={() => setViewMode('cards')}
              className={`p-2 rounded ${viewMode === 'cards' ? 'bg-brand-50 text-brand-600' : 'text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
              aria-label="卡片视图"
            >
              <List className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-auto p-4">
          {loading && (
            <div className="flex items-center justify-center py-16">
              <div className="animate-spin rounded-full h-8 w-8 border-2 border-brand-500 border-t-transparent" />
              <span className="ml-3 text-sm text-slate-500 dark:text-slate-400">加载学生明细中…</span>
            </div>
          )}

          {!loading && error && (
            <div className="text-center py-16">
              <HelpCircle className="w-12 h-12 mx-auto text-amber-400 mb-3" />
              <h4 className="text-lg font-medium text-slate-600 dark:text-slate-300 mb-1">学生明细加载失败</h4>
              <p className="text-sm text-slate-400 dark:text-slate-500">{error}</p>
            </div>
          )}

          {!loading && !error && data && displayRows.length === 0 && (
            <div className="text-center py-16">
              <HelpCircle className="w-12 h-12 mx-auto text-slate-300 dark:text-slate-500 mb-3" />
              <h4 className="text-lg font-medium text-slate-600 dark:text-slate-300 mb-1">无匹配学生</h4>
              <p className="text-sm text-slate-400 dark:text-slate-500">请尝试调整筛选条件或搜索关键词</p>
            </div>
          )}

          {!loading && data && displayRows.length > 0 && (
            <>
              {/* Status Distribution Bar */}
              <div className="mb-4 flex flex-wrap items-center gap-2 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-200">状态分布：</span>
                {[
                  { key: 'renewed', count: data.summary.renewedCount, label: '已续费' },
                  { key: 'prepaid', count: data.summary.prepaidCount, label: '已预存' },
                  { key: 'stopped', count: data.summary.stoppedCount, label: '停课' },
                  { key: 'closed', count: data.summary.closedCount, label: '结课' },
                  { key: 'grade3', count: data.summary.grade3Count, label: '高三' },
                  { key: 'normal', count: data.summary.normalCount, label: '未标记' },
                ].map(item => (
                  item.count > 0 && (
                    <Badge
                      key={item.key}
                      variant={item.key === 'renewed' ? 'success' : item.key === 'prepaid' ? 'brand' : item.key === 'stopped' ? 'warning' : item.key === 'closed' ? 'destructive' : item.key === 'grade3' ? 'info' : 'default'}
                      className="gap-1"
                    >
                      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: GRID_STATUS_META[item.key as GridStatus]?.hex }} />
                      {item.label} {item.count}
                    </Badge>
                  )
                ))}
              </div>

              {/* Table View */}
              {viewMode === 'table' && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 overflow-hidden">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-500 dark:text-slate-400 sticky top-0 z-10">
                      <tr className="border-b border-slate-200 dark:border-slate-700/60">
                        <th className="px-3 py-2 text-left w-10">
                          <input
                            type="checkbox"
                            checked={selectedStudents.size === displayRows.length && displayRows.length > 0}
                            onChange={toggleSelectAll}
                            className="rounded border-slate-300 dark:border-slate-600"
                            aria-label="全选"
                          />
                        </th>
                        <th className="px-3 py-2 text-left cursor-pointer min-w-[140px]"
                          onClick={() => handleSort('name')}>
                          学生
                          {sortBy === 'name' && (sortDir === 'asc' ? <ChevronUp className="inline h-3.5 w-3.5 ml-1" /> : <ChevronDown className="inline h-3.5 w-3.5 ml-1" />)}
                        </th>
                        <th className="px-3 py-2 text-left cursor-pointer"
                          onClick={() => handleSort('status')}>
                          状态
                          {sortBy === 'status' && (sortDir === 'asc' ? <ChevronUp className="inline h-3.5 w-3.5 ml-1" /> : <ChevronDown className="inline h-3.5 w-3.5 ml-1" />)}
                        </th>
                        <th className="px-3 py-2 text-left cursor-pointer"
                          onClick={() => handleSort('grade')}>
                          年级
                          {sortBy === 'grade' && (sortDir === 'asc' ? <ChevronUp className="inline h-3.5 w-3.5 ml-1" /> : <ChevronDown className="inline h-3.5 w-3.5 ml-1" />)}
                        </th>
                        <th className="px-3 py-2 text-right cursor-pointer"
                          onClick={() => handleSort('enrollDays')}>
                          在读天数
                          {sortBy === 'enrollDays' && (sortDir === 'asc' ? <ChevronUp className="inline h-3.5 w-3.5 ml-1" /> : <ChevronDown className="inline h-3.5 w-3.5 ml-1" />)}
                        </th>
                        <th className="px-3 py-2 text-left">产品</th>
                        <th className="px-3 py-2 text-right cursor-pointer"
                          onClick={() => handleSort('classLast1')}>
                          上月课消
                          {sortBy === 'classLast1' && (sortDir === 'asc' ? <ChevronUp className="inline h-3.5 w-3.5 ml-1" /> : <ChevronDown className="inline h-3.5 w-3.5 ml-1" />)}
                        </th>
                        <th className="px-3 py-2 text-right cursor-pointer"
                          onClick={() => handleSort('classLast2')}>
                          上上月课消
                          {sortBy === 'classLast2' && (sortDir === 'asc' ? <ChevronUp className="inline h-3.5 w-3.5 ml-1" /> : <ChevronDown className="inline h-3.5 w-3.5 ml-1" />)}
                        </th>
                        <th className="px-3 py-2 text-left">系数</th>
                        <th className="px-3 py-2 text-left">类型</th>
                        <th className="px-3 py-2 text-left">学管</th>
                        <th className="px-3 py-2 text-left">科组</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {displayRows.map((row, idx) => {
                        const studentKey = row.studentId || row.studentName;
                        const isSelected = selectedStudents.has(studentKey);
                        const status = row.status as GridStatus;
                        const meta = GRID_STATUS_META[status] ?? GRID_STATUS_META.normal;
                        return (
                          <tr key={idx} className={`hover:bg-slate-50/60 dark:hover:bg-slate-900/50 ${isSelected ? 'bg-brand-50/50 dark:bg-brand-900/25' : ''}`}>
                            <td className="px-3 py-2">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleSelect(studentKey)}
                                className="rounded border-slate-300 dark:border-slate-600"
                              />
                            </td>
                            <td className="px-3 py-2 font-medium text-slate-700 dark:text-slate-200">
                              <div className="flex items-center gap-2">
                                <User className="h-4 w-4 text-slate-300 dark:text-slate-500" />
                                <span>{row.studentName}</span>
                              </div>
                              {row.studentId && <span className="text-xs text-slate-400 dark:text-slate-500">ID: {row.studentId}</span>}
                            </td>
                            <td className="px-3 py-2">
                              <Badge
                                variant={status === 'renewed' ? 'success' : status === 'prepaid' ? 'brand' : status === 'stopped' ? 'warning' : status === 'closed' ? 'destructive' : 'default'}
                                className="gap-1"
                              >
                                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: meta.hex }} />
                                {meta.label}
                              </Badge>
                            </td>
                            <td className="px-3 py-2">
                              {row.grade ? (
                                <div className="flex items-center gap-1.5">
                                  <GraduationCap className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
                                  <span>{row.grade}</span>
                                </div>
                              ) : (
                                <span className="text-slate-400 dark:text-slate-500">—</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums text-slate-600 dark:text-slate-300">
                              {row.enrollDays !== null ? row.enrollDays : '—'}
                            </td>
                            <td className="px-3 py-2 text-slate-600 dark:text-slate-300 truncate max-w-[150px]">
                              {row.courseProduct ? (
                                <div className="flex items-center gap-1.5">
                                  <Briefcase className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
                                  <span>{row.courseProduct}</span>
                                </div>
                              ) : (
                                <span className="text-slate-400 dark:text-slate-500">—</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums text-slate-600 dark:text-slate-300">
                              {row.classLast1 !== null ? (
                                <span className={cn('font-medium', row.classLast1 > 0 ? 'text-emerald-600' : 'text-red-600')}>
                                  {row.classLast1}
                                </span>
                              ) : (
                                <span className="text-slate-400 dark:text-slate-500">—</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums text-slate-600 dark:text-slate-300">
                              {row.classLast2 !== null ? (
                                <span className={cn('font-medium', row.classLast2 > 0 ? 'text-emerald-600' : 'text-red-600')}>
                                  {row.classLast2}
                                </span>
                              ) : (
                                <span className="text-slate-400 dark:text-slate-500">—</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                              {row.coef !== null ? row.coef.toFixed(2) : '—'}
                            </td>
                            <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                              {row.type ? (
                                <Badge variant="default" className="text-xs">{row.type}</Badge>
                              ) : (
                                <span className="text-slate-400 dark:text-slate-500">—</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                              {row.managerName ? (
                                <div className="flex items-center gap-1.5">
                                  <User className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
                                  <span>{row.managerName}</span>
                                </div>
                              ) : (
                                <span className="text-slate-400 dark:text-slate-500">—</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                              {row.subjectGroup ? (
                                <div className="flex items-center gap-1.5">
                                  <Briefcase className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
                                  <span>{row.subjectGroup}</span>
                                </div>
                              ) : (
                                <span className="text-slate-400 dark:text-slate-500">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Card View */}
              {viewMode === 'cards' && (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {displayRows.map((row, idx) => {
                    const studentKey = row.studentId || row.studentName;
                    const isSelected = selectedStudents.has(studentKey);
                    const status = row.status as GridStatus;
                    const meta = GRID_STATUS_META[status] ?? GRID_STATUS_META.normal;
                    return (
                      <div
                        key={idx}
                        className={`rounded-lg border ${isSelected ? 'border-brand-300 bg-brand-50/50 dark:bg-brand-900/25' : 'border-slate-200 dark:border-slate-700/60'} hover:shadow-md transition-shadow`}
                        onClick={() => toggleSelect(studentKey)}
                      >
                        <div className="p-3">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 font-medium text-slate-700 dark:text-slate-200 truncate">
                                <User className="h-4 w-4 text-slate-300 dark:text-slate-500 flex-shrink-0" />
                                <span className="truncate">{row.studentName}</span>
                              </div>
                              {row.studentId && <span className="text-xs text-slate-400 dark:text-slate-500">ID: {row.studentId}</span>}
                            </div>
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={e => { e.stopPropagation(); toggleSelect(studentKey); }}
                              className="rounded border-slate-300 dark:border-slate-600 mt-0.5 flex-shrink-0"
                            />
                          </div>
                          <div className="mt-3 space-y-2 text-sm">
                            <Badge
                              variant={status === 'renewed' ? 'success' : status === 'prepaid' ? 'brand' : status === 'stopped' ? 'warning' : status === 'closed' ? 'destructive' : 'default'}
                              className="gap-1"
                            >
                              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: meta.hex }} />
                              {meta.label}
                            </Badge>
                            <div className="flex flex-wrap gap-2 text-xs text-slate-600 dark:text-slate-300">
                              {row.grade && (
                                <span className="flex items-center gap-1 px-2 py-0.5 rounded bg-slate-50 dark:bg-slate-900/50">
                                  <GraduationCap className="h-3 w-3" />
                                  {row.grade}
                                </span>
                              )}
                              {row.enrollDays !== null && (
                                <span className="flex items-center gap-1 px-2 py-0.5 rounded bg-slate-50 dark:bg-slate-900/50">
                                  <Calendar className="h-3 w-3" />
                                  {row.enrollDays}天
                                </span>
                              )}
                              {row.courseProduct && (
                                <span className="flex items-center gap-1 px-2 py-0.5 rounded bg-slate-50 dark:bg-slate-900/50 truncate max-w-[120px]">
                                  <Briefcase className="h-3 w-3" />
                                  {row.courseProduct}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                              <span className="flex items-center gap-1">
                                <span className="text-slate-400 dark:text-slate-500">上月</span>
                                {row.classLast1 !== null ? (
                                  <span className={cn('font-medium', row.classLast1 > 0 ? 'text-emerald-600' : 'text-red-600')}>
                                    {row.classLast1}
                                  </span>
                                ) : <span className="text-slate-400 dark:text-slate-500">—</span>}
                              </span>
                              <span className="flex items-center gap-1">
                                <span className="text-slate-400 dark:text-slate-500">上上月</span>
                                {row.classLast2 !== null ? (
                                  <span className={cn('font-medium', row.classLast2 > 0 ? 'text-emerald-600' : 'text-red-600')}>
                                    {row.classLast2}
                                  </span>
                                ) : <span className="text-slate-400 dark:text-slate-500">—</span>}
                              </span>
                            </div>
                            {row.coef !== null && (
                              <span className="text-xs text-slate-500 dark:text-slate-400">系数: {row.coef.toFixed(2)}</span>
                            )}
                            {row.type && (
                              <Badge variant="default" className="text-xs">{row.type}</Badge>
                            )}
                            {row.managerName && (
                              <span className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                                <User className="h-3 w-3" />
                                {row.managerName}
                              </span>
                            )}
                            {row.subjectGroup && (
                              <span className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                                <Briefcase className="h-3 w-3" />
                                {row.subjectGroup}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Pagination */}
              {totalPages > 1 && (
                <div className="mt-4 flex items-center justify-between">
                  <div className="text-sm text-slate-600 dark:text-slate-300">
                    第 {page} / {totalPages} 页，共 {data.total} 条
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPage(p => Math.max(1, p - 1))}
                      disabled={page <= 1}
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                      disabled={page >= totalPages}
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
