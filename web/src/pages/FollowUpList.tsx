import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  History,
  Plus,
  Filter,
  Trash2,
  Eye,
  Pencil,
  Copy,
  ImageIcon,
  Clock,
  FolderOpen,
  User,
  Save,
} from 'lucide-react';
import { api } from '../api/client';
import { downloadFollowUpCard } from '../lib/followupCard';
import {
  FollowUp,
  GRADES,
  SUBJECTS,
  MASTERY_LEVELS,
  SESSION_COUNTS,
  COURSE_TYPES,
  FOLLOWUP_MODULE_LABELS,
  FOLLOWUP_MODULE_GROUPS_BY_VALUE,
  CourseType,
  FollowUpModule,
} from '../types/index';
import { Card, CardHeader } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import Modal from '../components/ui/Modal';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { EmptyState } from '../components/ui/EmptyState';
import { ListSkeleton } from '../components/ui/Skeleton';
import { Input, Textarea } from '../components/ui/Field';
import { useToast } from '../components/ui/Toast';
import { formatDate, relativeTime, countWords, copyText, cn } from '../lib/utils';

const masteryTone = (v: string) =>
  v === 'excellent' ? 'success' : v === 'good' ? 'info' : v === 'average' ? 'warning' : 'danger';
const masteryLabel = (v: string) => MASTERY_LEVELS.find((m) => m.value === v)?.label || v;

/**
 * 流程打卡类型徽标。非常规类用紫色突出（这类打卡不是每天都有），
 * 常规类低调处理，避免列表被 8 种颜色糊满。
 */
const moduleBadgeTone = (m: FollowUpModule) =>
  FOLLOWUP_MODULE_GROUPS_BY_VALUE[m] === '非常规类' ? 'violet' : 'neutral';
/** 覆盖的板块清单（老数据只有单个 module） */
const followUpModules = (f: FollowUp): FollowUpModule[] => (f.modules?.length ? f.modules : [f.module]);
const moduleLabel = (f: FollowUp) =>
  followUpModules(f)
    .map((m) => FOLLOWUP_MODULE_LABELS[m] ?? FOLLOWUP_MODULE_LABELS.class_content)
    .join('、');

