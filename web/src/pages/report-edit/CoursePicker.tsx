// 报告编辑：从课程目录挑课的弹窗（自 ReportEdit.tsx 拆出，行为不变）
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { FilePlus2 } from 'lucide-react';
import { api } from '../../api/client';
import { Button } from '../../components/ui/Button';
import Modal from '../../components/ui/Modal';
import { Input, Select } from '../../components/ui/Field';
import { cn } from '../../lib/utils';
import type { CatalogCourseOption } from '../../types/reports';

/**
 * 从课程目录挑课。
 *
 * 默认只列这块报告学科的课，学期默认锁在报告自己的学期上——报告是秋季的就不该
 * 往里塞寒假的课，目录那边「引用」也跟着对不上。年级 / 学期 / 类型可以再收窄，
 * 「查看全部」一键放开所有条件。已经加进当前面板的课标灰、不能再选，
 * 免得同一门课在总结里写两遍。
 *
 * 新增：常用课程缓存 - 记录最近使用的课程，下次打开时优先展示
 */

/**
 * localStorage 常用课程条目校验：必须是完整课程对象（id + content 都是合法类型）。
 * 缓存里历史上存过纯 id 数字数组，渲染端一旦当对象用会直接白屏，
 * 所以读取端统一先过这道校验，不合法的条目一律丢弃。
 */
function isRecentCourseEntry(v: unknown): v is CatalogCourseOption {
  return (
    !!v &&
    typeof v === 'object' &&
    typeof (v as CatalogCourseOption).id === 'number' &&
    typeof (v as CatalogCourseOption).content === 'string'
  );
}

