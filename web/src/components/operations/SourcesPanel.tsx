import { useEffect, useState } from 'react';
import { Card, CardBody } from '../ui/Card';
import { cn } from '../../lib/utils';
import {
  fetchOpsSources,
  OPS_BASIS_LABEL,
  type OpsSourcesHealth,
} from '../../lib/operations';

/**
 * 数据来源体检。
 *
 * 「经营总览不完整」这类问题，九成不是算错，而是这张表根本没进库：
 * Excel 没结算到 12 月、BI 还没同步这个月、或者某张表压根不存在。
 * 把 7 张表的行数、覆盖月份、缺失原因摆出来，就不用再猜。
 */

export default function SourcesPanel({ reportId }: { reportId: number | null }) {
  const [data, setData] = useState<OpsSourcesHealth | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (reportId === null) return;
    let alive = true;
    setData(null);
    setError(null);
    fetchOpsSources(reportId)
      .then(next => { if (alive) setData(next); })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : '数据来源体检读取失败');
      });
    return () => { alive = false; };
  }, [reportId]);

  if (reportId === null) return null;

  const empty = data ? data.tables.filter(table => table.rows === 0) : [];
  const summary = data
    ? data.tables.filter(table => table.rows > 0).length + ' / ' + data.tables.length + ' 张表有数据'
    : '正在核对数据来源…';

  return (
    <Card>
      <CardBody className="p-0">
        <div className="flex flex-wrap items-start justify-between gap-3 px-6 pb-2 pt-5">
          <div>
            <h3 id="biz-sources" className="scroll-mt-4 text-base font-semibold text-slate-800 dark:text-slate-100">
              数据来源体检
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {summary}
              {data ? '，这份批次：' + (data.report.statMonth ?? '未知月份') + ' · ' + (data.report.centerName ?? '未知中心') : ''}
            </p>
            {empty.length > 0 && (
              <p className="mt-1 text-[11px] leading-4 text-amber-600 dark:text-amber-400">
                空表：{empty.map(table => table.label).join('、')}
                {' '}—— 上面缺的那些数就是它们没进库，不是算错。
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setOpen(value => !value)}
            aria-expanded={open}
            className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {open ? '收起明细' : '展开明细'}
          </button>
        </div>

        {error && <p className="px-6 pb-4 text-[11px] text-slate-500 dark:text-slate-400">{error}</p>}

        {data && open && (
          <div className="overflow-x-auto px-6 pb-5 pt-1">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="text-[11px] text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-2 font-medium">表</th>
                  <th className="py-2 text-right font-medium">行数</th>
                  <th className="py-2 pl-6 font-medium">覆盖月份</th>
                  <th className="py-2 pl-6 font-medium">说明</th>
                </tr>
              </thead>
              <tbody>
                {data.tables.map(table => (
                  <tr key={table.table} className={cn('border-t border-slate-100 dark:border-slate-800', table.rows === 0 && 'text-slate-500 dark:text-slate-400')}>
                    <td className="py-2 text-slate-700 dark:text-slate-200" title={table.table}>{table.label}</td>
                    <td className="py-2 text-right tabular-nums">{table.rows.toLocaleString('zh-CN')}</td>
                    <td className="py-2 pl-6 text-slate-500 dark:text-slate-400">
                      {table.months.length === 0
                        ? '—'
                        : table.months.length > 4
                          ? table.months[0] + ' ~ ' + table.months[table.months.length - 1] + '（' + table.months.length + ' 个月）'
                          : table.months.join('、')}
                    </td>
                    <td className="py-2 pl-6 text-[11px] text-slate-500 dark:text-slate-400">{table.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {data.months.map(option => (
                <span
                  key={option.month}
                  title={'这个月的数出自：' + option.sources.map(source => OPS_BASIS_LABEL[source]).join(' / ')}
                  className="rounded-full border border-slate-200 px-2 py-0.5 text-[11px] text-slate-600 dark:border-slate-700 dark:text-slate-300"
                >
                  {option.month} · {option.sessions} 节 · {OPS_BASIS_LABEL[option.basis]}
                </span>
              ))}
            </div>
            <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
              同一个月可能有两份数：BI 已辅导是「已经上了多少」（按月实时），Excel 课次流水是「结算了多少」（导出日为止）。
              课时优先用 BI，排课计划与执行率只有 Excel 有 —— 这不是对不上，是两个东西。
            </p>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
