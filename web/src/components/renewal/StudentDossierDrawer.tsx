import { useEffect, useState, type ReactNode } from 'react';
import Modal from '../ui/Modal';
import { ACTION_KIND_LABEL } from '../../lib/renewalActionList';
import {
  ACTION_LEDGER_CLOSE_REASON_LABEL,
  ACTION_LEDGER_STATUS_LABEL,
  type ActionLedgerStatus,
} from '../../lib/renewalActionLedger';
import {
  fetchStudentDossier,
  type DossierBlockMeta,
  type DossierBlockStatus,
  type StudentDossier,
} from '../../lib/studentDossier';

interface Props {
  reportId: number | null;
  studentId: string | null;
  studentName?: string;
  date?: string;
  onClose: () => void;
}

const BLOCK_STATUS_LABEL: Record<DossierBlockStatus, string> = {
  ok: '已对齐',
  missing: '该模块尚未同步',
  no_record: '有数据源，但未找到该生记录',
  unlinked: '有线索，未能关联到学生 ID',
};
const BLOCK_TONE: Record<DossierBlockStatus, string> = {
  ok: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300',
  missing: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
  no_record: 'bg-sky-50 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300',
  unlinked: 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
};
const RENEW_LABEL = (value: boolean | null): string => (value === true ? '是' : value === false ? '否' : '未回填');
const ATTEND_LABEL = (value: boolean | null): string => (value === true ? '是' : value === false ? '否' : '未知');
const money = (value: number): string => '¥' + value.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
const num = (value: number | null): string => (value === null ? '—' : String(Math.round(value * 100) / 100));
const dateText = (value: string | null): string => (value ? value.slice(0, 10) : '—');

function Block({
  testId,
  title,
  meta,
  children,
}: {
  testId: string;
  title: string;
  meta: DossierBlockMeta;
  children?: ReactNode;
}) {
  return (
    <section data-testid={testId} className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">{title}</h3>
        <span className={'rounded-full px-2 py-0.5 text-[11px] font-medium ' + BLOCK_TONE[meta.status]}>
          {BLOCK_STATUS_LABEL[meta.status]}
        </span>
      </div>
      <p className="mt-1 text-[11px] text-slate-500">
        来源：{meta.source}
        {meta.cutoff ? ' · 数据截至 ' + meta.cutoff : ''}
        {meta.reason ? ' · ' + meta.reason : ''}
      </p>
      {children && <div className="mt-2">{children}</div>}
    </section>
  );
}

const TH = 'whitespace-nowrap px-2 py-1.5 text-left font-medium';
const TD = 'whitespace-nowrap px-2 py-1.5';

