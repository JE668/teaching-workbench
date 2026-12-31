import { Fragment, useEffect, useState } from 'react';
import { api } from '../../../api/client';
import { Card, CardBody } from '../../ui/Card';
import Modal from '../../ui/Modal';
import { downloadCsv, type CsvColumn } from '../../../lib/exportCsv';

type Since = 'sep' | 'mar';
interface Allocation {
  teacherKey: string;
  teacherName: string;
  teacherNo: string;
  subjects: string[];
  currentMonthHours: number;
  cumulativeHours: number;
  autumnHours: number;
  winterHours: number;
  autumnShare: number;
  winterShare: number;
  share: number;
  allocatedAmount: number;
  commission: number;
  isSubstitute: boolean;
}
interface CommissionRow {
  studentKey: string;
  studentName: string;
  grade: string;
  manager: string;
  product: string;
  hours: number;
  subject: string;
  subjects: string[];
  eligibleRenewAmount: number;
  allocations: Allocation[];
  unassigned: { reason: string; message: string } | null;
  splitSource: 'default' | 'ratio';
  nonPersonal: boolean;
  autumnTotalHours: number;
  winterTotalHours: number;
}
interface TeacherRow {
  teacherKey: string;
  teacherName: string;
  teacherNo: string;
  students: number;
  allocatedAmount: number;
  commission: number;
}
interface WinterStageConfig {
  stage: string;
  name: string;
  fileId: string;
  sheetId: number;
  docUrl?: string;
  enabled: boolean;
}
export interface TeacherCommissionBoard {
  reportId: number;
  month: string;
  since: Since;
  sinceMonth: string;
  rate: number;
  rows: CommissionRow[];
  teachers: TeacherRow[];
  totals: {
    eligibleRenewAmount: number;
    allocatedAmount: number;
    unassignedAmount: number;
    commission: number;
    students: number;
    assignedStudents: number;
    unassignedStudents: number;
    nonPersonalAmount: number;
  };
  note: string;
}
function yuan(value: number): string {
  return value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' 元';
}
function shareText(value: number): string {
  return (value * 100).toFixed(1) + '%';
}

