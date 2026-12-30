import { useCallback, useState } from 'react';
import { Card, CardBody } from '../ui/Card';
import { cn } from '../../lib/utils';
import { yuanSmall } from '../../lib/money';
import { DrillModal, type Drill } from './DrillModal';
import {
  fetchPlanConsumeRows,
  type OpsPlanConsume,
  type OpsPlanConsumeBucket,
  type OpsPlanConsumeGroup,
} from '../../lib/operations';

/**
 * 本月已辅导：这个月真的上掉的课（BI「个性化辅导科次」，按月实时）。
 *
 * 与上一张「本周排课」是两种东西：那张是排课计划（含还没上的），这张是已发生的课消。
 * 报表原始粒度是「学生 × 科目 × 老师」，所以老师维度是真值，不是推算；
 * 学管守着学生，科目是课的内容，三个角度学管都要看，所以三列都给。
 */

const TEAL = '#0d9488';
const AMBER = '#f59e0b';
const SKY = '#0ea5e9';
const PURPLE = '#8b5cf6';

/** 每列最多显示几行，剩下的点「另 N 位」进去看 */
const VISIBLE = 6;

function h(value: number): string {
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + ' h';
}

/** 课消金额与营业收入同一把尺：两位小数，一万以下回落成元（规则在 lib/money.ts） */
const yuan = yuanSmall;

function Metric({ label, value, hint, accent }: { label: string; value: string; hint?: string; accent: string }) {
  return (
    <div className="rounded-xl border border-slate-200/80 px-3 py-2.5 dark:border-slate-700/60">
      <div className="flex items-center gap-1.5">
        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: accent }} aria-hidden />
        <p className="text-[11px] text-slate-500 dark:text-slate-400">{label}</p>
      </div>
      <p className="mt-1 text-base font-semibold tabular-nums text-slate-900 dark:text-slate-50">{value}</p>
      {hint && <p className="mt-0.5 text-[11px] leading-3 text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
}

