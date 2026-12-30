import { Card, CardBody } from '../ui/Card';
import { BiStat, ColumnAxis, StackedColumns } from '../renewal/bi/BiCharts';
import { downloadCsv, type CsvColumn } from '../../lib/exportCsv';
import type { OpsCapacityDay, OpsCapacityLive } from '../../lib/operations';

const SKY = '#0ea5e9';

function snapshotStamp(value: string | null): string {
  return value ? ' · 快照于 ' + value.slice(0, 16).replace('T', ' ') : '';
}
function hours(value: number): string {
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + 'h';
}
function teachers(value: number): string {
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + ' 位';
}

/** 导出逐日排课计划；区间总计与逐日和可能不一致，因此这里不新增合计行。 */
export const SCHEDULE_CAPACITY_COLUMNS: CsvColumn<OpsCapacityDay>[] = [
  { label: '日期', value: (row) => row.date },
  { label: '已排小时', value: (row) => row.scheduledHours },
  { label: '已排教师', value: (row) => row.scheduledTeachers },
  { label: '师均小时', value: (row) => row.avgTeacherHours },
];

/** 排课产能监控：只展示已排课计划，绝不称作实际课时/课消。 */
export default function ScheduleCapacityCard({ capacity, baseName }: { capacity: OpsCapacityLive; baseName?: string }) {
  const rows = capacity.rows;
  if (rows.length === 0) {
    return (
      <Card>
        <CardBody>
          <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">排课产能监控（已排课计划）</h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            BI 排课产能监控 · 暂无未来 30 天排课计划快照{snapshotStamp(capacity.fetchedAt)}
          </p>
          <p className="py-5 text-center text-sm text-slate-500 dark:text-slate-400">
            排课计划不是实际授课课时；同步经营指标后显示。
          </p>
        </CardBody>
      </Card>
    );
  }
  const labels = rows.map((row) => row.date.slice(5).replace('-', '/'));
  const items = rows.map((row, index) => ({
    label: labels[index],
    segments: [{ label: '已排小时', value: row.scheduledHours, color: SKY }],
  }));
  const range = capacity.rangeFrom && capacity.rangeTo ? capacity.rangeFrom + ' ~ ' + capacity.rangeTo : '未来 31 天';
  return (
    <Card>
      <CardBody>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">排课产能监控（已排课计划）</h3>
            <p className="mt-0.5 max-w-4xl text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              BI 排课产能监控 · 今天起未来 31
              天已排课计划，不是实际授课/课消；越靠后的日期可能尚未排满，区间合计沿用源表总计、不用逐日求和覆盖
              {snapshotStamp(capacity.fetchedAt)}。
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              downloadCsv(
                (baseName ? baseName + '-' : '') + '排课产能-' + (capacity.rangeFrom ?? '未来31天'),
                SCHEDULE_CAPACITY_COLUMNS,
                rows,
              )
            }
            className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            导出排课产能明细
          </button>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <BiStat label="已排课小时" value={hours(capacity.totalHours)} tone="sky" hint={range + ' · 源表区间汇总'} />
          <BiStat
            label="已排课教师"
            value={teachers(capacity.totalTeachers)}
            tone="emerald"
            hint="源表区间已排课教师"
          />
          <BiStat label="师均小时" value={hours(capacity.avgTeacherHours)} tone="violet" hint="源表区间师均小时" />
        </div>
        <div className="mt-5">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            柱高：每日已排课小时；排课计划不是实际授课课时，未排日期保留源表的 0。
          </p>
          <div className="mt-2">
            <StackedColumns
              items={items}
              height={165}
              unit="小时"
              formatValue={(value) =>
                value >= 10000 ? (value / 10000).toFixed(1) + '万' : Math.round(value).toLocaleString('zh-CN')
              }
            />
            <ColumnAxis labels={labels} />
          </div>
        </div>
        <details className="mt-4 rounded-xl border border-slate-100 dark:border-slate-800">
          <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300">
            逐日排课计划明细（{rows.length} 天）
          </summary>
          <div className="max-h-80 overflow-auto border-t border-slate-100 dark:border-slate-800">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-[11px] text-slate-500 dark:bg-slate-900 dark:text-slate-400">
                <tr>
                  <th className="px-3 py-2 font-medium">日期</th>
                  <th className="px-3 py-2 text-right font-medium">已排小时</th>
                  <th className="px-3 py-2 text-right font-medium">已排教师</th>
                  <th className="px-3 py-2 text-right font-medium">师均小时</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={row.date}
                    className="border-t border-slate-100 tabular-nums text-slate-600 dark:border-slate-800 dark:text-slate-300"
                  >
                    <td className="px-3 py-1.5">{row.date}</td>
                    <td className="px-3 py-1.5 text-right font-medium text-slate-700 dark:text-slate-200">
                      {hours(row.scheduledHours)}
                    </td>
                    <td className="px-3 py-1.5 text-right">{teachers(row.scheduledTeachers)}</td>
                    <td className="px-3 py-1.5 text-right">{hours(row.avgTeacherHours)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </CardBody>
    </Card>
  );
}