export function TeacherCommissionCard({ reportId, refreshKey = 0 }: { reportId: number; refreshKey?: number }) {
  const [board, setBoard] = useState<TeacherCommissionBoard | null>(null);
  const [since, setSince] = useState<Since>('sep');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [editing, setEditing] = useState<CommissionRow | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [onlyUnassigned, setOnlyUnassigned] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [stageConfigs, setStageConfigs] = useState<WinterStageConfig[]>([]);
  const [showConfig, setShowConfig] = useState(false);
  const [configMsg, setConfigMsg] = useState<string | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);
  const [configDraft, setConfigDraft] = useState<WinterStageConfig[]>([]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .get<{ board: TeacherCommissionBoard }>(
        '/renewal/analytics/teacher-commission?reportId=' + reportId + '&since=' + since,
      )
      .then((res) => {
        if (alive) setBoard(res.board);
      })
      .catch((err) => {
        if (alive) setError(err instanceof Error ? err.message : '教师提成加载失败');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [reportId, since, refreshKey, retry]);

  function openSplit(row: CommissionRow) {
    setEditing(row);
    setFormError(null);
    setDraft(Object.fromEntries(row.allocations.map((a) => [a.teacherKey, (a.share * 100).toFixed(2)])));
  }
  async function saveSplit() {
    if (!editing || saving) return;
    const weights = editing.allocations.map((a) => ({
      teacherKey: a.teacherKey,
      weight: Number(draft[a.teacherKey] ?? ''),
    }));
    if (weights.some((item) => !Number.isFinite(item.weight) || item.weight < 0)) {
      setFormError('每位老师的比例请填写不低于 0 的数字');
      return;
    }
    if (weights.reduce((sum, item) => sum + item.weight, 0) <= 0) {
      setFormError('比例合计必须大于 0');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const res = await api.post<{ board: TeacherCommissionBoard }>('/renewal/analytics/teacher-commission/split', {
        reportId,
        studentKey: editing.studentKey,
        weights,
        since,
      });
      setBoard(res.board);
      setEditing(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }
  async function resetSplit(row: CommissionRow) {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      await api.delete(
        '/renewal/analytics/teacher-commission/split?reportId=' +
          reportId +
          '&studentKey=' +
          encodeURIComponent(row.studentKey),
      );
      const res = await api.get<{ board: TeacherCommissionBoard }>(
        '/renewal/analytics/teacher-commission?reportId=' + reportId + '&since=' + since,
      );
      setBoard(res.board);
    } catch (err) {
      setError(err instanceof Error ? err.message : '恢复均分失败');
    } finally {
      setSaving(false);
    }
  }
  async function loadConfigs() {
    try {
      const res = await api.get<{ configs: WinterStageConfig[] }>('/renewal/analytics/winter-schedule/config');
      setStageConfigs(res.configs);
      setConfigDraft(res.configs.map((c) => ({ ...c })));
    } catch (err) {
      setConfigMsg(err instanceof Error ? err.message : '读取阶段配置失败');
    }
  }
  function openConfig() {
    setShowConfig(true);
    setConfigMsg(null);
    void loadConfigs();
  }
  async function saveConfigs() {
    if (savingConfig) return;
    setSavingConfig(true);
    setConfigMsg(null);
    try {
      const res = await api.put<{ configs: WinterStageConfig[] }>('/renewal/analytics/winter-schedule/config', {
        configs: configDraft,
      });
      setStageConfigs(res.configs);
      setConfigDraft(res.configs.map((c) => ({ ...c })));
      setConfigMsg('配置已保存');
      setRetry((v) => v + 1);
    } catch (err) {
      setConfigMsg(err instanceof Error ? err.message : '保存配置失败');
    } finally {
      setSavingConfig(false);
    }
  }
  async function syncWinter() {
    if (syncing) return;
    setSyncing(true);
    setSyncMsg(null);
    try {
      const stages = stageConfigs.length > 0 ? stageConfigs.filter((c) => c.enabled) : [];
      const targets = stages.length > 0 ? stages : [{ stage: 'winter', name: '寒假课表' }];
      const results: string[] = [];
      for (const s of targets) {
        const res = await api.post<{
          status: string;
          rows: number;
          teachers: number;
          students: number;
          message: string;
        }>('/renewal/analytics/winter-schedule/sync', { stage: s.stage });
        if (res.status === 'succeeded') {
          results.push(res.message || s.name + ' 同步成功');
        } else {
          results.push((res.message ?? res.status) || s.name + ' 同步失败');
        }
      }
      setSyncMsg(results.join('；'));
      setRetry((v) => v + 1);
    } catch (err) {
      setSyncMsg(err instanceof Error ? err.message : '同步失败，请检查本机 kdocs-cli 认证');
    } finally {
      setSyncing(false);
    }
  }
  const rows = board ? board.rows.filter((row) => !onlyUnassigned || row.allocations.length === 0) : [];
  const totalDraft = editing
    ? editing.allocations.reduce((sum, a) => {
        const value = Number(draft[a.teacherKey] ?? '');
        return sum + (Number.isFinite(value) && value > 0 ? value : 0);
      }, 0)
    : 0;

  /** 导出：按续费合同拆解的学生分配明细 */
  function exportContracts() {
    if (!board) return;
    const contractRows: Array<CommissionRow & { teacherText: string; shareText: string; commissionText: string }> = [];
    for (const row of rows) {
      if (row.allocations.length === 0) {
        contractRows.push({
          ...row,
          teacherText: row.unassigned?.message ?? '未分配',
          shareText: '',
          commissionText: '',
        });
      } else {
        for (const a of row.allocations) {
          contractRows.push({
            ...row,
            teacherText: a.teacherName + (a.teacherNo ? '（' + a.teacherNo + '）' : ''),
            shareText: shareText(a.share),
            commissionText: a.commission.toLocaleString('zh-CN', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            }),
          });
        }
      }
    }
    const columns: CsvColumn<(typeof contractRows)[number]>[] = [
      { label: '学生', value: (r) => r.studentName },
      { label: '年级', value: (r) => r.grade },
      { label: '学管', value: (r) => r.manager },
      { label: '续费产品', value: (r) => r.product },
      { label: '剩余课时参考', value: (r) => r.hours },
      { label: '科目', value: (r) => r.subjects.join('、') },
      { label: '合同续费金额', value: (r) => r.eligibleRenewAmount },
      { label: '现收款(BOSS未提供)', value: () => '—' },
      { label: '尾款未收(BOSS未提供)', value: () => '—' },
      { label: '上课老师', value: (r) => r.teacherText },
      { label: '分配比例', value: (r) => r.shareText },
      { label: '老师提成', value: (r) => r.commissionText },
    ];
    downloadCsv('教师续费提成-按合同-' + board.month, columns, contractRows);
  }

  /** 导出：老师本月提成汇总 */
  function exportTeachers() {
    if (!board) return;
    const columns: CsvColumn<TeacherRow>[] = [
      { label: '老师', value: (t) => t.teacherName },
      { label: '工号', value: (t) => t.teacherNo },
      { label: '关联学生', value: (t) => t.students },
      { label: '分配业绩', value: (t) => t.allocatedAmount },
      { label: '续费提成', value: (t) => t.commission },
    ];
    downloadCsv('教师续费提成-汇总-' + board.month, columns, board.teachers);
  }

  return (
    <Card>
      <CardBody>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">教师续费提成</h3>
            <p className="mt-1 text-xs text-slate-500">
              BOSS 个人续费合同业绩 · 按本月实际授课老师分配 · 提成参考比例 {board?.rate ?? 2}%
            </p>
          </div>
          <div className="flex items-center gap-2">
            {syncMsg && <span className="text-xs text-slate-500">{syncMsg}</span>}
            <button
              type="button"
              onClick={syncWinter}
              disabled={syncing}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {syncing ? '同步中…' : '同步课表'}
            </button>
            <button
              type="button"
              onClick={openConfig}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              管理配置
            </button>
            <div
              role="group"
              aria-label="累计课时起算月份"
              className="flex overflow-hidden rounded-lg border border-slate-200 text-xs dark:border-slate-700"
            >
              {(['sep', 'mar'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={since === value}
                  onClick={() => setSince(value)}
                  className={
                    'px-3 py-1.5 ' +
                    (since === value
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800')
                  }
                >
                  {value === 'sep' ? '9 月起累计' : '3 月起累计'}
                </button>
              ))}
            </div>
          </div>
        </div>
        {board && !loading && !error && (
          <>
            <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-900">
                <div className="text-[11px] text-slate-500">可分配续费业绩</div>
                <div className="mt-1 text-base font-semibold tabular-nums">
                  {yuan(board.totals.eligibleRenewAmount)}
                </div>
                <div className="mt-1 text-[11px] text-slate-500">{board.totals.students} 名学生</div>
              </div>
              <div className="rounded-xl bg-indigo-50 p-3 dark:bg-indigo-950/40">
                <div className="text-[11px] text-indigo-600">已分配到老师</div>
                <div className="mt-1 text-base font-semibold tabular-nums text-indigo-800 dark:text-indigo-200">
                  {yuan(board.totals.allocatedAmount)}
                </div>
                <div className="mt-1 text-[11px] text-indigo-500">默认按老师均分</div>
              </div>
              <div className="rounded-xl bg-amber-50 p-3 dark:bg-amber-950/30">
                <div className="text-[11px] text-amber-700">待人工核对</div>
                <div className="mt-1 text-base font-semibold tabular-nums text-amber-800 dark:text-amber-200">
                  {yuan(board.totals.unassignedAmount)}
                </div>
                <div className="mt-1 text-[11px] text-amber-600">{board.totals.unassignedStudents} 名学生未匹配</div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  非个性化合同（不参与分配）：{yuan(board.totals.nonPersonalAmount)}
                </div>
              </div>
              <div className="rounded-xl bg-emerald-50 p-3 dark:bg-emerald-950/30">
                <div className="text-[11px] text-emerald-700">教师续费提成合计</div>
                <div className="mt-1 text-base font-semibold tabular-nums text-emerald-800 dark:text-emerald-200">
                  {yuan(board.totals.commission)}
                </div>
                <div className="mt-1 text-[11px] text-emerald-600">{board.sinceMonth} 起累计课时</div>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-base font-semibold text-slate-800 dark:text-slate-100">
                {board.month} · 学生分配明细
              </h4>
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={onlyUnassigned}
                    onChange={(event) => setOnlyUnassigned(event.target.checked)}
                  />
                  只看待人工核对
                </label>
                <button
                  type="button"
                  onClick={exportContracts}
                  className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  导出合同明细
                </button>
              </div>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              教师按<b>当月实际正课时</b>匹配，累计课时从 {board.sinceMonth} 至 {board.month}
              ；多老师默认均分，可按权重调整。
              {board.since === 'sep' ? '3–8 月记录不参与 9 月方案。' : '方案可切到 9 月。'}
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[1120px] text-left text-xs" aria-label="学生续费分配明细">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-700">
                    <th className="py-2 pr-3">学生 / 产品</th>
                    <th className="py-2 pr-3">学管</th>
                    <th className="py-2 pr-3 text-right">合同续费</th>
                    <th className="py-2 pr-3 text-right">课时参考</th>
                    <th className="py-2 pr-3">科目</th>
                    <th className="py-2 pr-3">上课老师</th>
                    <th className="py-2 pr-3 text-right">本月 / 累计课时</th>
                    <th className="py-2 pr-3 text-right">比例</th>
                    <th className="py-2 pr-3 text-right">分配业绩</th>
                    <th className="py-2 pr-3 text-right">提成 2%</th>
                    <th className="py-2">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {(() => {
                    // 按「学生&合同」分组：后端已按科目拆行，这里把同合同多科目行聚合成组
                    const groups: Array<{
                      key: string;
                      name: string;
                      grade: string;
                      manager: string;
                      product: string;
                      hours: number;
                      total: number;
                      rows: typeof rows;
                    }> = [];
                    const byKey = new Map<string, (typeof rows)[number][]>();
                    for (const row of rows) {
                      const key = row.grade + '\u001f' + row.studentName + '\u001f' + row.product;
                      const arr = byKey.get(key) ?? [];
                      arr.push(row);
                      byKey.set(key, arr);
                    }
                    for (const [key, arr] of byKey) {
                      groups.push({
                        key,
                        name: arr[0].studentName,
                        grade: arr[0].grade,
                        manager: arr[0].manager,
                        product: arr[0].product,
                        hours: arr[0].hours,
                        total: arr.reduce((s, r) => s + r.eligibleRenewAmount, 0),
                        rows: arr,
                      });
                    }
                    return groups.map((group) => {
                      const assignedSubjects = group.rows.filter((r) => r.allocations.length > 0);
                      const missingRows = group.rows.filter((r) => r.allocations.length === 0);
                      const teacherCount = new Set(
                        assignedSubjects.flatMap((r) => r.allocations.map((a) => a.teacherKey)),
                      ).size;
                      return (
                        <Fragment key={group.key}>
                          {/* 合同主行：学生 & 合同概览 */}
                          <tr className="border-b border-slate-200 bg-slate-50/60 dark:border-slate-700 dark:bg-slate-900/40">
                            <td className="py-2.5 pr-3" colSpan={2}>
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                <span className="font-medium text-slate-800 dark:text-slate-100">{group.name}</span>
                                <span className="text-[11px] text-slate-500">{group.grade || '年级未填'}</span>
                                <span className="rounded bg-brand-50 px-1 py-0.5 text-[11px] font-medium text-brand-700 dark:bg-brand-900/30 dark:text-brand-300">
                                  {group.product}
                                </span>
                                <span className="text-[11px] text-slate-500">学管：{group.manager || '—'}</span>
                              </div>
                            </td>
                            <td className="py-2.5 pr-3 text-right font-medium tabular-nums">{yuan(group.total)}</td>
                            <td className="py-2.5 pr-3 text-right tabular-nums text-slate-600 dark:text-slate-300">
                              {group.hours > 0 ? group.hours + ' h' : '—'}
                            </td>
                            <td className="py-2.5 pr-3" colSpan={7}>
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                                <span>
                                  {group.rows.length} 个科目 · {assignedSubjects.length} 个已分配
                                  {teacherCount > 0 ? ' · ' + teacherCount + ' 位老师' : ''}
                                </span>
                                {missingRows.length > 0 && (
                                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
                                    {missingRows.length} 个科目待人工核对
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>
                          {/* 学科子行：每科目一行 */}
                          {group.rows.map((row) => {
                            const missing = row.allocations.length === 0;
                            return (
                              <tr
                                key={row.studentKey}
                                className="border-b border-slate-100 align-top dark:border-slate-800"
                              >
                                <td className="py-2 pr-3" colSpan={4} />
                                <td className="py-2 pr-3">
                                  <span className="font-medium text-slate-700 dark:text-slate-200">
                                    {row.subject || '—'}
                                  </span>
                                </td>
                                {missing ? (
                                  <td colSpan={5} className="py-2 pr-3 text-amber-700 dark:text-amber-300">
                                    <span className="mr-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[11px]">
                                      未分配
                                    </span>
                                    {row.unassigned?.message ?? '暂无归属老师'}
                                    <span className="ml-1.5 text-[11px] text-amber-600/80">
                                      {yuan(row.eligibleRenewAmount)}
                                      {group.total > 0
                                        ? '（占合同 ' + shareText(row.eligibleRenewAmount / group.total) + '）'
                                        : ''}
                                    </span>
                                  </td>
                                ) : (
                                  <>
                                    <td className="py-2 pr-3">
                                      {row.allocations.map((a) => (
                                        <div key={a.teacherKey}>
                                          {a.teacherName}
                                          {a.teacherNo ? '（' + a.teacherNo + '）' : ''}
                                          {a.isSubstitute ? (
                                            <span className="ml-1 rounded bg-violet-100 px-1 py-0.5 text-[10px] font-medium text-violet-700 dark:bg-violet-900/40 dark:text-violet-300">
                                              代课
                                            </span>
                                          ) : (
                                            <span className="ml-1 text-[10px] text-slate-400">
                                              秋{Math.round(a.autumnShare * 100)}%·寒{Math.round(a.winterShare * 100)}%
                                            </span>
                                          )}
                                        </div>
                                      ))}
                                    </td>
                                    <td className="py-2 pr-3 text-right tabular-nums">
                                      {row.allocations.map((a) => (
                                        <div key={a.teacherKey}>
                                          {a.currentMonthHours} / {a.cumulativeHours} h
                                          <span className="text-[10px] text-slate-400">
                                            秋{a.autumnHours}h·寒{a.winterHours}h
                                          </span>
                                        </div>
                                      ))}
                                    </td>
                                    <td className="py-2 pr-3 text-right tabular-nums">
                                      <div className="font-medium">
                                        {group.total > 0 ? shareText(row.eligibleRenewAmount / group.total) : '—'}
                                      </div>
                                      {row.allocations.length > 1 && (
                                        <div className="text-[10px] text-slate-400">
                                          {row.allocations
                                            .map((a) => a.teacherName.replace(/（.*/, '') + ' ' + shareText(a.share))
                                            .join(' · ')}
                                        </div>
                                      )}
                                    </td>
                                    <td className="py-2 pr-3 text-right tabular-nums">
                                      {row.allocations.map((a) => (
                                        <div key={a.teacherKey}>{yuan(a.allocatedAmount)}</div>
                                      ))}
                                    </td>
                                    <td className="py-2 pr-3 text-right tabular-nums">
                                      {row.allocations.map((a) => (
                                        <div key={a.teacherKey}>{yuan(a.commission)}</div>
                                      ))}
                                    </td>
                                  </>
                                )}
                                <td className="py-2">
                                  {row.allocations.length > 0 && (
                                    <div className="flex flex-wrap gap-1">
                                      <button
                                        type="button"
                                        onClick={() => openSplit(row)}
                                        className="rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                                      >
                                        {row.splitSource === 'ratio' ? '修改比例' : '调整比例'}
                                      </button>
                                      {row.splitSource === 'ratio' && (
                                        <button
                                          type="button"
                                          disabled={saving}
                                          onClick={() => {
                                            void resetSplit(row);
                                          }}
                                          className="rounded px-2 py-1 text-[11px] text-slate-500 hover:bg-slate-50 disabled:opacity-50"
                                        >
                                          恢复均分
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </Fragment>
                      );
                    });
                  })()}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={11} className="py-8 text-center text-slate-500">
                        {board.rows.length === 0
                          ? '本月没有符合条件的 BOSS 非电子个人续费业绩'
                          : '本月没有待人工核对的记录'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {onlyUnassigned && rows.length === 0 && (
              <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
                本月所有可分配续费业绩均已匹配到上课老师。
              </p>
            )}
            <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-base font-semibold text-slate-800 dark:text-slate-100">老师本月提成汇总</h4>
              <button
                type="button"
                onClick={exportTeachers}
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                导出老师汇总
              </button>
            </div>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[620px] text-left text-xs" aria-label="老师续费提成汇总">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-700">
                    <th className="py-2 pr-3">老师</th>
                    <th className="py-2 pr-3">工号</th>
                    <th className="py-2 pr-3 text-right">关联学生</th>
                    <th className="py-2 pr-3 text-right">分配业绩</th>
                    <th className="py-2 pr-3 text-right">续费提成</th>
                  </tr>
                </thead>
                <tbody>
                  {board.teachers.map((t) => (
                    <tr key={t.teacherKey} className="border-b border-slate-100 dark:border-slate-800">
                      <td className="py-2.5 pr-3">{t.teacherName}</td>
                      <td className="py-2.5 pr-3">{t.teacherNo || '—'}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{t.students}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{yuan(t.allocatedAmount)}</td>
                      <td className="py-2.5 pr-3 text-right font-medium tabular-nums text-emerald-700 dark:text-emerald-300">
                        {yuan(t.commission)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {board.teachers.length === 0 && (
              <p className="mt-2 text-xs text-slate-500">还没有匹配到有当月个性化课时的老师。</p>
            )}
            <p className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-500 dark:bg-slate-900">
              {board.note}
            </p>
          </>
        )}
        {loading && !board && <p className="py-8 text-center text-xs text-slate-500">正在计算老师课时与续费提成…</p>}
        {error && (
          <div
            role="alert"
            className="mt-3 flex items-center justify-between gap-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700"
          >
            <span>{error}</span>
            <button type="button" onClick={() => setRetry((previous) => previous + 1)} className="underline">
              重新取数
            </button>
          </div>
        )}
      </CardBody>
      <Modal
        open={editing !== null}
        onClose={() => {
          if (!saving) setEditing(null);
        }}
        size="md"
        title={editing ? '调整续费提成比例 · ' + editing.studentName : '调整比例'}
        description="填权重即可（不必相加为 100），保存时自动换算为比例；合计百分比需大于 0。"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => setEditing(null)}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                void saveSplit();
              }}
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs text-white disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
            >
              {saving ? '保存中…' : '保存比例'}
            </button>
          </div>
        }
      >
        {editing && (
          <div className="space-y-3">
            <div className="text-xs text-slate-500">可分配续费业绩：{yuan(editing.eligibleRenewAmount)}</div>
            {editing.allocations.map((a) => (
              <label key={a.teacherKey} className="flex items-center justify-between gap-3 text-xs">
                <span>
                  {a.teacherName}{' '}
                  <span className="text-slate-500">
                    · 本月 {a.currentMonthHours}h · 累计 {a.cumulativeHours}h
                  </span>
                </span>
                <span className="flex items-center gap-1">
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    aria-label={a.teacherName + ' 权重'}
                    value={draft[a.teacherKey] ?? ''}
                    onChange={(event) => setDraft((previous) => ({ ...previous, [a.teacherKey]: event.target.value }))}
                    className="w-24 rounded-lg border border-slate-200 px-2 py-1 text-right tabular-nums dark:border-slate-700 dark:bg-slate-900"
                  />
                  %
                </span>
              </label>
            ))}
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500 dark:bg-slate-900">
              权重合计 {totalDraft}；
              {editing.allocations
                .map((a) => {
                  const value = Number(draft[a.teacherKey] ?? '');
                  return (
                    a.teacherName +
                    ' ' +
                    (totalDraft > 0 && Number.isFinite(value) && value > 0
                      ? ((value / totalDraft) * 100).toFixed(1) + '%'
                      : '0.0%')
                  );
                })
                .join(' · ')}
            </div>
            {formError && (
              <p role="alert" className="text-xs text-rose-600">
                {formError}
              </p>
            )}
          </div>
        )}
      </Modal>
      <Modal open={showConfig} onClose={() => setShowConfig(false)} title="课表阶段配置">
        <div className="space-y-3">
          <p className="text-xs text-slate-500">
            每个阶段对应一张金山课表。同步时按启用阶段逐一拉取并写入 winter_schedule（仅替换该阶段）。
          </p>
          <div className="space-y-2">
            {configDraft.map((cfg, i) => (
              <div key={cfg.stage} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="text-xs text-slate-600 dark:text-slate-300">
                    阶段标识
                    <input
                      type="text"
                      value={cfg.stage}
                      onChange={(e) => {
                        const next = configDraft.map((c, j) => (j === i ? { ...c, stage: e.target.value } : c));
                        setConfigDraft(next);
                      }}
                      className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1 text-sm dark:border-slate-600 dark:bg-slate-900"
                    />
                  </label>
                  <label className="text-xs text-slate-600 dark:text-slate-300">
                    名称
                    <input
                      type="text"
                      value={cfg.name}
                      onChange={(e) => {
                        const next = configDraft.map((c, j) => (j === i ? { ...c, name: e.target.value } : c));
                        setConfigDraft(next);
                      }}
                      className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1 text-sm dark:border-slate-600 dark:bg-slate-900"
                    />
                  </label>
                  <label className="text-xs text-slate-600 dark:text-slate-300">
                    file_id
                    <input
                      type="text"
                      value={cfg.fileId}
                      onChange={(e) => {
                        const next = configDraft.map((c, j) => (j === i ? { ...c, fileId: e.target.value } : c));
                        setConfigDraft(next);
                      }}
                      className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1 text-sm dark:border-slate-600 dark:bg-slate-900"
                    />
                  </label>
                  <label className="text-xs text-slate-600 dark:text-slate-300">
                    sheet_id
                    <input
                      type="number"
                      value={cfg.sheetId}
                      onChange={(e) => {
                        const next = configDraft.map((c, j) =>
                          j === i ? { ...c, sheetId: Number(e.target.value) } : c,
                        );
                        setConfigDraft(next);
                      }}
                      className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1 text-sm dark:border-slate-600 dark:bg-slate-900"
                    />
                  </label>
                  <label className="text-xs text-slate-600 dark:text-slate-300 sm:col-span-2">
                    文档链接
                    <input
                      type="text"
                      value={cfg.docUrl ?? ''}
                      onChange={(e) => {
                        const next = configDraft.map((c, j) => (j === i ? { ...c, docUrl: e.target.value } : c));
                        setConfigDraft(next);
                      }}
                      className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1 text-sm dark:border-slate-600 dark:bg-slate-900"
                    />
                  </label>
                </div>
                <label className="mt-2 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={cfg.enabled}
                    onChange={(e) => {
                      const next = configDraft.map((c, j) => (j === i ? { ...c, enabled: e.target.checked } : c));
                      setConfigDraft(next);
                    }}
                  />
                  启用该阶段
                </label>
              </div>
            ))}
          </div>
          {configMsg && <p className="text-xs text-slate-500">{configMsg}</p>}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowConfig(false)}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              关闭
            </button>
            <button
              type="button"
              onClick={() => {
                const next = [...configDraft, { stage: '', name: '', fileId: '', sheetId: 1, enabled: true }];
                setConfigDraft(next);
              }}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              新增阶段
            </button>
            <button
              type="button"
              onClick={() => void saveConfigs()}
              disabled={savingConfig}
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
            >
              {savingConfig ? '保存中…' : '保存配置'}
            </button>
          </div>
        </div>
      </Modal>
    </Card>
  );
}