/** 学生维度档案：跨模块只按学生 ID 对齐；不是合同的业绩线索单独标识，缺失数据不补零。 */
export default function StudentDossierDrawer({ reportId, studentId, studentName, date, onClose }: Props) {
  const open = Boolean(reportId && studentId);
  const [data, setData] = useState<StudentDossier | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!reportId || !studentId) {
      setData(null);
      setError('');
      setLoading(false);
      return;
    }
    let cancelled = false;
    setData(null);
    setError('');
    setLoading(true);
    fetchStudentDossier(reportId, studentId, date)
      .then((result) => {
        if (cancelled) return;
        setData(result);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        setError(reason instanceof Error ? reason.message : '读取学生档案失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reportId, studentId, date, reload]);

  const title =
    '学生续费档案' + (data?.identity.name || studentName ? ' · ' + (data?.identity.name || studentName) : '');
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={studentId ? '学生 ID：' + studentId : undefined}
      size="xl"
    >
      <div data-testid="student-dossier" className="space-y-3 text-sm">
        {loading && (
          <p role="status" className="py-8 text-center text-slate-500">
            正在汇总各模块档案…
          </p>
        )}
        {error && !loading && (
          <div role="alert" className="rounded-lg border border-red-200 p-3 text-red-600">
            <p>档案暂未取到：{error}</p>
            <button
              type="button"
              onClick={() => setReload((v) => v + 1)}
              className="mt-2 rounded-lg border border-slate-300 px-3 py-1 text-xs text-slate-600"
            >
              重新读取档案
            </button>
          </div>
        )}
        {data && !loading && (
          <>
            <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600 dark:bg-slate-900/50 dark:text-slate-300">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                {data.identity.name}{' '}
                <span className="ml-1 font-normal text-slate-500">
                  {data.identity.grade || '年级未填'} · 学管 {data.identity.manager || '未填写'}
                </span>
              </p>
              <p className="mt-1">
                {data.report.centerName || '未填写中心'} · 批次月份 {data.report.statMonth || '未填写'} · 评估日{' '}
                {data.date}
              </p>
              <p className="mt-1">
                身份来源：{data.identity.sources.join('、') || '—'}
                。各块按自己的数据源、批次与最新快照展示，缺失不等于零；业绩没有学生
                ID，只列线索，不算作该生已确认合同。
              </p>
            </div>

            <Block testId="dossier-rates" title="续科与续生" meta={data.blocks.rates}>
              {data.blocks.rates.subjectRows.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="text-slate-500">
                      <tr>
                        <th className={TH}>科目</th>
                        <th className={TH}>老师</th>
                        <th className={TH}>本月已续科</th>
                        <th className={TH}>续费小时</th>
                        <th className={TH}>剩余小时</th>
                        <th className={TH}>上月末状态</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.blocks.rates.subjectRows.map((row, index) => (
                        <tr key={row.subject + '-' + index} className="border-t border-slate-100 dark:border-slate-800">
                          <td className={TD}>{row.subject}</td>
                          <td className={TD}>{row.teacher || '—'}</td>
                          <td className={TD}>{RENEW_LABEL(row.renewed)}</td>
                          <td className={TD}>{num(row.renewHours)}</td>
                          <td className={TD}>{num(row.remainingHours)}</td>
                          <td className={TD}>{row.lastMonthStatus || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {data.blocks.rates.student ? (
                <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
                  续生：<strong>{RENEW_LABEL(data.blocks.rates.student.renewed)}</strong>
                  {data.blocks.rates.student.renewTime ? ' · 续费时间 ' + data.blocks.rates.student.renewTime : ''}
                  {data.blocks.rates.student.firstEnrollDate
                    ? ' · 首次报读 ' + data.blocks.rates.student.firstEnrollDate
                    : ''}
                </p>
              ) : (
                <p className="text-xs text-slate-500">本批次未找到该生的续生记录；已展示的续科行不代表续生结果。</p>
              )}
            </Block>

            <Block testId="dossier-balance" title="余额与合同" meta={data.blocks.balance}>
              {data.blocks.balance.status === 'ok' && (
                <>
                  <div className="grid grid-cols-2 gap-2 text-xs md:grid-cols-4">
                    <p>
                      学生总余额（在册表）
                      <strong className="block text-base">{num(data.blocks.balance.totals.registerHours)}h</strong>
                    </p>
                    <p>
                      科目余额合计
                      <strong className="block text-base">{num(data.blocks.balance.totals.subjectHours)}h</strong>
                    </p>
                    <p>
                      未分配课时
                      <strong className="block text-base">{num(data.blocks.balance.totals.unallocatedHours)}h</strong>
                    </p>
                    <p>
                      待开课科目余额
                      <strong className="block text-base">
                        {num(data.blocks.balance.totals.pendingContractHours)}h
                      </strong>
                    </p>
                  </div>
                  <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
                    科目快照 {data.blocks.balance.snapshotDate || '—'} · 在册快照{' '}
                    {data.blocks.balance.registerSnapshotDate || '—'} · 学籍状态{' '}
                    {data.blocks.balance.register?.studentStatus || '—'}
                    {data.blocks.balance.totals.hasUnallocatedContract ? ' · 存在未分配或待开课合同，需人工核对' : ''}
                  </p>
                  {data.blocks.balance.subjectRows.length > 0 && (
                    <div className="mt-2 overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="text-slate-500">
                          <tr>
                            <th className={TH}>科目</th>
                            <th className={TH}>科目状态</th>
                            <th className={TH}>产品</th>
                            <th className={TH}>剩余小时</th>
                            <th className={TH}>变动日期</th>
                          </tr>
                        </thead>
                        <tbody>
                          {data.blocks.balance.subjectRows.map((row, index) => (
                            <tr
                              key={row.subject + '-' + index}
                              className="border-t border-slate-100 dark:border-slate-800"
                            >
                              <td className={TD}>{row.subject}</td>
                              <td className={TD}>{row.subjectStatus || '—'}</td>
                              <td className={TD}>{row.courseProduct || '—'}</td>
                              <td className={TD}>{row.remainingHours}h</td>
                              <td className={TD}>{dateText(row.changeDate)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </Block>

            <Block testId="dossier-plans" title="排课计划" meta={data.blocks.plans}>
              {data.blocks.plans.weeks.map((week) => (
                <div key={week.weekStart} className="mb-2 last:mb-0">
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-200">
                    {week.weekStart} ~ {week.weekEnd || '—'} · 计划 {num(week.plannedHours)}h / {num(week.courseNum)}{' '}
                    课次
                  </p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-slate-500">
                        <tr>
                          <th className={TH}>科目</th>
                          <th className={TH}>老师</th>
                          <th className={TH}>产品</th>
                          <th className={TH}>学生状态</th>
                          <th className={TH}>计划小时</th>
                        </tr>
                      </thead>
                      <tbody>
                        {week.rows.map((row, index) => (
                          <tr
                            key={row.subject + '-' + index}
                            className="border-t border-slate-100 dark:border-slate-800"
                          >
                            <td className={TD}>{row.subject}</td>
                            <td className={TD}>{row.teacher || '—'}</td>
                            <td className={TD}>{row.productType || '—'}</td>
                            <td className={TD}>{row.studentStatus || '—'}</td>
                            <td className={TD}>{num(row.planHours)}h</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </Block>

            <Block testId="dossier-attendance" title="逐节考勤与扣费" meta={data.blocks.attendance}>
              {data.blocks.attendance.status === 'ok' && (
                <>
                  <p className="mb-2 text-xs text-slate-600 dark:text-slate-300">
                    考勤月份 {data.blocks.attendance.statMonth || '—'} · 快照{' '}
                    {data.blocks.attendance.snapshotDate || '—'} · 已扣费合计{' '}
                    <strong>{num(data.blocks.attendance.chargedHours)}h</strong>
                  </p>
                  <div className="max-h-60 overflow-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-slate-500">
                        <tr>
                          <th className={TH}>日期</th>
                          <th className={TH}>科目</th>
                          <th className={TH}>老师</th>
                          <th className={TH}>时长</th>
                          <th className={TH}>出勤</th>
                          <th className={TH}>已扣费</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.blocks.attendance.rows.map((row, index) => (
                          <tr
                            key={(row.courseId || 'course') + '-' + index}
                            className="border-t border-slate-100 dark:border-slate-800"
                          >
                            <td className={TD}>{dateText(row.courseDate)}</td>
                            <td className={TD}>{row.subject || '—'}</td>
                            <td className={TD}>{row.teacherName || '—'}</td>
                            <td className={TD}>{num(row.durationHours)}h</td>
                            <td className={TD}>
                              {row.attendStatus || ATTEND_LABEL(row.attended)}
                              {row.exceptionName ? '（' + row.exceptionName + '）' : ''}
                            </td>
                            <td className={TD}>
                              {row.charged === true ? '已扣费' : row.charged === false ? '未扣费' : '未知'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </Block>

            <Block testId="dossier-deposit" title="预存定金券" meta={data.blocks.deposit}>
              {data.blocks.deposit.fallbackFromReportId !== null && (
                <p className="mb-2 text-xs text-amber-700 dark:text-amber-300">
                  当前批次未存券，以下来自同账号、同月、同中心批次 #{data.blocks.deposit.fallbackFromReportId}{' '}
                  的最近已提交记录。
                </p>
              )}
              {data.blocks.deposit.status === 'ok' && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="text-slate-500">
                      <tr>
                        <th className={TH}>建券日</th>
                        <th className={TH}>面额</th>
                        <th className={TH}>支付</th>
                        <th className={TH}>使用</th>
                        <th className={TH}>建券员工</th>
                        <th className={TH}>意向年级</th>
                        <th className={TH}>备注</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.blocks.deposit.rows.map((row) => (
                        <tr key={row.id} className="border-t border-slate-100 dark:border-slate-800">
                          <td className={TD}>{dateText(row.createdAt)}</td>
                          <td className={TD}>{money(row.amount)}</td>
                          <td className={TD}>{row.payStatus || '—'}</td>
                          <td className={TD}>{row.useStatus || '—'}</td>
                          <td className={TD}>{row.employee || '—'}</td>
                          <td className={TD}>{row.intendedGrade || '—'}</td>
                          <td className={TD}>{row.remark || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Block>

            <Block testId="dossier-performance" title="合同业绩线索（不按姓名认领）" meta={data.blocks.performance}>
              {data.blocks.performance.rows.length > 0 && (
                <>
                  <p className="mb-2 text-xs text-amber-700 dark:text-amber-300">
                    仅同名 + 同年级的候选记录，不是已确认归属；不能把合计直接算作该生续费金额。
                  </p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-slate-500">
                        <tr>
                          <th className={TH}>业绩人员</th>
                          <th className={TH}>合同类型</th>
                          <th className={TH}>产品</th>
                          <th className={TH}>续费金额</th>
                          <th className={TH}>合计</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.blocks.performance.rows.map((row, index) => (
                          <tr key={index} className="border-t border-slate-100 dark:border-slate-800">
                            <td className={TD}>{row.person || '—'}</td>
                            <td className={TD}>{row.contractType || '—'}</td>
                            <td className={TD}>{row.productType || '—'}</td>
                            <td className={TD}>{money(row.renewAmount)}</td>
                            <td className={TD}>{money(row.totalAmount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </Block>

            <Block testId="dossier-actions" title="当前行动与跟进台账" meta={data.blocks.actions}>
              {data.blocks.actions.items.length === 0 && data.blocks.actions.records.length === 0 ? (
                <p className="text-xs text-slate-500">当前评估日没有该生进入今日行动，也没有已登记的跟进记录。</p>
              ) : (
                <>
                  {data.blocks.actions.items.map((item, index) => (
                    <p key={item.key + '-' + index} className="mb-1 text-xs">
                      <strong>{ACTION_KIND_LABEL[item.kind]}</strong>
                      {item.subject ? ' · ' + item.subject : ''}：{item.riskReason}；建议 {item.advice}
                    </p>
                  ))}
                  {data.blocks.actions.records.length > 0 && (
                    <div className="mt-2 overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="text-slate-500">
                          <tr>
                            <th className={TH}>类型</th>
                            <th className={TH}>状态</th>
                            <th className={TH}>负责人</th>
                            <th className={TH}>下次跟进</th>
                            <th className={TH}>备注 / 关闭依据</th>
                          </tr>
                        </thead>
                        <tbody>
                          {data.blocks.actions.records.map((record) => (
                            <tr key={record.actionKey} className="border-t border-slate-100 dark:border-slate-800">
                              <td className={TD}>
                                {record.kind && record.kind in ACTION_KIND_LABEL
                                  ? ACTION_KIND_LABEL[record.kind as keyof typeof ACTION_KIND_LABEL]
                                  : record.kind || '跟进'}
                              </td>
                              <td className={TD}>
                                {ACTION_LEDGER_STATUS_LABEL[record.status as ActionLedgerStatus] || record.status}
                              </td>
                              <td className={TD}>{record.assignee || '—'}</td>
                              <td className={TD}>{dateText(record.nextFollowDate)}</td>
                              <td className="min-w-[180px] px-2 py-1.5">
                                {record.note || '—'}
                                {record.autoClosed && record.closeReason
                                  ? '；自动关闭：' +
                                    (ACTION_LEDGER_CLOSE_REASON_LABEL[record.closeReason] || record.closeReason)
                                  : ''}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </Block>
          </>
        )}
      </div>
    </Modal>
  );
}