export default function FollowUpList() {
  const [items, setItems] = useState<FollowUp[]>([]);
  const [loading, setLoading] = useState(true);
  const [subject, setSubject] = useState('');
  const [grade, setGrade] = useState('');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20, total: 0, totalPages: 1 });
  const [detail, setDetail] = useState<FollowUp | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FollowUp | null>(null);
  const [deleting, setDeleting] = useState(false);

  // 编辑
  const [editing, setEditing] = useState<FollowUp | null>(null);
  const [editForm, setEditForm] = useState({
    topic: '',
    performance: '',
    mastery: 'good',
    sessionCount: 1,
    courseType: 'one_on_one' as CourseType,
    content: '',
  });
  const [editSaving, setEditSaving] = useState(false);
  /** 当前详情所属的小组课批次（N 人），供徽标展示 + 编辑时同步 */
  const [batchInfo, setBatchInfo] = useState<{ id: string; size: number; followups: FollowUp[] } | null>(null);
  /** 保存编辑时是否同步到整批 */
  const [syncBatch, setSyncBatch] = useState(false);

  const toast = useToast();

  useEffect(() => {
    load();
  }, [subject, grade, page]);

  // 打开的小组课（详情或编辑），拉出它所属的批次（N 人）供展示 + 编辑同步
  const activeFollowup = editing ?? detail;
  useEffect(() => {
    setBatchInfo(null);
    setSyncBatch(false);
    const f = activeFollowup;
    if (f && f.courseType === 'group' && f.batchId) {
      api
        .get('/followups/' + f.id + '/batch')
        .then((r) => setBatchInfo(r.batch))
        .catch(() => {
          /* 批次信息只是提示，失败静默 */
        });
    }
  }, [editing?.id, detail?.id]);

  // 请求序号：快速切筛选/翻页时旧响应可能后到，丢弃它（防列表回显旧页）
  const loadSeq = useRef(0);

  const load = async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const params: string[] = ['page=' + page, 'pageSize=20'];
      if (subject) params.push('subject=' + encodeURIComponent(subject));
      if (grade) params.push('grade=' + encodeURIComponent(grade));
      const res = await api.get('/followups?' + params.join('&'));
      if (seq !== loadSeq.current) return;
      setItems(res.followups || []);
      if (res.pagination) setPagination(res.pagination);
    } catch (err: any) {
      toast.error('加载失败：' + err.message);
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  };

  // 切换筛选时回到第一页（在同一个 setState 批次里修改，避免多打一次请求）
  const changeFilter = (key: 'subject' | 'grade', value: string) => {
    if (key === 'subject') setSubject(value);
    else setGrade(value);
    setPage(1);
  };

  const handleCopy = async (f: FollowUp) => {
    const ok = await copyText(f.content);
    if (ok) {
      toast.success('已复制回访内容');
    } else {
      toast.error('复制失败，请手动选择文本');
    }
  };

  /** 生成一张排版好的图片卡片并下载，手机上可直接转发家长 */
  const handleCard = (f: FollowUp) => {
    try {
      downloadFollowUpCard({
        title: '课后回访',
        subject: f.subject,
        grade: f.grade,
        studentName: f.studentName,
        topic: f.topic,
        dateLabel: formatDate(f.createdAt),
        content: f.content,
      });
      toast.success('图片卡片已生成并下载');
    } catch {
      toast.error('图片卡片生成失败，浏览器可能不支持 canvas');
    }
  };

  const openEdit = (f: FollowUp) => {
    setDetail(null);
    setEditing(f);
    setEditForm({
      topic: f.topic,
      performance: f.performance,
      mastery: f.mastery,
      sessionCount: f.sessionCount || 1,
      courseType: f.courseType || 'one_on_one',
      content: f.content,
    });
  };

  const saveEdit = async () => {
    if (!editing) return;
    if (!editForm.content.trim() || !editForm.topic.trim()) {
      toast.error('课程主题与回访内容不能为空');
      return;
    }
    setEditSaving(true);
    try {
      const res = await api.put('/followups/' + editing.id, {
        ...editing,
        ...editForm,
        ...(syncBatch ? { syncBatch: true } : {}),
      });
      if (res.batchSynced) {
        // 同步了整批：批次里其它记录（不同学生）也变了，重拉列表保证一致
        load();
        toast.success('已同步更新本批次 ' + res.batchSynced + ' 条');
      } else {
        setItems((prev) => prev.map((f) => (f.id === res.followup.id ? res.followup : f)));
        toast.success('回访内容已更新');
      }
      setEditing(null);
    } catch (err: any) {
      toast.error('保存失败：' + err.message);
    } finally {
      setEditSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete('/followups/' + deleteTarget.id);
      setItems((prev) => prev.filter((f) => f.id !== deleteTarget.id));
      toast.success('已删除该条回访记录');
      setDeleteTarget(null);
    } catch (err: any) {
      toast.error('删除失败：' + err.message);
    } finally {
      setDeleting(false);
    }
  };

  const selectClass =
    'h-9 cursor-pointer rounded-xl border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 px-3 text-sm text-slate-600 dark:text-slate-300 outline-none transition-all hover:border-slate-300 dark:hover:border-slate-600 focus:border-brand-400 focus:ring-4 focus:ring-brand-500/10';

  const editWords = countWords(editForm.content);
  const editWordsOk = editWords >= 150 && editWords <= 500;

  return (
    <div className="space-y-6 animate-fade-up">
      {/* 头部 */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-800 dark:text-slate-100">回访历史</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">共 {pagination.total} 条回访记录</p>
        </div>
        <Link to="/followups">
          <Button variant="gradient" icon={<Plus className="h-4 w-4" />}>
            新建回访
          </Button>
        </Link>
      </div>

      <Card>
        <CardHeader
          title="全部记录"
          description="可查看、编辑、复制回访内容"
          icon={<History className="h-4 w-4" />}
          action={
            <div className="flex items-center gap-2">
              <Filter className="h-4 w-4 text-slate-300 dark:text-slate-500" />
              <select value={subject} onChange={(e) => changeFilter('subject', e.target.value)} className={selectClass}>
                <option value="">全部学科</option>
                {SUBJECTS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <select value={grade} onChange={(e) => changeFilter('grade', e.target.value)} className={selectClass}>
                <option value="">全部年级</option>
                {GRADES.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>
          }
        />

        {loading ? (
          <div className="p-5">
            <ListSkeleton rows={4} />
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={<History className="h-7 w-7" />}
            title={subject || grade ? '没有符合条件的记录' : '暂无回访记录'}
            description={subject || grade ? '试试调整筛选条件' : '创建第一条回访，AI 会帮你生成专业反馈'}
            action={
              !subject &&
              !grade && (
                <Link to="/followups">
                  <Button variant="gradient" icon={<Plus className="h-4 w-4" />}>
                    新建回访
                  </Button>
                </Link>
              )
            }
          />
        ) : (
          <div className="divide-y divide-slate-50 dark:divide-slate-800">
            {items.map((f) => (
              <div
                key={f.id}
                className="group flex items-start gap-4 px-5 py-4 transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-900/50"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-50 dark:from-brand-950/40 to-violet-50 dark:to-violet-950/30 text-sm font-semibold text-brand-600 ring-1 ring-brand-100 dark:ring-brand-800/50">
                  {f.studentName?.charAt(0) || '?'}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">{f.studentName}</span>
                    <Badge tone={masteryTone(f.mastery)}>{masteryLabel(f.mastery)}</Badge>
                    <Badge tone="brand">{f.subject}</Badge>
                    {followUpModules(f).map((m) => (
                      <Badge key={m} tone={moduleBadgeTone(m)}>
                        {FOLLOWUP_MODULE_LABELS[m]}
                      </Badge>
                    ))}
                    {f.courseType === 'group' && <Badge tone="info">小组课</Badge>}
                    {f.sessionCount > 1 && <Badge tone="violet">{f.sessionCount} 次课</Badge>}
                    <span className="text-xs text-slate-500 dark:text-slate-400">{f.grade}</span>
                  </div>
                  <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">{f.topic}</p>
                  <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    {f.content}
                  </p>
                  <div className="mt-2 flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {relativeTime(f.createdAt)}
                    </span>
                    {f.images?.length > 0 && (
                      <span className="flex items-center gap-1">
                        <ImageIcon className="h-3 w-3" />
                        {f.images.length} 张图片
                      </span>
                    )}
                    <span className="flex items-center gap-1">
                      <span
                        className={cn(
                          'inline-block h-1.5 w-1.5 rounded-full',
                          f.wordCount >= 150 && f.wordCount <= 500 ? 'bg-emerald-400' : 'bg-amber-400',
                        )}
                      />
                      {f.wordCount} 字
                    </span>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1 opacity-60 transition-opacity group-hover:opacity-100">
                  <button
                    onClick={() => handleCopy(f)}
                    title="复制内容"
                    className="rounded-lg p-2 text-slate-500 dark:text-slate-400 transition-colors hover:bg-brand-50 hover:text-brand-600"
                  >
                    <Copy className="h-4 w-4" />
                  </button>
                  {f.studentId && (
                    <Link
                      to={'/students/' + f.studentId}
                      title="查看学生档案"
                      className="rounded-lg p-2 text-slate-500 dark:text-slate-400 transition-colors hover:bg-brand-50 hover:text-brand-600"
                    >
                      <FolderOpen className="h-4 w-4" />
                    </Link>
                  )}
                  <button
                    onClick={() => setDetail(f)}
                    title="查看详情"
                    className="rounded-lg p-2 text-slate-500 dark:text-slate-400 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <Eye className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => openEdit(f)}
                    title="编辑"
                    className="rounded-lg p-2 text-slate-500 dark:text-slate-400 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => setDeleteTarget(f)}
                    title="删除"
                    className="rounded-lg p-2 text-slate-500 dark:text-slate-400 transition-colors hover:bg-red-50 dark:hover:bg-red-900/30 hover:text-red-500"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 分页控件 */}
        {!loading && pagination.totalPages > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-700 px-5 py-3.5">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              第 <span className="font-medium text-slate-600 dark:text-slate-300">{pagination.page}</span> /{' '}
              {pagination.totalPages} 页 · 共 {pagination.total} 条
            </p>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={pagination.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                上一页
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={pagination.page >= pagination.totalPages}
                onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
              >
                下一页
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* ===== 详情弹窗 ===== */}
      <Modal
        open={!!detail}
        onClose={() => setDetail(null)}
        size="lg"
        title="回访详情"
        description={detail ? detail.studentName + ' · ' + formatDate(detail.createdAt) : ''}
        footer={
          detail && (
            <>
              <Button variant="outline" onClick={() => handleCopy(detail)} icon={<Copy className="h-4 w-4" />}>
                复制内容
              </Button>
              <Button variant="outline" onClick={() => handleCard(detail)} icon={<ImageIcon className="h-4 w-4" />}>
                图片卡片
              </Button>
              <Button variant="primary" onClick={() => openEdit(detail)} icon={<Pencil className="h-4 w-4" />}>
                编辑
              </Button>
            </>
          )
        }
      >
        {detail && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              {[
                { label: '学生', value: detail.studentName },
                { label: '年级', value: detail.grade },
                { label: '学科', value: detail.subject },
                {
                  label: '覆盖板块（' + followUpModules(detail).length + '）',
                  value: moduleLabel(detail),
                },
                { label: '课程类型', value: detail.courseType === 'group' ? '小组课' : '1对1' },
                { label: '涵盖课次', value: detail.sessionCount > 1 ? detail.sessionCount + ' 次课' : '本次课' },
              ].map((x) => (
                <div
                  key={x.label}
                  className="rounded-xl bg-slate-50 dark:bg-slate-900/50 px-3.5 py-2.5 ring-1 ring-slate-100 dark:ring-slate-800"
                >
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">{x.label}</p>
                  <p className="mt-0.5 text-sm font-medium text-slate-700 dark:text-slate-200">{x.value}</p>
                </div>
              ))}
            </div>

            {batchInfo && batchInfo.size > 1 ? (
              <div className="flex items-center gap-2 rounded-xl bg-brand-50 px-4 py-2.5 text-xs font-medium text-brand-700 dark:text-brand-300 ring-1 ring-brand-100 dark:ring-brand-800/50">
                <User className="h-4 w-4 shrink-0" />
                小组课批次 · 本次反馈已归档给 {batchInfo.size} 名学生。编辑时可选择同步整批，保持一致。
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-3">
              <div>
                <p className="mb-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">课程主题</p>
                <p className="text-sm font-medium text-slate-700 dark:text-slate-200">{detail.topic}</p>
              </div>
              <div>
                <p className="mb-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">掌握程度</p>
                <Badge tone={masteryTone(detail.mastery)}>{masteryLabel(detail.mastery)}</Badge>
              </div>
            </div>

            <div>
              <p className="mb-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">课堂表现</p>
              <p className="rounded-xl bg-slate-50 dark:bg-slate-900/50 px-4 py-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300 ring-1 ring-slate-100 dark:ring-slate-800">
                {detail.performance}
              </p>
            </div>

            <div>
              <p className="mb-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                回访内容{' '}
                <span className="ml-1 font-normal text-slate-300 dark:text-slate-500">{detail.wordCount} 字</span>
              </p>
              <div className="whitespace-pre-wrap rounded-xl bg-slate-50 dark:bg-slate-900/50 px-4 py-3.5 text-sm leading-[1.9] text-slate-700 dark:text-slate-200 ring-1 ring-slate-100 dark:ring-slate-800">
                {detail.content}
              </div>
            </div>

            {detail.images?.length > 0 && (
              <div>
                <p className="mb-2 text-xs font-semibold text-slate-500 dark:text-slate-400">课堂图片</p>
                <div className="grid grid-cols-4 gap-2.5">
                  {detail.images.map((img, i) => (
                    <img
                      key={i}
                      src={'/uploads/' + img}
                      alt={'图片 ' + (i + 1)}
                      className="aspect-square w-full rounded-xl object-cover ring-1 ring-slate-200 dark:ring-slate-700"
                    />
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between border-t border-slate-100 dark:border-slate-700 pt-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">创建于 {detail.createdAt}</p>
              {detail.studentId && (
                <Link to={'/students/' + detail.studentId} onClick={() => setDetail(null)}>
                  <Button variant="outline" size="sm" icon={<User className="h-3.5 w-3.5" />}>
                    查看学生档案
                  </Button>
                </Link>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* ===== 编辑弹窗 ===== */}
      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        size="lg"
        title="编辑回访"
        description={editing ? editing.studentName + ' · ' + formatDate(editing.createdAt) : ''}
        footer={
          <>
            <Button variant="outline" onClick={() => setEditing(null)} disabled={editSaving}>
              取消
            </Button>
            <Button variant="primary" onClick={saveEdit} loading={editSaving} icon={<Save className="h-4 w-4" />}>
              保存修改
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {batchInfo && batchInfo.size > 1 ? (
            <label className="flex cursor-pointer items-center gap-2.5 rounded-xl bg-amber-50 dark:bg-amber-900/30 px-4 py-3 text-sm ring-1 ring-amber-100 dark:ring-amber-900/50">
              <input
                type="checkbox"
                checked={syncBatch}
                onChange={(e) => setSyncBatch(e.target.checked)}
                className="h-4 w-4 shrink-0 accent-amber-500"
              />
              <span className="text-amber-700 dark:text-amber-300">
                同步到本批次全部 {batchInfo.size} 条（改这条时，一并更新其余 {batchInfo.size - 1} 名学生的记录）
              </span>
            </label>
          ) : null}

          <div>
            <p className="mb-2 text-sm font-medium text-slate-700 dark:text-slate-200">课程类型</p>
            <div className="grid grid-cols-2 gap-2">
              {COURSE_TYPES.map((c) => {
                const on = editForm.courseType === c.value;
                return (
                  <button
                    key={c.value}
                    type="button"
                    onClick={() => setEditForm({ ...editForm, courseType: c.value })}
                    className={cn(
                      'rounded-xl py-2.5 text-sm font-medium ring-1 transition-all',
                      on
                        ? 'bg-brand-600 text-white ring-brand-600 shadow-soft'
                        : 'bg-slate-50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400 ring-slate-200 dark:ring-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800',
                    )}
                  >
                    {c.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <p className="mb-2 text-sm font-medium text-slate-700 dark:text-slate-200">本次回访涵盖</p>
            <div className="grid grid-cols-3 gap-2">
              {SESSION_COUNTS.map((n) => {
                const on = editForm.sessionCount === n;
                return (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setEditForm({ ...editForm, sessionCount: n })}
                    className={cn(
                      'rounded-xl py-2.5 text-sm font-medium ring-1 transition-all',
                      on
                        ? 'bg-brand-600 text-white ring-brand-600 shadow-soft'
                        : 'bg-slate-50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400 ring-slate-200 dark:ring-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800',
                    )}
                  >
                    {n} 次课
                  </button>
                );
              })}
            </div>
          </div>

          <Input
            label={editForm.sessionCount > 1 ? '课程内容（这几次课）' : '课程主题'}
            required
            value={editForm.topic}
            onChange={(e) => setEditForm({ ...editForm, topic: e.target.value })}
          />

          <Textarea
            label="课堂表现"
            rows={3}
            value={editForm.performance}
            onChange={(e) => setEditForm({ ...editForm, performance: e.target.value })}
          />

          <div>
            <p className="mb-2 text-sm font-medium text-slate-700 dark:text-slate-200">掌握程度</p>
            <div className="grid grid-cols-4 gap-2">
              {MASTERY_LEVELS.map((m) => {
                const on = editForm.mastery === m.value;
                return (
                  <button
                    key={m.value}
                    onClick={() => setEditForm({ ...editForm, mastery: m.value })}
                    className={cn(
                      'rounded-xl py-2.5 text-sm font-medium ring-1 transition-all',
                      on
                        ? 'bg-brand-600 text-white ring-brand-600 shadow-soft'
                        : 'bg-slate-50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400 ring-slate-200 dark:ring-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800',
                    )}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            {/* 使用 Textarea 组件而非手写 textarea：组件会把 label 与控件正确关联，
                屏幕阅读器可读、点击标签可聚焦（手写版本曾漏掉这层关联） */}
            <Textarea
              label="回访内容"
              required
              rows={14}
              value={editForm.content}
              onChange={(e) => setEditForm({ ...editForm, content: e.target.value })}
              className="leading-[1.9]"
              hint={
                <span
                  className={cn(
                    'rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset',
                    editWordsOk
                      ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-600 ring-emerald-200'
                      : 'bg-amber-50 dark:bg-amber-900/30 text-amber-600 ring-amber-200',
                  )}
                >
                  {editWords} 字
                </span>
              }
            />
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              建议保持三段结构：【课堂内容】【学生收获】【课后任务】，总字数 150–500
            </p>
          </div>
        </div>
      </Modal>

      {/* ===== 删除确认 ===== */}
      <ConfirmDialog
        open={!!deleteTarget}
        danger
        title="删除该条回访记录？"
        description={'将删除「' + (deleteTarget?.studentName || '') + '」的这条回访内容，操作不可恢复。'}
        confirmText="删除"
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