export default function ConsumeBlock({ reportId, consume }: { reportId: number; consume: OpsPlanConsume }) {
  const [drill, setDrill] = useState<Drill | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const open = useCallback(
    async (group: OpsPlanConsumeGroup, key: string | null, title: string) => {
      setBusy(group + ':' + (key ?? 'all'));
      try {
        const { rows, truncated } = await fetchPlanConsumeRows(reportId, group, key);
        setDrill({
          title: title + '（' + consume.month + '）',
          note:
            rows.length +
            ' 行（学生×科目×老师）' +
            (truncated ? '，超过 3000 行只给前 3000 行，请按老师/学管/科目分开导' : '') +
            '；教师课时只算 1对1，1对多 的行留空（BI 明细没有班额，折不出来）',
          headers: ['学生', '学校', '科目', '老师', '老师工号', '学管', '学生课时', '教师课时', '课消金额(元)'],
          rows: rows.map((row) => [
            row.studentName,
            row.school ?? '',
            row.subject ?? '',
            row.teacher ?? '',
            row.teacherNo ?? '',
            row.manager ?? '',
            row.hours,
            row.teacherHours ?? '',
            row.amount,
          ]),
          filename: 'month-consume-' + consume.month + '-' + group + (key ? '-' + key : '') + '.csv',
        });
      } catch (err) {
        setDrill({
          title: '本月辅导明细读取失败',
          note: err instanceof Error ? err.message : '未知错误',
          headers: ['说明'],
          rows: [['稍后再点一次，或先点右上「从 BI 同步」确认会话还在']],
          filename: 'month-consume-error.csv',
        });
      } finally {
        setBusy(null);
      }
    },
    [reportId, consume.month],
  );

  const columns: Array<{
    group: OpsPlanConsumeGroup;
    title: string;
    color: string;
    items: OpsPlanConsumeBucket[];
    empty: string;
  }> = [
    { group: 'teacher', title: '按老师', color: TEAL, items: consume.byTeacher, empty: '本月没有辅导记录' },
    { group: 'manager', title: '按学管', color: SKY, items: consume.byManager, empty: '本月没有辅导记录' },
    { group: 'subject', title: '按科目', color: PURPLE, items: consume.bySubject, empty: '本月没有辅导记录' },
  ];

  return (
    <>
      <Card>
        <CardBody className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">
                本月已辅导（{consume.month.slice(5)} 月）
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                这个月已经上完的课，从 BI「个性化辅导科次」按月实时取；跟上面「本周排课」不是一回事，那个含还没上的
                {consume.snapshot ? '；统计日 ' + consume.snapshot : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void open('all', null, '本月已辅导全部明细')}
              disabled={busy !== null}
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {busy === 'all:all' ? '读取中…' : '明细 / CSV'}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            <Metric
              label="已辅导科次"
              value={consume.courseNum + ' 科次'}
              hint="学生×科目×老师，一行一课"
              accent={PURPLE}
            />
            <Metric label="学生课时" value={h(consume.hours)} hint="学生视角：1对2 一节记 2 h × 2 人" accent={SKY} />
            <Metric
              label="教师课时"
              value={h(consume.teacherHours)}
              hint={
                consume.teacherHoursPendingCourses > 0
                  ? '含 1对1 · 1对多 ' + consume.teacherHoursPendingCourses + ' 科次未折算'
                  : '明细全是 1对1，与学生课时相等'
              }
              accent={AMBER}
            />
            <Metric label="学生" value={consume.students + ' 人'} hint="去重人数" accent={TEAL} />
            <Metric label="课消金额" value={yuan(consume.amount)} hint="实际课消，不是收进来的现金" accent={PURPLE} />
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            {columns.map((column) => {
              const shown = column.items.slice(0, VISIBLE);
              const rest = column.items.length - shown.length;
              return (
                <div
                  key={column.group}
                  className="rounded-xl border border-slate-200/80 px-4 py-3 dark:border-slate-700/60"
                >
                  <div className="flex items-center justify-between">
                    <p className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: column.color }} aria-hidden />
                      {column.title}
                    </p>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      按教师课时 · {column.items.length} 项
                    </span>
                  </div>
                  <ul className="mt-2 space-y-1">
                    {shown.map((item) => {
                      const key = column.group + ':' + item.key;
                      return (
                        <li key={item.key}>
                          <button
                            type="button"
                            onClick={() =>
                              void open(column.group, item.key, column.title.replace('按', '') + ' · ' + item.label)
                            }
                            disabled={busy !== null}
                            title={
                              item.students +
                              ' 人 · 学生课时 ' +
                              h(item.hours) +
                              ' · 教师课时 ' +
                              h(item.teacherHours) +
                              (item.multiCourses > 0
                                ? '（只算 1对1；另有 1对多 ' +
                                  item.multiCourses +
                                  ' 科次 ' +
                                  h(item.multiHours) +
                                  ' 未折算）'
                                : '（全是 1对1）') +
                              ' · ' +
                              yuan(item.amount)
                            }
                            className={cn(
                              '-mx-1 flex w-full items-baseline justify-between gap-2 rounded px-1 py-0.5 text-left text-xs hover:bg-slate-50 disabled:opacity-60 dark:hover:bg-slate-800/60',
                              busy === key && 'opacity-60',
                            )}
                          >
                            <span className="truncate text-slate-600 dark:text-slate-300">{item.label}</span>
                            <span className="shrink-0 tabular-nums text-slate-500 dark:text-slate-400">
                              {item.courseNum} 科次
                              <span className="ml-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                                {h(item.hours)}
                                {item.teacherHours !== item.hours && (
                                  <span className="ml-1 text-amber-600 dark:text-amber-400">
                                    （师 {h(item.teacherHours)}）
                                  </span>
                                )}
                                {' · '}
                                {yuan(item.amount)}
                              </span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                    {shown.length === 0 && <li className="text-xs text-slate-500">{column.empty}</li>}
                    {rest > 0 && (
                      <li>
                        <button
                          type="button"
                          onClick={() => void open('all', null, '本月已辅导全部明细')}
                          disabled={busy !== null}
                          className="mt-1 text-[11px] font-medium text-sky-600 hover:underline disabled:opacity-60 dark:text-sky-400"
                        >
                          另 {rest} 项，看整月明细
                        </button>
                      </li>
                    )}
                  </ul>
                </div>
              );
            })}
          </div>

          <p className="text-[11px] leading-4 text-slate-500 dark:text-slate-400">
            点任意一行看这一组的逐条明细，明细窗口里能导出
            CSV。同一学生在同一科目换过老师会出两行——这是两段课，不是重复。 学生课时是把每个学生上的小时加起来（1对2
            一节 2 小时课算 4 小时）；教师课时是老师实际站在教室里的时间， 这里只算得出 1对1
            的部分——一节课一个学生，两边相等，所以 1对1 的老师课时与学生课时相同。 1对2 / 1对多 的课要按班额折算，而 BI
            这张明细只有 25 列、没有班额也没有教师课时， 所以那部分单独标「未折算」，不拿学生课时除一个猜出来的班额。
            金额是实际课消，不等于收上来的现金。
          </p>
        </CardBody>
      </Card>

      {drill && <DrillModal drill={drill} onClose={() => setDrill(null)} />}
    </>
  );
}
