import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ClipboardList, Plus, Trash2, EyeOff, Sparkles } from 'lucide-react';
import { api } from '../api/client';
import { Observation, LESSON_TYPES, OBSERVATION_STATUS, lessonTypeLabel, overallGradeLabel } from '../types/index';
import { OBSERVATION_V2_FULL_TOTAL } from '@shared/observationV2.js';
import { Card, CardHeader } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { EmptyState } from '../components/ui/EmptyState';
import { Select } from '../components/ui/Field';
import { ListSkeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';
import { formatDate } from '../lib/utils';

const statusTone: Record<string, 'neutral' | 'success' | 'warning'> = {
  draft: 'neutral',
  sent: 'success',
  archived: 'warning',
};

/** 总分配色：和编辑页的 toneOf 保持一致，同一条记录在两页看到的颜色一样 */
function scoreTone(score: number | null): string {
  if (typeof score !== 'number') return 'text-slate-300 dark:text-slate-600';
  if (score >= 90) return 'text-emerald-600 dark:text-emerald-400';
  if (score >= 80) return 'text-sky-600 dark:text-sky-400';
  if (score >= 70) return 'text-amber-600 dark:text-amber-400';
  return 'text-rose-600 dark:text-rose-400';
}

/**
 * 新版听评课列表（只列 form_version='v2' 的记录）。
 *
 * 与旧列表分开是刻意的：两套表的字段不同（旧表 8 项评语、新表 8 板块打分），
 * 混在一张表里要么多出一堆空列，要么得按行切换列结构 —— 都不好用。
 */
export default function ObservationV2List() {
  const [items, setItems] = useState<Observation[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [lessonTypeFilter, setLessonTypeFilter] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Observation | null>(null);
  const [deleting, setDeleting] = useState(false);
  const navigate = useNavigate();
  const toast = useToast();
  const loadSeq = useRef(0);

  const load = async (lessonType?: string, targetPage = 1, append = false) => {
    const seq = ++loadSeq.current;
    if (append) setLoadingMore(true);
    try {
      const params = new URLSearchParams();
      params.set('formVersion', 'v2');
      if (lessonType) params.set('lessonType', lessonType);
      params.set('page', String(targetPage));
      const res = await api.get('/observations?' + params.toString());
      if (seq !== loadSeq.current) return;
      const list: Observation[] = res.observations || [];
      setItems((prev) => (append ? prev.concat(list) : list));
      setPage(targetPage);
      setTotal(Number(res.pagination?.total ?? list.length));
      setTotalPages(Math.max(1, Number(res.pagination?.totalPages ?? 1)));
    } catch (err: any) {
      toast.error('加载听评课失败：' + err.message);
    } finally {
      if (seq === loadSeq.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  };

  useEffect(() => {
    load(lessonTypeFilter || undefined, 1, false);
  }, [lessonTypeFilter]);

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete('/observations/' + deleteTarget.id);
      const rest = items.filter((o) => o.id !== deleteTarget.id);
      setItems(rest);
      setTotal((prev) => Math.max(0, prev - 1));
      toast.success('已删除该听评课记录');
      setDeleteTarget(null);
      if (rest.length === 0 && page > 1) {
        setLoading(true);
        void load(lessonTypeFilter || undefined, page - 1, false);
      }
    } catch (err: any) {
      toast.error('删除失败：' + err.message);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6 animate-fade-up">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-800 dark:text-slate-100">听评课（新版表）</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            8 板块打分制 · A4 横向 13 行表 · 一页纸听完一节课
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => navigate('/observations')}>
            旧版列表
          </Button>
          <Button
            variant="gradient"
            icon={<Plus className="h-4 w-4" />}
            onClick={() => navigate('/observations-v2/new')}
          >
            新建听评课
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader
          title="听评课列表"
          description="总分来自各板块得分之和；点一条进入打分与评语"
          icon={<ClipboardList className="h-4 w-4" />}
          action={
            <Select
              value={lessonTypeFilter}
              onChange={(e) => setLessonTypeFilter(e.target.value)}
              placeholder="全部课型"
              options={LESSON_TYPES.map((t) => ({ value: t.value, label: t.label }))}
              className="w-40"
            />
          }
        />

        {loading ? (
          <div className="p-5">
            <ListSkeleton rows={5} />
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={<EyeOff className="h-7 w-7" />}
            title="还没有新版听评课记录"
            description="新建一条，按评分表逐板块打分，AI 帮你写得分依据和评语"
            action={
              <Button
                variant="gradient"
                icon={<Plus className="h-4 w-4" />}
                onClick={() => navigate('/observations-v2/new')}
              >
                新建听评课
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-700 text-left">
                  <th className="px-6 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    授课教师
                  </th>
                  <th className="px-6 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    课题
                  </th>
                  <th className="px-6 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    科组
                  </th>
                  <th className="px-6 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    课型
                  </th>
                  <th className="px-6 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    听课时间
                  </th>
                  <th className="px-6 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    总分
                  </th>
                  <th className="px-6 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    等级
                  </th>
                  <th className="px-6 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    状态
                  </th>
                  <th className="px-6 py-3 text-right text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    操作
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50 dark:divide-slate-800">
                {items.map((o) => (
                  <tr key={o.id} className="group transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-900/50">
                    <td className="px-6 py-4">
                      <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">{o.teacherName}</p>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{o.campus || '—'}</p>
                    </td>
                    <td className="px-6 py-4">
                      <Link
                        to={'/observations-v2/' + o.id}
                        className="text-sm font-medium text-slate-700 dark:text-slate-200 hover:text-brand-600"
                      >
                        {o.topic}
                      </Link>
                      {o.report ? (
                        <span className="mt-0.5 flex items-center gap-1 text-[11px] text-brand-500">
                          <Sparkles className="h-3 w-3" /> 已生成评课
                        </span>
                      ) : null}
                    </td>
                    <td className="px-6 py-4 text-sm text-slate-500 dark:text-slate-400">{o.subjectGroup || '—'}</td>
                    <td className="px-6 py-4">
                      <Badge tone="violet">{lessonTypeLabel(o.lessonType)}</Badge>
                    </td>
                    <td className="px-6 py-4 text-sm text-slate-500 dark:text-slate-400">
                      {o.observedAt ? formatDate(o.observedAt) : '—'}
                    </td>
                    <td className="px-6 py-4">
                      {typeof o.totalScore === 'number' ? (
                        <span className={'text-sm font-bold tabular-nums ' + scoreTone(o.totalScore)}>
                          {o.totalScore}
                          <span className="ml-0.5 text-[11px] font-normal text-slate-500 dark:text-slate-400">
                            / {OBSERVATION_V2_FULL_TOTAL}
                          </span>
                        </span>
                      ) : (
                        <span className="text-sm text-slate-300 dark:text-slate-500">未评分</span>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      {o.overallGrade ? (
                        <Badge tone="brand">{overallGradeLabel(o.overallGrade)}</Badge>
                      ) : (
                        <span className="text-sm text-slate-300 dark:text-slate-500">—</span>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      <Badge tone={statusTone[o.status] ?? 'neutral'}>
                        {OBSERVATION_STATUS.find((s) => s.value === o.status)?.label ?? o.status}
                      </Badge>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center justify-end gap-1 opacity-60 transition-opacity group-hover:opacity-100">
                        <button
                          onClick={() => setDeleteTarget(o)}
                          title="删除"
                          className="rounded-lg p-2 text-slate-500 dark:text-slate-400 transition-colors hover:bg-red-50 dark:hover:bg-red-900/30 hover:text-red-500"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {page < totalPages ? (
                  <tr>
                    <td colSpan={9} className="px-6 py-4 text-center">
                      <Button
                        size="sm"
                        variant="outline"
                        loading={loadingMore}
                        onClick={() => load(lessonTypeFilter || undefined, page + 1, true)}
                      >
                        加载更多
                      </Button>
                      <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                        已显示 {items.length} / {total} 条
                      </p>
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={!!deleteTarget}
        danger
        title={'删除「' + (deleteTarget?.teacherName || '') + ' · ' + (deleteTarget?.topic || '') + '」？'}
        description="删除后该听评课记录与已生成的评课内容将一并移除，无法恢复。"
        confirmText="删除"
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