export function CoursePicker({
  open,
  kind,
  subject,
  reportGrade,
  reportTerm,
  addedIds,
  onClose,
  onPick,
}: {
  open: boolean;
  kind: 'summary' | 'plan';
  subject: string;
  reportGrade: string;
  reportTerm: string;
  addedIds: Set<number>;
  onClose: () => void;
  onPick: (courses: CatalogCourseOption[]) => Promise<void>;
}) {
  const [courses, setCourses] = useState<CatalogCourseOption[]>([]);
  const [total, setTotal] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [type, setType] = useState('');
  const [grade, setGrade] = useState('');
  const [term, setTerm] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [grades, setGrades] = useState<string[]>([]);
  const [terms, setTerms] = useState<string[]>([]);
  const [recentCourses, setRecentCourses] = useState<CatalogCourseOption[]>([]);
  const [showRecent, setShowRecent] = useState(false);
  /** 自动展开标记：「同步」类型无结果时自动放开，避免用户看到空列表 */
  const autoClearedType = useRef(false);

  // 加载常用课程（localStorage 缓存）。存的是完整课程对象，脏数据（含旧版的纯 id 数组）一律过滤
  useEffect(() => {
    if (!open) return;
    const key = `recent-courses-${subject}`;
    try {
      const raw = JSON.parse(localStorage.getItem(key) || '[]');
      const saved = Array.isArray(raw) ? raw.filter(isRecentCourseEntry) : [];
      if (saved.length > 0) {
        setRecentCourses(saved);
        setShowRecent(true);
      }
    } catch {
      // 解析失败忽略
    }
  }, [open, subject]);

  useEffect(() => {
    if (!open) {
      autoClearedType.current = false;
      return;
    }
    setKeyword('');
    setType('同步');
    setGrade(reportGrade);
    setTerm(reportTerm);
    setShowAll(false);
    setPicked(new Set());
    void api
      .request<{ grades: string[]; terms: string[] }>('/catalog/facets')
      .then((r) => {
        setGrades(r.grades || []);
        setTerms(r.terms || []);
      })
      .catch(() => undefined);
  }, [open, reportGrade, reportTerm]);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    const params = new URLSearchParams({ limit: '5000' });
    // subject 始终带：「查看全部」只放开年级/学期/类型，学科范围不变
    if (subject) params.set('subject', subject);
    if (grade) params.set('grade', grade);
    if (term) params.set('term', term);
    if (type) params.set('type', type);
    if (keyword.trim()) params.set('q', keyword.trim());
    api
      .request<{ courses: CatalogCourseOption[]; total: number; rows: number }>(`/catalog/courses?${params}`)
      .then((r) => {
        setCourses(r.courses || []);
        setTotal(r.total || 0);
        setTruncated((r.rows || 0) < (r.total || 0));
      })
      .catch(() => {
        setCourses([]);
        setTotal(0);
      })
      .finally(() => setLoading(false));
  }, [open, subject, grade, term, type, keyword, showAll]);

  // 「同步」类型无结果时自动放开类型筛选，避免用户看到空列表
  useEffect(() => {
    if (!open || showAll || loading || autoClearedType.current) return;
    if (type === '同步' && total === 0 && courses.length === 0) {
      autoClearedType.current = true;
      setType('');
    }
  }, [open, showAll, loading, type, total, courses]);

  const typeOptions = useMemo(() => Array.from(new Set(courses.map((c) => c.type).filter(Boolean))), [courses]);

  const hasFilter = showAll || !!(subject || grade || term || type || keyword.trim());

  const resetAll = () => {
    setKeyword('');
    setType('');
    setGrade('');
    setTerm('');
    setShowAll(true);
  };

  // 「查看全部」是开关：有收窄就展开到全部课程，已经展开了就收回来。
  // 收回时必须把报告学期重新套回去——不然展开过一次再点回来会变成「全部学期」，
  // 寒假的课又悄悄混进秋季的报告里了。
  const toggleShowAll = () => {
    setKeyword('');
    if (showAll) {
      // 收回：恢复默认筛选（年级 + 学期 + 同步）
      setShowAll(false);
      setType('同步');
      setGrade(reportGrade);
      setTerm(reportTerm);
    } else {
      // 展开：放开所有条件
      setShowAll(true);
      setType('');
      setGrade('');
      setTerm('');
    }
  };

  const scopeText = [
    showAll ? '全部课程' : subject ? subject : '',
    grade,
    type || (showAll ? '' : '全部类型'),
    term || (showAll ? '' : '全部学期'),
  ]
    .filter(Boolean)
    .join(' · ');

  const toggle = (c: CatalogCourseOption) => {
    if (addedIds.has(c.id)) return;
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(c.id)) next.delete(c.id);
      else next.add(c.id);
      return next;
    });
  };

  // 选中课程的候选池：当前筛选结果 + 不在其中的常用课程。
  // 常用课程可能被学期 / 类型筛选挡在列表外，但点它的快捷按钮就是要加它。
  const pickedPool = useMemo(
    () => [...courses, ...recentCourses.filter((rc) => !courses.some((c) => c.id === rc.id))],
    [courses, recentCourses],
  );

  /** 点「添加 N 门」：把选中的课交给回调，并把它们记进常用课程缓存（存完整课程对象） */
  const commitPick = async () => {
    if (picked.size === 0) return;
    setBusy(true);
    try {
      const pickedCourses = pickedPool.filter((c) => picked.has(c.id));
      if (pickedCourses.length > 0) {
        const key = `recent-courses-${subject}`;
        let prev: CatalogCourseOption[] = [];
        try {
          const raw = JSON.parse(localStorage.getItem(key) || '[]');
          if (Array.isArray(raw)) prev = raw.filter(isRecentCourseEntry);
        } catch {
          // 解析失败忽略
        }
        // 新选的排前面 + 去重 + 去已添加的，最多保留 20 个
        const merged = [
          ...pickedCourses,
          ...prev.filter((p) => !pickedCourses.some((c) => c.id === p.id) && !addedIds.has(p.id)),
        ].slice(0, 20);
        localStorage.setItem(key, JSON.stringify(merged));
      }
      await onPick(pickedCourses);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={'从课程目录添加 · ' + (kind === 'plan' ? '规划' : '总结')}
      size="lg"
      footer={
        picked.size > 0 ? (
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm">
              <span className="font-medium text-slate-700 dark:text-slate-200">已选 {picked.size} 门课</span>
              {picked.size > 1 && (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {pickedPool
                    .filter((c) => picked.has(c.id))
                    .slice(0, 3)
                    .map((c) => c.content)
                    .join('、')}
                  {picked.size > 3 && '…'}
                </span>
              )}
            </div>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={onClose}>
                取消
              </Button>
              <Button
                icon={<FilePlus2 className="h-4 w-4" />}
                disabled={picked.size === 0}
                loading={busy}
                onClick={() => void commitPick()}
              >
                添加 {picked.size} 门
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500 dark:text-slate-400">已选 {picked.size} 门课</span>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={onClose}>
                取消
              </Button>
              <Button
                icon={<FilePlus2 className="h-4 w-4" />}
                disabled={picked.size === 0}
                loading={busy}
                onClick={() => void commitPick()}
              >
                添加 {picked.size} 门
              </Button>
            </div>
          </div>
        )
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索课程内容 / 教材 / 难度"
            aria-label="搜索"
          />
          <Select
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="全部学期"
            options={terms.map((t) => ({ value: t, label: t }))}
            aria-label="学期"
          />
          <Select
            value={grade}
            onChange={(e) => setGrade(e.target.value)}
            placeholder="全部年级"
            options={grades.map((g) => ({ value: g, label: g }))}
            aria-label="年级"
          />
          <Select
            value={type}
            onChange={(e) => setType(e.target.value)}
            placeholder="全部类型"
            options={typeOptions.map((t) => ({ value: t, label: t }))}
            aria-label="课程类型"
          />
        </div>

        {/* 常用课程快捷栏 */}
        {showRecent && recentCourses.length > 0 && !showAll && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-700/60 bg-slate-50/50 dark:bg-slate-900/40 p-2">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                <span className="mr-1">📌</span>常用课程（点击快速选择）
              </span>
              <button
                type="button"
                onClick={() => setShowRecent(false)}
                className="text-xs text-slate-500 dark:text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
              >
                收起
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {recentCourses.map((c) => {
                const isAdded = addedIds.has(c.id);
                const isPicked = picked.has(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    disabled={isAdded}
                    onClick={() => toggle(c)}
                    className={cn(
                      'rounded-lg px-2 py-1 text-xs transition',
                      isAdded
                        ? 'bg-slate-100 dark:bg-slate-800 text-slate-300 dark:text-slate-500 cursor-not-allowed'
                        : isPicked
                          ? 'bg-brand-100 dark:bg-brand-900/50 text-brand-700 dark:text-brand-300 ring-1 ring-brand-300 dark:ring-brand-800/60'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 ring-1 ring-slate-200 dark:ring-slate-700 hover:bg-brand-50',
                    )}
                  >
                    {c.content.length > 20 ? c.content.slice(0, 20) + '…' : c.content}
                    {isAdded && <span className="ml-1 text-[11px]">✓</span>}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="truncate text-slate-500 dark:text-slate-400">
            {scopeText} · 共 {total} 门{truncated ? '，仅显示前 ' + courses.length + ' 门' : ''}
          </span>
          <Button variant="ghost" size="sm" onClick={() => void toggleShowAll()} aria-label="查看全部课程">
            查看全部
          </Button>
        </div>

        <div className="max-h-80 overflow-y-auto rounded-xl border border-slate-100 dark:border-slate-700">
          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">加载中…</div>
          ) : courses.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              这个范围里没有匹配的课程。
              {hasFilter && (
                <button onClick={resetAll} className="ml-1 text-brand-600 hover:underline">
                  查看全部课程
                </button>
              )}
              {!hasFilter && (
                <Link to="/catalog" className="ml-1 text-brand-600 hover:underline">
                  去课程目录导入
                </Link>
              )}
            </div>
          ) : (
            <table className="w-full text-xs">
              <tbody>
                {courses.map((c) => {
                  const added = addedIds.has(c.id);
                  return (
                    <tr
                      key={c.id}
                      className={cn(
                        'border-b border-slate-50 dark:border-slate-800 last:border-0',
                        added
                          ? 'text-slate-300 dark:text-slate-500'
                          : 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/50',
                        picked.has(c.id) && 'bg-brand-50/60 dark:bg-brand-900/30',
                      )}
                      onClick={() => toggle(c)}
                      aria-disabled={added}
                    >
                      <td className="w-8 px-2 py-1.5 text-center">
                        <input
                          type="checkbox"
                          className="accent-brand-600"
                          checked={picked.has(c.id)}
                          disabled={added}
                          readOnly
                          aria-label="选择"
                        />
                      </td>
                      <td className="px-2 py-1.5 text-slate-700 dark:text-slate-200">
                        {c.content}
                        {added && <span className="ml-1.5 text-[11px] text-slate-300 dark:text-slate-500">已添加</span>}
                      </td>
                      <td className="w-16 px-2 py-1.5 text-slate-500 dark:text-slate-400">{c.term}</td>
                      <td className="w-20 px-2 py-1.5 text-slate-500 dark:text-slate-400">{c.type}</td>
                      <td className="w-16 px-2 py-1.5 text-slate-500 dark:text-slate-400">{c.score}</td>
                      <td className="w-20 px-2 py-1.5 text-slate-500 dark:text-slate-400">{c.difficulty}</td>
                      <td className="w-24 truncate px-2 py-1.5 text-slate-500 dark:text-slate-400">{c.textbook}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </Modal>
  );
}
