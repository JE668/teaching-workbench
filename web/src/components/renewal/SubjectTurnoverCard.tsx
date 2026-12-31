import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { BoardFoot } from './CaliberStrip';
import { cn } from '../../lib/utils';
import type { SubjectTurnover } from '../../lib/renewal';

/**
 * 科目周转：同一个「本月课消 ÷ 剩余课时」换到科目维度，回答「课时压在哪个科目里」。
 * 口径全部由服务端 subjectTurnover.ts 决定：剩余/停课课时取余额快照，课消取本月，剩余为 0 或没有课消数据时留空。
 */

export function turnoverTone(rate: number | null): string {
  if (rate == null) return 'text-slate-500 dark:text-slate-400';
  if (rate < 5) return 'text-red-600 dark:text-red-400';
  if (rate < 10) return 'text-amber-600 dark:text-amber-400';
  return 'text-emerald-600 dark:text-emerald-400';
}

function hours(value: number): string {
  return value.toFixed(1) + 'h';
}

export default function SubjectTurnoverCard({ reportId }: { reportId: number }) {
  const [data, setData] = useState<SubjectTurnover | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const reply = await api.get<SubjectTurnover>('/renewal/analytics/subject-turnover?reportId=' + reportId);
      setData(reply);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '科目周转读取失败');
    } finally {
      setLoading(false);
    }
  }, [reportId]);

  useEffect(() => {
    void load();
  }, [load]);

  // 后端换了响应形状时宁可当空名单，也不要因为少了字段整页崩掉
  const rows = Array.isArray(data?.rows) ? data.rows.filter((row) => typeof row?.remainingHours === 'number') : [];
  const totals = rows.length > 0 ? data?.totals : null;

  return (
    <Card>
      <CardHeader
        title="科目周转：课时压在哪个科目里"
        description="本月课消 ÷ 该科剩余课时；停课课时是该科停着的那部分，仍在剩余课时里"
      />
      <CardBody className="p-0">
        {error && (
          <div
            className="mx-5 mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-200"
            role="alert"
          >
            科目周转没读到：{error}
          </div>
        )}
        {!loading && rows.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            这个批次还没有科目余额快照，科目周转算不出来。
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm table-enhance" aria-label="科目周转">
              <thead>
                <tr className="border-b border-slate-100 text-left text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-500">
                  <th className="px-5 py-2 font-medium">科目</th>
                  <th className="px-3 py-2 font-medium">科组</th>
                  <th className="px-3 py-2 text-right font-medium">在册学生</th>
                  <th className="px-3 py-2 text-right font-medium">剩余课时</th>
                  <th className="px-3 py-2 text-right font-medium">停课课时</th>
                  <th className="px-3 py-2 text-right font-medium">本月课消</th>
                  <th className="px-3 py-2 text-right font-medium">课消学生</th>
                  <th className="px-3 py-2 text-right font-medium">周转率</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.subject} className="border-b border-slate-50 last:border-0 dark:border-slate-800/60">
                    <td className="px-5 py-2 font-medium text-slate-700 dark:text-slate-200">{row.subject}</td>
                    <td className="px-3 py-2 text-slate-500 dark:text-slate-400">{row.group}</td>
                    <td className="px-3 py-2 text-right text-slate-600 dark:text-slate-300">{row.students}</td>
                    <td className="px-3 py-2 text-right text-slate-700 dark:text-slate-200">
                      {hours(row.remainingHours)}
                    </td>
                    <td
                      className={cn(
                        'px-3 py-2 text-right',
                        row.pausedHours > 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-300 dark:text-slate-600',
                      )}
                    >
                      {row.pausedHours > 0 ? hours(row.pausedHours) : '—'}
                    </td>
                    <td className="px-3 py-2 text-right text-slate-600 dark:text-slate-300">
                      {row.consumeHours > 0 ? hours(row.consumeHours) : '—'}
                    </td>
                    <td className="px-3 py-2 text-right text-slate-600 dark:text-slate-300">
                      {row.consumeStudents || '—'}
                    </td>
                    <td className={cn('px-3 py-2 text-right font-medium', turnoverTone(row.turnoverRate))}>
                      {row.turnoverRate == null ? '—' : row.turnoverRate.toFixed(1) + '%'}
                    </td>
                  </tr>
                ))}
              </tbody>
              {totals && (
                <tfoot>
                  <tr className="border-t border-slate-100 bg-slate-50/60 text-slate-700 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-200">
                    <td className="px-5 py-2 font-medium">合计</td>
                    <td className="px-3 py-2" />
                    <td className="px-3 py-2 text-right">{totals.students}</td>
                    <td className="px-3 py-2 text-right">{hours(totals.remainingHours)}</td>
                    <td className="px-3 py-2 text-right">{totals.pausedHours > 0 ? hours(totals.pausedHours) : '—'}</td>
                    <td className="px-3 py-2 text-right">
                      {totals.consumeHours > 0 ? hours(totals.consumeHours) : '—'}
                    </td>
                    <td className="px-3 py-2 text-right">{totals.consumeStudents || '—'}</td>
                    <td className={cn('px-3 py-2 text-right font-medium', turnoverTone(totals.turnoverRate))}>
                      {totals.turnoverRate == null ? '—' : totals.turnoverRate.toFixed(1) + '%'}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
        <BoardFoot>
          周转率 = 本月课消 ÷ 该科剩余课时，低于 5% 标红、低于 10%
          标琥珀。学生数按科目去重，同一位学生学两科会在两个科目里各算一次，所以合计学生数不等于各行相加。合计只加科目余额行：学生名下没落到科目的课时（例如待开课）不在本表，所以比台账的在册剩余课时少一截；停课课时按科目状态算，比台账的整生停课多——学生还在上别的科目、只有这一科停了，也算停课。
          {data?.meta.note ? ' ' + data.meta.note + '。' : ''}
        </BoardFoot>
      </CardBody>
    </Card>
  );
}
