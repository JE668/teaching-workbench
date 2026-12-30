import { useState } from 'react';
import Modal from '../ui/Modal';
import { clearTeacherAttribute, saveTeacherAttribute, type OpsTeacherIncomeRow } from '../../lib/operations';

const DEPARTMENTS = ['个性化教学部', '班课教学部', '其他'] as const;
const GROUPS = ['数学组', '英语组', '语文组', '物理组', '化学组', '理综组', '文综组', '文科组', '归属待确认', '未归类'];

/** 只维护本系统的展示属性，不写回 BI 的教师岗位、听课或教师营收原表。 */
export default function TeacherAttributeDialog({
  teacher,
  onClose,
  onSaved,
}: {
  teacher: OpsTeacherIncomeRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [department, setDepartment] = useState<string>(
    teacher.businessDepartmentSource === 'manual' ? (teacher.businessDepartment ?? '') : '',
  );
  const [subjectGroup, setSubjectGroup] = useState<string>(teacher.groupSource === 'manual' ? teacher.group : '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const groups = GROUPS.includes(subjectGroup) || !subjectGroup ? GROUPS : [...GROUPS, subjectGroup];
  async function save() {
    setSaving(true);
    setError(null);
    try {
      await saveTeacherAttribute(teacher.teacherId, {
        department: department as '' | (typeof DEPARTMENTS)[number],
        subjectGroup: subjectGroup.trim(),
      });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存老师属性失败');
    } finally {
      setSaving(false);
    }
  }
  async function reset() {
    setSaving(true);
    setError(null);
    try {
      await clearTeacherAttribute(teacher.teacherId);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : '恢复自动归类失败');
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="设置老师属性"
      size="sm"
      description={teacher.teacherName + (teacher.teacherNo ? ' · ' + teacher.teacherNo : '')}
    >
      <div className="space-y-3 text-sm">
        <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          当前 BI 业务线：{teacher.lineName || '未填写'}；岗位/部门：{teacher.department || '未填写'}
          。下方留空时沿用自动归类。
        </p>
        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          业务部门
          <select
            aria-label="业务部门"
            value={department}
            onChange={(event) => setDepartment(event.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
          >
            <option value="">自动（按 BI 业务线）</option>
            {DEPARTMENTS.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          所属科组
          <select
            aria-label="所属科组"
            value={subjectGroup}
            onChange={(event) => setSubjectGroup(event.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
          >
            <option value="">自动（续科明细优先）</option>
            {groups.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        {error && (
          <p
            role="alert"
            className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-500/10 dark:text-rose-300"
          >
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          {(teacher.businessDepartmentSource === 'manual' || teacher.groupSource === 'manual') && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void reset()}
              className="mr-auto text-xs underline text-slate-500 disabled:opacity-50"
            >
              恢复自动归类
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
          >
            {saving ? '保存中…' : '保存属性'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
