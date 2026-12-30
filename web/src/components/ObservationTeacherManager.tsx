import { useCallback, useEffect, useState } from 'react';
import { Pencil, Trash2, UserCog } from 'lucide-react';
import { api } from '../api/client';
import Modal from './ui/Modal';
import { Button } from './ui/Button';
import ConfirmDialog from './ui/ConfirmDialog';
import { useToast } from './ui/Toast';

interface ManagedTeacher {
  teacherId: number;
  teacherName: string;
  subject: string | null;
  obsCount: number;
}
interface Props {
  open: boolean;
  onClose: () => void;
  onChanged?: () => void;
}

/** 听评课老师档案管理：改名会同步反映到所有关联记录；已被记录引用的老师保留历史，不能直接删除。 */
export default function ObservationTeacherManager({ open, onClose, onChanged }: Props) {
  const { success, error: toastError } = useToast();
  const deleted = (message: string) => success(message);
  const [teachers, setTeachers] = useState<ManagedTeacher[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ManagedTeacher | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await api.get<{ teachers: ManagedTeacher[] }>('/observations/teacher-stats');
      setTeachers(result.teachers ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载老师列表失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      setEditingId(null);
      void load();
    }
  }, [open, load]);

  const saveName = async (teacher: ManagedTeacher) => {
    const name = draft.trim();
    if (!name) {
      setError('请填写老师姓名');
      return;
    }
    if (name.length > 30) {
      setError('老师姓名最多 30 个字');
      return;
    }
    if (name === teacher.teacherName) {
      setEditingId(null);
      setError('');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await api.patch('/teachers/' + teacher.teacherId, { name });
      setTeachers((rows) =>
        rows.map((row) => (row.teacherId === teacher.teacherId ? { ...row, teacherName: name } : row)),
      );
      setEditingId(null);
      success('老师姓名已改为「' + name + '」，关联的听评课记录同步更新');
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : '修改老师姓名失败');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError('');
    try {
      await api.delete('/teachers/' + deleteTarget.teacherId);
      setTeachers((rows) => rows.filter((row) => row.teacherId !== deleteTarget.teacherId));
      deleted('已删除老师「' + deleteTarget.teacherName + '」');
      setDeleteTarget(null);
      onChanged?.();
    } catch (err) {
      const message = err instanceof Error ? err.message : '删除老师失败';
      setError(message);
      setDeleteTarget(null);
      toastError(message);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        size="md"
        title="管理听评课老师"
        footer={
          <Button variant="outline" onClick={onClose}>
            关闭
          </Button>
        }
      >
        <div className="flex items-start gap-3 rounded-xl bg-brand-50/70 p-3 text-xs leading-5 text-brand-800 dark:bg-brand-900/20 dark:text-brand-200">
          <UserCog className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            姓名写错可直接改名，已关联的听评课记录和历史统计会一起显示新名字。已有听评课记录的档案不能直接删除，避免历史记录丢失老师归属；没有记录的错误档案可以删除。
          </p>
        </div>
        {error && (
          <p
            role="alert"
            className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-900/20 dark:text-red-300"
          >
            {error}
          </p>
        )}
        {loading ? (
          <p className="py-8 text-center text-sm text-slate-500">正在加载老师…</p>
        ) : teachers.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">还没有老师档案</p>
        ) : (
          <ul className="mt-3 max-h-[52vh] divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
            {teachers.map((teacher) => {
              const editing = editingId === teacher.teacherId;
              const used = teacher.obsCount > 0;
              return (
                <li key={teacher.teacherId} className="flex flex-wrap items-center gap-2 px-1 py-3">
                  {editing ? (
                    <input
                      autoFocus
                      aria-label={'新姓名 ' + teacher.teacherName}
                      value={draft}
                      maxLength={30}
                      onChange={(event) => setDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') void saveName(teacher);
                        if (event.key === 'Escape') {
                          setEditingId(null);
                          setError('');
                        }
                      }}
                      className="min-w-0 flex-1 rounded-lg border border-brand-300 bg-white px-2.5 py-1.5 text-sm text-slate-800 outline-none focus:ring-2 focus:ring-brand-200 dark:border-brand-600 dark:bg-slate-900 dark:text-slate-100"
                    />
                  ) : (
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-slate-800 dark:text-slate-100">{teacher.teacherName}</p>
                      <p className="text-[11px] text-slate-500">
                        {teacher.subject || '未填科目'} · {teacher.obsCount} 条听评课
                      </p>
                    </div>
                  )}
                  {editing ? (
                    <>
                      <Button size="sm" loading={saving} onClick={() => void saveName(teacher)}>
                        保存
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={saving}
                        onClick={() => {
                          setEditingId(null);
                          setError('');
                        }}
                      >
                        取消
                      </Button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        aria-label={'修改老师姓名 ' + teacher.teacherName}
                        className="rounded-lg p-2 text-slate-500 hover:bg-brand-50 hover:text-brand-700 dark:hover:bg-brand-900/30"
                        onClick={() => {
                          setEditingId(teacher.teacherId);
                          setDraft(teacher.teacherName);
                          setError('');
                        }}
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={'删除老师 ' + teacher.teacherName}
                        disabled={used}
                        title={
                          used
                            ? '还有 ' + teacher.obsCount + ' 条听评课记录，请改名保留；删除档案前需先处理关联记录'
                            : '删除没有听评课记录的老师档案'
                        }
                        className="rounded-lg p-2 text-slate-500 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-30 dark:hover:bg-red-900/20"
                        onClick={() => setDeleteTarget(teacher)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Modal>
      <ConfirmDialog
        open={!!deleteTarget}
        danger
        title={'删除老师「' + (deleteTarget?.teacherName || '') + '」？'}
        description="仅删除没有听评课记录的老师档案，删除后不可恢复；已有记录的老师请用改名保留历史。"
        confirmText="确认删除"
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </>
  );
}
