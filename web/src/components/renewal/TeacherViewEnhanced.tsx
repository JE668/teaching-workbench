import { useState, useMemo } from 'react';
import { ChevronDown, Users, TrendingUp, Target, AlertCircle } from 'lucide-react';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { cn } from '../../lib/utils';
import { TAB_LABELS, TAB_ORDER, count, pct, rankStyle, GRID_STATUS_META, type TeacherStatRow, type MentorMatrix, type TeacherGradeMatrix, type GroupGradeMatrix, type RateOverview, type MentorMatrixCell, type TeacherGradeMatrixCell, type GroupGradeMatrixCell, type GridStatus } from '../../lib/renewal';
import BarList, { BarListRow } from './BarList';
import StudentGrid from './StudentGrid';
import DimensionChart from './DimensionChart';
import MetricNotes from './MetricNotes';
import Modal from '../../components/ui/Modal';
import { HOUR_BUCKETS, hourBucketCounts } from '../../lib/hourBuckets';
import { rankByRenewalMetric, type RenewalRankingMode } from '../../lib/renewalRanking';

interface Props {
  rows: TeacherStatRow[];
  tab: string;
  setTab: (t: string) => void;
  expanded: Set<string>;
  toggleTeacher: (name: string) => void;
  mentorMatrix?: MentorMatrix;
  teacherGradeMatrix?: TeacherGradeMatrix;
  groupGradeMatrix?: GroupGradeMatrix;
  rateOverview?: RateOverview;
  matrixLoading?: boolean;
}

interface MatrixCellDetailState {
  open: boolean;
  cell: MentorMatrixCell | TeacherGradeMatrixCell | GroupGradeMatrixCell | null;
  type: 'mentor' | 'grade' | 'group';
}

interface Col {
  key: string;
  label: string;
  isRate: boolean;
  get: (r: TeacherStatRow) => number | null;
  sparkline?: boolean;
}

function tabColumns(tab: string): Col[] {
  if (tab === 'stage') {
    return [
      { key: 'enroll_nongrad', label: '非毕业班在读', isRate: false, get: r => r.extra.enroll_nongrad ?? null },
      { key: 'prepaid_nongrad', label: '非毕业班预存', isRate: false, get: r => r.extra.prepaid_nongrad ?? null },
      { key: 'enroll_g9', label: '初三在读', isRate: false, get: r => r.extra.enroll_g9 ?? null },
      { key: 'prepaid_g9', label: '初三预存', isRate: false, get: r => r.extra.prepaid_g9 ?? null },
      { key: 'enroll_g12', label: '高三在读', isRate: false, get: r => r.extra.enroll_g12 ?? null },
      { key: 'prepaid_g12', label: '高三预存', isRate: false, get: r => r.extra.prepaid_g12 ?? null },
      { key: 'prepaidCount', label: '总预存', isRate: false, get: r => r.prepaidCount },
      { key: 'prepaidRate', label: '总预存率', isRate: true, get: r => r.prepaidRate },
    ];
  }
  if (tab === 'hours') {
    return [
      ...HOUR_BUCKETS.flatMap(bucket => [
        { key: `enroll_${bucket.key}`, label: `${bucket.shortLabel}课时在读`, isRate: false, get: (r: TeacherStatRow) => hourBucketCounts(r, bucket).enrolled },
        { key: `prepaid_${bucket.key}`, label: `${bucket.shortLabel}课时预存`, isRate: false, get: (r: TeacherStatRow) => hourBucketCounts(r, bucket).prepaid },
      ]),
      { key: 'prepaidCount', label: '总预存', isRate: false, get: r => r.prepaidCount },
      { key: 'prepaidRate', label: '总预存率', isRate: true, get: r => r.prepaidRate },
    ];
  }
  return [
    { key: 'prepaidCount', label: '预存', isRate: false, get: r => r.prepaidCount },
    { key: 'prepaidRate', label: '预存率', isRate: true, get: r => r.prepaidRate },
  ];
}

function textColorForHex(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const yiq = (r * 299 + g * 587 + b * 114) / 1000;
  return yiq >= 128 ? '#1e293b' : '#f8fafc';
}

const STAGE_RATE_FIELDS = [
  { label: '非毕业班', enrolledKey: 'enroll_nongrad', prepaidKey: 'prepaid_nongrad', barClass: 'bg-blue-500' },
  { label: '初三', enrolledKey: 'enroll_g9', prepaidKey: 'prepaid_g9', barClass: 'bg-violet-500' },
  { label: '高三', enrolledKey: 'enroll_g12', prepaidKey: 'prepaid_g12', barClass: 'bg-emerald-500' },
] as const;

function finiteMetric(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function rankingRuleText(mode: RenewalRankingMode): string {
  return mode === 'pre'
    ? '预存率降序 → 预存人数降序 → 名称升序，空值最后'
    : '续科率降序 → 续科人数降序 → 名称升序，空值最后';
}

function rateBarWidth(value: number | null | undefined): string {
  return (typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0) + '%';
}

function teacherDisplayName(row: TeacherStatRow): string {
  return row.teacherName || '未知教师';
}

function StagePrepaidRates({ rows }: { rows: TeacherStatRow[] }) {
  const stages = STAGE_RATE_FIELDS.map(stage => {
    const enrolled = rows.reduce((sum, row) => sum + finiteMetric(row.extra[stage.enrolledKey]), 0);
    const prepaid = rows.reduce((sum, row) => sum + finiteMetric(row.extra[stage.prepaidKey]), 0);
    return { ...stage, enrolled, prepaid, rate: enrolled > 0 ? (prepaid / enrolled) * 100 : null };
  });

  return (
    <section aria-label="学段预存率" className="rounded-xl border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 p-4 shadow-sm">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">学段预存率</h3>
        <p className="text-xs text-slate-500 dark:text-slate-400">预存人数 ÷ 同学段在读人数（先汇总人数，再计算比例）</p>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        {stages.map(stage => (
          <div key={stage.label} role="group" aria-label={stage.label + '预存率'} className="rounded-lg bg-slate-50/80 p-3 ring-1 ring-slate-100 dark:ring-slate-800">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-medium text-slate-700 dark:text-slate-200">{stage.label}</span>
              <span className="text-lg font-semibold tabular-nums text-slate-800 dark:text-slate-100">
                {stage.rate === null ? '—' : stage.rate.toFixed(1) + '%'}
              </span>
            </div>
            <p className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
              预存 {count(stage.prepaid)} 人 ÷ 在读 {count(stage.enrolled)} 人
            </p>
            {stage.rate === null ? (
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">在读基数为 0，比例不适用</p>
            ) : (
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700" aria-hidden="true">
                <div className={cn('h-full rounded-full', stage.barClass)} style={{ width: Math.max(0, Math.min(100, stage.rate)) + '%' }} />
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function TeacherRow({
  r,
  name,
  open,
  cols,
  colSpan,
  onToggle,
}: {
  r: TeacherStatRow;
  name: string;
  open: boolean;
  cols: Col[];
  colSpan: number;
  onToggle: () => void;
}) {
  const hasStudentDetails = r.students.length > 0;
  const detailsMissing = r.studentCount > r.students.length;
  const detailsOpen = open && hasStudentDetails;

  return (
    <>
      <tr
        className={cn('hover:bg-slate-50/60 dark:hover:bg-slate-900/50 transition-colors whitespace-nowrap', hasStudentDetails && 'cursor-pointer')}
        onClick={hasStudentDetails ? onToggle : undefined}
      >
        <td className="px-4 py-3 font-medium text-slate-700 dark:text-slate-200">
          <div className="flex items-center gap-2">
            <ChevronDown
              className={cn('h-4 w-4 text-slate-500 dark:text-slate-400 transition-transform', detailsOpen && 'rotate-180')}
              aria-hidden="true"
            />
            {name}
          </div>
        </td>
        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{r.subjectGroup || '—'}</td>
        <td className="px-4 py-3 tabular-nums text-slate-700 dark:text-slate-200">{count(r.baseCount)}</td>
        {cols.map(col => (
          <td key={col.key} className="px-4 py-3 tabular-nums text-slate-600 dark:text-slate-300">
            {col.isRate ? pct(col.get(r)) : count(col.get(r))}
          </td>
        ))}
        <td className="px-4 py-3 tabular-nums text-slate-700 dark:text-slate-200 font-medium">{count(r.renewedCount)}</td>
        <td className="px-4 py-3 tabular-nums font-semibold text-slate-700 dark:text-slate-200">{pct(r.renewRate)}</td>
        <td className="px-4 py-3 tabular-nums">
          {r.incentiveGap !== null && r.incentiveGap !== undefined ? (
            <span className={cn('font-medium', r.incentiveGap > 0 ? 'text-amber-600' : 'text-emerald-600')}>
              {count(r.incentiveGap)}
            </span>
          ) : (
            <span className="text-slate-500 dark:text-slate-400">—</span>
          )}
        </td>
        <td className="px-4 py-3" aria-label="学生状态">
          <div className="flex flex-col items-start gap-1">
            {hasStudentDetails ? (
              <button
                type="button"
                aria-expanded={detailsOpen}
                onClick={event => {
                  event.stopPropagation();
                  onToggle();
                }}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-brand-600 transition-colors hover:bg-brand-50 hover:text-brand-700 dark:hover:text-brand-300"
              >
                {detailsOpen ? '收起' : '查看'} {r.students.length} 名学生明细
                <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', detailsOpen && 'rotate-180')} aria-hidden="true" />
              </button>
            ) : !detailsMissing ? (
              <span className="text-xs text-slate-500 dark:text-slate-400">无学生明细</span>
            ) : null}
            {detailsMissing && (
              <span className="inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {hasStudentDetails ? '部分学生明细缺失' : '学生明细缺失'}：统计 {r.studentCount} 人，已返回 {r.students.length} 条
              </span>
            )}
          </div>
        </td>
      </tr>
      {detailsOpen && (
        <tr className="bg-slate-50/30">
          <td colSpan={colSpan} className="px-4 pb-4">
            <div className="ml-10 border-l-2 border-slate-200 dark:border-slate-700/60 pl-4">
              <StudentGrid students={r.students} />
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function MatrixLegend() {
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm" aria-label="学生状态图例">
      {(['renewed', 'prepaid', 'stopped', 'closed', 'grade3', 'normal'] as GridStatus[]).map(s => (
        <span key={s} className="flex items-center gap-1.5">
          <span
            className="w-2.5 h-2.5 rounded-full ring-1 ring-slate-300"
            style={{ backgroundColor: GRID_STATUS_META[s].hex }}
            aria-hidden="true"
          />
          <span className="text-xs text-slate-500 dark:text-slate-400">{GRID_STATUS_META[s].label}</span>
        </span>
      ))}
    </div>
  );
}

function MatrixCellDetail({ cell, type, onClose }: { cell: MentorMatrixCell | TeacherGradeMatrixCell | GroupGradeMatrixCell | null; type: 'mentor' | 'grade' | 'group'; onClose: () => void }) {
  if (!cell) return null;

  const prepaidRate = cell.prepaidRate;
  const renewRate = cell.renewRate;

  const title = type === 'mentor'
    ? (cell as MentorMatrixCell).teacherName + ' × ' + (cell as MentorMatrixCell).managerName
    : type === 'grade'
    ? (cell as TeacherGradeMatrixCell).teacherName + ' × ' + (cell as TeacherGradeMatrixCell).grade
    : (cell as GroupGradeMatrixCell).subjectGroup + ' × ' + (cell as GroupGradeMatrixCell).grade;

  return (
    <Modal open onClose={onClose} title={title} description={cell.studentCount + ' 名学生 · 预存 ' + cell.prepaidCount + ' · 续费 ' + cell.renewedCount} size="md">
      <div className="space-y-4">
        <div className="flex items-center gap-4 text-sm text-slate-500 dark:text-slate-400 flex-wrap">
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-full bg-purple-200" aria-hidden="true"></span>
            <span>预存 {cell.prepaidCount} 人 ({pct(prepaidRate)})</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-full bg-emerald-200" aria-hidden="true"></span>
            <span>续费 {cell.renewedCount} 人 ({pct(renewRate)})</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-full bg-slate-200 dark:bg-slate-700" aria-hidden="true"></span>
            <span>学生总数 {cell.studentCount} 人</span>
          </span>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 overflow-hidden max-h-96 overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-500 dark:text-slate-400 sticky top-0">
              <tr className="border-b border-slate-200 dark:border-slate-700/60">
                <th className="px-3 py-2 text-left font-medium">学生</th>
                <th className="px-3 py-2 text-left font-medium">状态</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {cell.students.map((s, idx) => {
                const meta = GRID_STATUS_META[s.status as GridStatus] ?? GRID_STATUS_META.normal;
                const textColor = textColorForHex(meta.hex);
                return (
                  <tr key={idx} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/50">
                    <td className="px-3 py-2 font-medium text-slate-700 dark:text-slate-200">{s.name}</td>
                    <td className="px-3 py-2">
                      <span
                        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium"
                        style={{ backgroundColor: meta.hex, color: textColor }}
                      >
                        <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: meta.hex }} aria-hidden="true" />
                        {meta.label}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  );
}

export default function TeacherViewEnhanced({
  rows,
  tab,
  setTab,
  expanded,
  toggleTeacher,
  mentorMatrix,
  teacherGradeMatrix,
  groupGradeMatrix,
  rateOverview,
  matrixLoading,
}: Props) {
  const [matrixView, setMatrixView] = useState<'mentor' | 'grade' | 'group'>('mentor');
  const [rateMode, setRateMode] = useState<'pre' | 'renew'>('renew');
  const [cellDetail, setCellDetail] = useState<MatrixCellDetailState>({ open: false, cell: null, type: 'mentor' });

  const openCellDetail = (cell: MentorMatrixCell | TeacherGradeMatrixCell | GroupGradeMatrixCell, type: 'mentor' | 'grade' | 'group') => setCellDetail({ open: true, cell, type });
  const closeCellDetail = () => setCellDetail({ open: false, cell: null, type: 'mentor' });

  const cols = useMemo(() => tabColumns(tab), [tab]);
  const teacherRankingMode: RenewalRankingMode = tab === 'stage' || tab === 'hours'
    ? 'pre'
    : tab === 'mentor'
      ? rateMode
      : 'renew';
  const rankedRows = rankByRenewalMetric(rows, teacherRankingMode, teacherDisplayName);
  const rankedManagers = rateOverview
    ? rankByRenewalMetric(rateOverview.byManager, rateMode, item => item.managerName)
    : [];
  const rankedGroups = rateOverview
    ? rankByRenewalMetric(rateOverview.byGroup, rateMode, item => item.subjectGroup)
    : [];
  const renewedRows = rankedRows.filter(r => r.renewedCount !== undefined || r.renewRate !== undefined);
  const prepaidRows = rankedRows.filter(r => r.prepaidCount !== undefined || r.prepaidRate !== undefined);
  const nonGradRows = rankedRows.filter(r => typeof r.extra?.prepaid_nongrad === 'number');
  const maxRenewed = renewedRows.reduce((m, r) => Math.max(m, finiteMetric(r.renewedCount)), 0);
  const maxPrepaid = prepaidRows.reduce((m, r) => Math.max(m, finiteMetric(r.prepaidCount)), 0);
  const maxNonGrad = nonGradRows.reduce((m, r) => Math.max(m, finiteMetric(r.extra.prepaid_nongrad)), 0);
  const incompleteDetailCount = rows.filter(r => r.studentCount > r.students.length).length;
  const hasGapData = rows.some(r => typeof r.incentiveGap === 'number');
  const gapPositive = rows
    .filter(r => typeof r.incentiveGap === 'number' && r.incentiveGap > 0)
    .sort((a, b) => (b.incentiveGap ?? 0) - (a.incentiveGap ?? 0));

  const renewalRanking: BarListRow[] = renewedRows.slice(0, 10).map((r, i) => ({
    label: teacherDisplayName(r),
    value: count(r.renewedCount),
    rawValue: finiteMetric(r.renewedCount),
    ratio: maxRenewed > 0 ? (finiteMetric(r.renewedCount) / maxRenewed) * 100 : 0,
    hint: '续科率 ' + pct(r.renewRate) + ' · 基数 ' + count(r.baseCount) + ' · 预存 ' + count(r.prepaidCount),
    className: rankStyle(i),
  }));

  // 比率榜的最小基数：1 个学生预存就是 100%，这种行会长期霸榜且没有决策价值。
  // 只影响「比率优先」榜单，绝对人数榜照旧（人数少自然排在后面）。
  const MIN_RATE_BASE = 5;
  const rateEligibleRows = teacherRankingMode === 'pre'
    ? prepaidRows.filter(r => finiteMetric(r.baseCount) >= MIN_RATE_BASE)
    : prepaidRows;
  const prepaidRanking: BarListRow[] = rateEligibleRows.slice(0, 10).map((r, i) => ({
    label: teacherDisplayName(r),
    value: count(r.prepaidCount),
    rawValue: finiteMetric(r.prepaidCount),
    ratio: maxPrepaid > 0 ? (finiteMetric(r.prepaidCount) / maxPrepaid) * 100 : 0,
    hint: '预存率 ' + pct(r.prepaidRate) + ' · 基数 ' + count(r.baseCount),
    className: rankStyle(i),
    color: 'bg-violet-500',
  }));

  const nonGradRanking: BarListRow[] = nonGradRows.slice(0, 10).map((r, i) => ({
    label: teacherDisplayName(r),
    value: count(r.extra.prepaid_nongrad),
    rawValue: finiteMetric(r.extra.prepaid_nongrad),
    ratio: maxNonGrad > 0 ? (finiteMetric(r.extra.prepaid_nongrad) / maxNonGrad) * 100 : 0,
    hint: '非毕业班在读 ' + count(r.extra.enroll_nongrad) + ' · 总预存率 ' + pct(r.prepaidRate),
    className: rankStyle(i),
    color: 'bg-emerald-500',
  }));

  const gapRanking: BarListRow[] = gapPositive.slice(0, 10).map((r, i) => ({
    label: teacherDisplayName(r),
    value: count(r.incentiveGap),
    rawValue: r.incentiveGap ?? 0,
    ratio: 0,
    hint: '基数 ' + count(r.baseCount) + ' · 续科 ' + count(r.renewedCount) + ' · 续科率 ' + pct(r.renewRate),
    className: rankStyle(i),
    color: 'bg-amber-500',
  }));

  const primaryRanking = teacherRankingMode === 'pre'
    ? { key: 'prepaid', title: '预存率优先 TOP 10', rows: prepaidRanking, maxValue: maxPrepaid }
    : { key: 'renewal', title: '续科率优先 TOP 10', rows: renewalRanking, maxValue: maxRenewed };
  const rankingSections = tab === 'stage'
    ? [primaryRanking, { key: 'nongrad', title: '非毕业班预存 TOP 10', rows: nonGradRanking, maxValue: maxNonGrad }]
    : tab === 'incentive' && hasGapData
      ? [primaryRanking, { key: 'gap', title: '激励差额 TOP 10', rows: gapRanking, maxValue: undefined }]
      : [primaryRanking];
  const visibleRankings = rankingSections.filter(section => section.rows.length > 0 || section.key === 'gap');

  if (rows.length === 0) {
    return (
      <Card className="h-full">
        <CardHeader title="教师明细" icon={<Users className="h-5 w-5" />} action={<MatrixLegend />} />
        <CardBody className="py-16">
          <div className="text-center">
            <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center">
              <Users className="w-8 h-8 text-slate-300 dark:text-slate-500" />
            </div>
            <h3 className="text-base font-medium text-slate-600 dark:text-slate-300 mb-1">当前统计表暂无教师明细</h3>
            <p className="text-sm text-slate-500 dark:text-slate-400">接口已成功返回空列表，可切换统计表 tab 或报表批次</p>
          </div>
        </CardBody>
      </Card>
    );
  }

  return (
    <>
      <Card className="h-full">
        <CardHeader
          title="教师明细"
          icon={<Users className="h-5 w-5" />}
          action={
            <div className="flex flex-col items-end gap-3">
              <div role="tablist" aria-label="统计表 tab" className="flex flex-wrap gap-1">
                {TAB_ORDER.map(t => (
                  <button
                    key={t}
                    type="button"
                    role="tab"
                    aria-selected={tab === t}
                    onClick={() => setTab(t)}
                    className={cn(
                      'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                      tab === t ? 'bg-brand-600 text-white shadow-sm' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700',
                    )}
                  >
                    {TAB_LABELS[t] || t}
                  </button>
                ))}
              </div>
              {tab === 'mentor' && (
                <>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-500 dark:text-slate-400">矩阵视图：</span>
                    <div className="flex rounded-lg bg-slate-100 dark:bg-slate-800 p-1" role="radiogroup" aria-label="矩阵维度切换">
                      {(['mentor', 'grade', 'group'] as const).map(view => (
                        <button
                          key={view}
                          type="button"
                          role="radio"
                          aria-checked={matrixView === view}
                          onClick={() => setMatrixView(view)}
                          className={cn(
                            'rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                            matrixView === view
                              ? 'bg-white dark:bg-slate-900 text-brand-600 shadow-sm'
                              : 'text-slate-600 dark:text-slate-300 hover:text-slate-800 dark:hover:text-slate-100',
                          )}
                        >
                          {view === 'mentor' ? '教师×学管' : view === 'grade' ? '教师×年级' : '科组×年级'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <MatrixLegend />
                </>
              )}
            </div>
          }
        />
        <CardBody className="space-y-6 p-4">
          {/* 口径说明紧贴图表上方：先交代「谁除谁」，再看图，总口径与学段口径的落差就不会被读成错误 */}
          <MetricNotes tab={tab} rows={rows} />
          <DimensionChart rows={rows} tab={tab} />
          {tab === 'stage' && <StagePrepaidRates rows={rows} />}

          {/* Rate Panel */}
          {tab === 'mentor' && rateOverview && (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/60 p-4">
              <h3 className="flex items-center gap-2 text-base font-semibold text-slate-700 dark:text-slate-200 mb-3">
                <Target className="h-4 w-4 text-brand-600" />
                续存概览
              </h3>
              <p className="-mt-1 mb-3 text-xs text-slate-500 dark:text-slate-400">排序规则：{rankingRuleText(rateMode)}</p>
              {/* 顶栏 KPI 是教师明细的科次人次，这里是按学生身份去重的人数：同一学生教两科会在顶栏算两次 */}
              <p className="-mt-3 mb-3 text-xs text-slate-500 dark:text-slate-400">人数按学生去重统计（同一学生多个老师只算一次）；顶栏为教师明细的科次人次。</p>
              <div className="grid gap-4 md:grid-cols-3">
                <div className="md:col-span-2">
                  <h4 className="text-base font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-2">学管维度</h4>
                  <div className="space-y-2">
                    {rankedManagers.map(m => (
                      <div key={m.managerName} className="rounded-lg bg-slate-50 dark:bg-slate-900/50 p-3 border border-slate-100 dark:border-slate-700">
                        <div className="flex items-center justify-between text-sm">
                          <span className="font-medium text-slate-700 dark:text-slate-200">{m.managerName}</span>
                          <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
                            <span className="flex items-center gap-1">
                              <span className="w-2 h-2 rounded-full bg-purple-500" aria-hidden="true" />
                              预存 {count(m.prepaidCount)} 人 · {pct(m.prepaidRate)}
                            </span>
                            <span className="flex items-center gap-1">
                              <span className="w-2 h-2 rounded-full bg-emerald-500" aria-hidden="true" />
                              续费 {count(m.renewedCount)} 人 · {pct(m.renewRate)}
                            </span>
                          </div>
                        </div>
                        <div className="mt-2 h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-purple-500 to-emerald-500 rounded-full"
                            style={{ width: rateBarWidth(rateMode === 'pre' ? m.prepaidRate : m.renewRate) }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                <div>
                  <h4 className="text-base font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-2">科组维度</h4>
                  <div className="space-y-2">
                    {rankedGroups.map(g => (
                      <div key={g.subjectGroup} className="rounded-lg bg-slate-50 dark:bg-slate-900/50 p-3 border border-slate-100 dark:border-slate-700">
                        <div className="flex items-center justify-between text-sm">
                          <span className="font-medium text-slate-700 dark:text-slate-200">{g.subjectGroup}</span>
                          <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
                            <span className="flex items-center gap-1">
                              <span className="w-2 h-2 rounded-full bg-purple-500" aria-hidden="true" />
                              预存 {count(g.prepaidCount)} 人 · {pct(g.prepaidRate)}
                            </span>
                            <span className="flex items-center gap-1">
                              <span className="w-2 h-2 rounded-full bg-emerald-500" aria-hidden="true" />
                              续费 {count(g.renewedCount)} 人 · {pct(g.renewRate)}
                            </span>
                          </div>
                        </div>
                        <div className="mt-2 h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-purple-500 to-emerald-500 rounded-full"
                            style={{ width: rateBarWidth(rateMode === 'pre' ? g.prepaidRate : g.renewRate) }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              <div className="mt-4 flex items-center gap-2">
                <span className="text-xs text-slate-500 dark:text-slate-400">排序：</span>
                <div className="flex rounded-lg bg-slate-100 dark:bg-slate-800 p-1" role="radiogroup" aria-label="预存/续费切换">
                  {(['pre', 'renew'] as const).map(mode => (
                    <button
                      key={mode}
                      type="button"
                      role="radio"
                      aria-checked={rateMode === mode}
                      onClick={() => setRateMode(mode)}
                      className={cn(
                        'rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                        rateMode === mode
                          ? 'bg-white dark:bg-slate-900 text-brand-600 shadow-sm'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-800 dark:hover:text-slate-100',
                      )}
                    >
                      {mode === 'pre' ? '预存率优先' : '续费率优先'}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 学管维度提供教师×学管/年级匹配矩阵 */}
          {tab === 'mentor' && (
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/60 p-4">
            <div className="mb-4">
              <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">
                {matrixView === 'mentor' ? '教师 × 学管匹配矩阵' : matrixView === 'grade' ? '教师 × 年级分布' : '科组 × 年级分布'}
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">每格为学生数；预 = 预存，续 = 已续费。点击单元格可查看学生明细。</p>
            </div>
            {matrixLoading ? (
              <div className="flex items-center justify-center py-8">
                <div className="animate-spin rounded-full h-6 w-6 border-2 border-brand-500 border-t-transparent" />
                <span className="ml-2 text-sm text-slate-500 dark:text-slate-400">加载矩阵中…</span>
              </div>
            ) : (
              <>
                {matrixView === 'mentor' && mentorMatrix && (
                  <div
                    className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700/60"
                    role="region"
                    aria-label="教师 × 学管匹配矩阵，可横向滚动"
                    tabIndex={0}
                  >
                    <table className="w-full text-left text-sm min-w-max">
                      <caption className="border-b border-slate-100 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2 text-left text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-medium text-slate-700 dark:text-slate-200">共 {mentorMatrix.managers.length} 名学管</span>
                        <span className="ml-2">左右滑动查看全部学管列，教师列固定显示</span>
                      </caption>
                      <thead className="bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-500 dark:text-slate-400 sticky top-0 z-10">
                        <tr className="border-b border-slate-200 dark:border-slate-700/60">
                          <th className="px-3 py-2 font-medium sticky left-0 z-20 bg-slate-50 dark:bg-slate-900/50 border-r border-slate-200 dark:border-slate-700/60">教师</th>
                          {mentorMatrix.managers.map(m => (
                            <th key={m} className="px-3 py-2 font-medium text-center min-w-[120px] whitespace-nowrap">{m}</th>
                          ))}
                          <th className="px-3 py-2 font-medium text-center min-w-[120px]">合计</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {mentorMatrix.teachers.map(teacher => {
                          const rowCells = mentorMatrix.managers.map(manager => {
                            const cell = mentorMatrix.cells.find(c => c.teacherName === teacher && c.managerName === manager);
                            return cell ? (
                              <td
                                key={manager}
                                className="px-3 py-2 text-center relative cursor-pointer hover:bg-brand-50/50 dark:hover:bg-brand-900/25 transition-colors"
                                onClick={() => openCellDetail(cell, 'mentor')}
                                title={cell.studentCount + ' 人 · 预存 ' + cell.prepaidCount + ' · 续费 ' + cell.renewedCount}
                              >
                                <div className="font-medium text-slate-800 dark:text-slate-100">{cell.studentCount}</div>
                                <div className="flex justify-center gap-1 text-xs">
                                  <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 dark:text-purple-300">预 {cell.prepaidCount}</span>
                                  <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">续 {cell.renewedCount}</span>
                                </div>
                                {cell.prepaidRate !== null && cell.renewRate !== null && (
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                    预存率 {cell.prepaidRate.toFixed(1)}% · 续费率 {cell.renewRate.toFixed(1)}%
                                  </div>
                                )}
                              </td>
                            ) : (
                              <td key={manager} className="px-3 py-2 text-center text-slate-300 dark:text-slate-500">—</td>
                            );
                          });

                          const teacherTotal = mentorMatrix.cells.filter(c => c.teacherName === teacher);
                          const totalStudents = teacherTotal.reduce((s, c) => s + c.studentCount, 0);
                          const totalPrepaid = teacherTotal.reduce((s, c) => s + c.prepaidCount, 0);
                          const totalRenewed = teacherTotal.reduce((s, c) => s + c.renewedCount, 0);

                          return (
                            <tr key={teacher} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/50 transition-colors">
                              <td className="px-3 py-2 font-medium text-slate-700 dark:text-slate-200 sticky left-0 z-10 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-700/60">
                                {teacher}
                              </td>
                              {rowCells}
                              <td className="px-3 py-2 text-center font-medium text-slate-700 dark:text-slate-200 bg-slate-50/50 dark:bg-slate-900/40 border-l border-slate-200 dark:border-slate-700/60">
                                <div>{totalStudents}</div>
                                <div className="flex justify-center gap-1 text-xs mt-0.5">
                                  <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 dark:text-purple-300">预 {totalPrepaid}</span>
                                  <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">续 {totalRenewed}</span>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                        <tr className="bg-slate-100 dark:bg-slate-800 font-semibold">
                          <td className="px-3 py-2 sticky left-0 z-10 bg-slate-100 dark:bg-slate-800 border-r border-slate-200 dark:border-slate-700/60">合计</td>
                          {mentorMatrix.managers.map(manager => {
                            const colCells = mentorMatrix.cells.filter(c => c.managerName === manager);
                            const totalStudents = colCells.reduce((s, c) => s + c.studentCount, 0);
                            const totalPrepaid = colCells.reduce((s, c) => s + c.prepaidCount, 0);
                            const totalRenewed = colCells.reduce((s, c) => s + c.renewedCount, 0);
                            return (
                              <td key={manager} className="px-3 py-2 text-center border-t border-slate-200 dark:border-slate-700/60">
                                <div>{totalStudents}</div>
                                <div className="flex justify-center gap-1 text-xs mt-0.5">
                                  <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 dark:text-purple-300">预 {totalPrepaid}</span>
                                  <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">续 {totalRenewed}</span>
                                </div>
                              </td>
                            );
                          })}
                          <td className="px-3 py-2 text-center border-t border-slate-200 dark:border-slate-700/60 border-l border-slate-200 dark:border-slate-700/60 bg-slate-200 dark:bg-slate-700">
                            <div>{mentorMatrix.totalStudents}</div>
                            <div className="flex justify-center gap-1 text-xs mt-0.5">
                              <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 dark:text-purple-300">预 {mentorMatrix.totalPrepaid}</span>
                              <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">续 {mentorMatrix.totalRenewed}</span>
                            </div>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                )}
                {matrixView === 'grade' && teacherGradeMatrix && !matrixLoading && (
                  <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700/60">
                    <table className="w-full text-left text-sm min-w-max">
                      <thead className="bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-500 dark:text-slate-400 sticky top-0 z-10">
                        <tr className="border-b border-slate-200 dark:border-slate-700/60">
                          <th className="px-3 py-2 font-medium sticky left-0 z-20 bg-slate-50 dark:bg-slate-900/50 border-r border-slate-200 dark:border-slate-700/60">教师</th>
                          {teacherGradeMatrix.grades.map(g => (
                            <th key={g} className="px-3 py-2 font-medium text-center min-w-[120px]">{g}</th>
                          ))}
                          <th className="px-3 py-2 font-medium text-center min-w-[120px]">合计</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {teacherGradeMatrix.teachers.map(teacher => {
                          const rowCells = teacherGradeMatrix.grades.map(grade => {
                            const cell = teacherGradeMatrix.cells.find(c => c.teacherName === teacher && c.grade === grade);
                            return cell ? (
                              <td
                                key={grade}
                                className="px-3 py-2 text-center relative cursor-pointer hover:bg-brand-50/50 dark:hover:bg-brand-900/25 transition-colors"
                                onClick={() => openCellDetail(cell, 'grade')}
                                title={cell.studentCount + ' 人 · 预存 ' + cell.prepaidCount + ' · 续费 ' + cell.renewedCount}
                              >
                                <div className="font-medium text-slate-800 dark:text-slate-100">{cell.studentCount}</div>
                                <div className="flex justify-center gap-1 text-xs">
                                  <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 dark:text-purple-300">预 {cell.prepaidCount}</span>
                                  <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">续 {cell.renewedCount}</span>
                                </div>
                                {cell.prepaidRate !== null && cell.renewRate !== null && (
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                    预存率 {cell.prepaidRate.toFixed(1)}% · 续费率 {cell.renewRate.toFixed(1)}%
                                  </div>
                                )}
                              </td>
                            ) : (
                              <td key={grade} className="px-3 py-2 text-center text-slate-300 dark:text-slate-500">—</td>
                            );
                          });
                          const teacherTotal = teacherGradeMatrix.cells.filter(c => c.teacherName === teacher);
                          const totalStudents = teacherTotal.reduce((s, c) => s + c.studentCount, 0);
                          const totalPrepaid = teacherTotal.reduce((s, c) => s + c.prepaidCount, 0);
                          const totalRenewed = teacherTotal.reduce((s, c) => s + c.renewedCount, 0);
                          return (
                            <tr key={teacher} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/50 transition-colors">
                              <td className="px-3 py-2 font-medium text-slate-700 dark:text-slate-200 sticky left-0 z-10 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-700/60">
                                {teacher}
                              </td>
                              {rowCells}
                              <td className="px-3 py-2 text-center font-medium text-slate-700 dark:text-slate-200 bg-slate-50/50 dark:bg-slate-900/40 border-l border-slate-200 dark:border-slate-700/60">
                                <div>{totalStudents}</div>
                                <div className="flex justify-center gap-1 text-xs mt-0.5">
                                  <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 dark:text-purple-300">预 {totalPrepaid}</span>
                                  <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">续 {totalRenewed}</span>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                        <tr className="bg-slate-100 dark:bg-slate-800 font-semibold">
                          <td className="px-3 py-2 sticky left-0 z-10 bg-slate-100 dark:bg-slate-800 border-r border-slate-200 dark:border-slate-700/60">合计</td>
                          {teacherGradeMatrix.grades.map(grade => {
                            const colCells = teacherGradeMatrix.cells.filter(c => c.grade === grade);
                            const totalStudents = colCells.reduce((s, c) => s + c.studentCount, 0);
                            const totalPrepaid = colCells.reduce((s, c) => s + c.prepaidCount, 0);
                            const totalRenewed = colCells.reduce((s, c) => s + c.renewedCount, 0);
                            return (
                              <td key={grade} className="px-3 py-2 text-center border-t border-slate-200 dark:border-slate-700/60">
                                <div>{totalStudents}</div>
                                <div className="flex justify-center gap-1 text-xs mt-0.5">
                                  <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 dark:text-purple-300">预 {totalPrepaid}</span>
                                  <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">续 {totalRenewed}</span>
                                </div>
                              </td>
                            );
                          })}
                          <td className="px-3 py-2 text-center border-t border-slate-200 dark:border-slate-700/60 border-l border-slate-200 dark:border-slate-700/60 bg-slate-200 dark:bg-slate-700">
                            <div>{teacherGradeMatrix.totalStudents}</div>
                            <div className="flex justify-center gap-1 text-xs mt-0.5">
                              <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 dark:text-purple-300">预 {teacherGradeMatrix.totalPrepaid}</span>
                              <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">续 {teacherGradeMatrix.totalRenewed}</span>
                            </div>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                )}
                {matrixView === 'group' && groupGradeMatrix && !matrixLoading && (
                  <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700/60">
                    <table className="w-full text-left text-sm min-w-max">
                      <thead className="bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-500 dark:text-slate-400 sticky top-0 z-10">
                        <tr className="border-b border-slate-200 dark:border-slate-700/60">
                          <th className="px-3 py-2 font-medium sticky left-0 z-20 bg-slate-50 dark:bg-slate-900/50 border-r border-slate-200 dark:border-slate-700/60">科组</th>
                          {groupGradeMatrix.grades.map(g => (
                            <th key={g} className="px-3 py-2 font-medium text-center min-w-[120px]">{g}</th>
                          ))}
                          <th className="px-3 py-2 font-medium text-center min-w-[120px]">合计</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {groupGradeMatrix.subjectGroups.map(group => {
                          const rowCells = groupGradeMatrix.grades.map(grade => {
                            const cell = groupGradeMatrix.cells.find(c => c.subjectGroup === group && c.grade === grade);
                            return cell ? (
                              <td
                                key={grade}
                                className="px-3 py-2 text-center relative cursor-pointer hover:bg-brand-50/50 dark:hover:bg-brand-900/25 transition-colors"
                                onClick={() => openCellDetail(cell, 'group')}
                                title={cell.studentCount + ' 人 · 预存 ' + cell.prepaidCount + ' · 续费 ' + cell.renewedCount}
                              >
                                <div className="font-medium text-slate-800 dark:text-slate-100">{cell.studentCount}</div>
                                <div className="flex justify-center gap-1 text-xs">
                                  <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 dark:text-purple-300">预 {cell.prepaidCount}</span>
                                  <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">续 {cell.renewedCount}</span>
                                </div>
                                {cell.prepaidRate !== null && cell.renewRate !== null && (
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                    预存率 {cell.prepaidRate.toFixed(1)}% · 续费率 {cell.renewRate.toFixed(1)}%
                                  </div>
                                )}
                              </td>
                            ) : (
                              <td key={grade} className="px-3 py-2 text-center text-slate-300 dark:text-slate-500">—</td>
                            );
                          });
                          const groupTotal = groupGradeMatrix.cells.filter(c => c.subjectGroup === group);
                          const totalStudents = groupTotal.reduce((s, c) => s + c.studentCount, 0);
                          const totalPrepaid = groupTotal.reduce((s, c) => s + c.prepaidCount, 0);
                          const totalRenewed = groupTotal.reduce((s, c) => s + c.renewedCount, 0);
                          return (
                            <tr key={group} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/50 transition-colors">
                              <td className="px-3 py-2 font-medium text-slate-700 dark:text-slate-200 sticky left-0 z-10 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-700/60">
                                {group}
                              </td>
                              {rowCells}
                              <td className="px-3 py-2 text-center font-medium text-slate-700 dark:text-slate-200 bg-slate-50/50 dark:bg-slate-900/40 border-l border-slate-200 dark:border-slate-700/60">
                                <div>{totalStudents}</div>
                                <div className="flex justify-center gap-1 text-xs mt-0.5">
                                  <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 dark:text-purple-300">预 {totalPrepaid}</span>
                                  <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">续 {totalRenewed}</span>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                        <tr className="bg-slate-100 dark:bg-slate-800 font-semibold">
                          <td className="px-3 py-2 sticky left-0 z-10 bg-slate-100 dark:bg-slate-800 border-r border-slate-200 dark:border-slate-700/60">合计</td>
                          {groupGradeMatrix.grades.map(grade => {
                            const colCells = groupGradeMatrix.cells.filter(c => c.grade === grade);
                            const totalStudents = colCells.reduce((s, c) => s + c.studentCount, 0);
                            const totalPrepaid = colCells.reduce((s, c) => s + c.prepaidCount, 0);
                            const totalRenewed = colCells.reduce((s, c) => s + c.renewedCount, 0);
                            return (
                              <td key={grade} className="px-3 py-2 text-center border-t border-slate-200 dark:border-slate-700/60">
                                <div>{totalStudents}</div>
                                <div className="flex justify-center gap-1 text-xs mt-0.5">
                                  <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 dark:text-purple-300">预 {totalPrepaid}</span>
                                  <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">续 {totalRenewed}</span>
                                </div>
                              </td>
                            );
                          })}
                          <td className="px-3 py-2 text-center border-t border-slate-200 dark:border-slate-700/60 border-l border-slate-200 dark:border-slate-700/60 bg-slate-200 dark:bg-slate-700">
                            <div>{groupGradeMatrix.totalStudents}</div>
                            <div className="flex justify-center gap-1 text-xs mt-0.5">
                              <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 dark:text-purple-300">预 {groupGradeMatrix.totalPrepaid}</span>
                              <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">续 {groupGradeMatrix.totalRenewed}</span>
                            </div>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                )}
                {(matrixView === 'mentor' && !mentorMatrix && !matrixLoading) || (matrixView === 'grade' && !teacherGradeMatrix && !matrixLoading) || (matrixView === 'group' && !groupGradeMatrix && !matrixLoading) ? (
                  <div className="py-8 text-center text-slate-500 dark:text-slate-400">暂无矩阵数据</div>
                ) : null}
              </>
            )}
          </div>
          )}

          {incompleteDetailCount > 0 && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50 dark:bg-amber-900/30 px-4 py-3 text-sm text-amber-800 dark:text-amber-300" role="note" aria-label="学生明细数据质量提示">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
              <p>数据质量提示：{incompleteDetailCount} 名教师的统计人数与已返回学生明细条数不一致。缺失明细不代表真实无学生，排名仍使用接口统计字段。</p>
            </div>
          )}

          <p className="text-xs text-slate-500 dark:text-slate-400">
            教师表格与主榜单排序：{rankingRuleText(teacherRankingMode)}；榜单条形长度按人数显示，名次由上述规则决定。比率榜只收基数 ≥ {MIN_RATE_BASE} 人次的教师 —— 1 人 100% 不构成结论。
          </p>

          {/* 每个 tab 只展示有接口字段支撑的榜单。 */}
          {visibleRankings.length > 0 ? (
            <div className="grid gap-4 lg:grid-cols-2">
              {visibleRankings.map(section => (
                <div key={section.key} className="rounded-xl bg-slate-50/50 dark:bg-slate-900/40 p-4 border border-slate-100 dark:border-slate-700">
                  <h4 className="flex items-center gap-2 text-base font-semibold text-slate-700 dark:text-slate-200 mb-3">
                    {section.key === 'gap'
                      ? <AlertCircle className="h-4 w-4 text-amber-500" />
                      : <TrendingUp className="h-4 w-4 text-emerald-500" />}
                    {section.title}
                  </h4>
                  {section.rows.length > 0 ? (
                    <BarList rows={section.rows} maxValue={section.maxValue} compact />
                  ) : (
                    <div className="rounded-xl bg-emerald-50/60 px-4 py-6 text-center text-sm text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-100 dark:ring-emerald-900/50">
                      已提供差额数据的教师均无正向缺口
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="rounded-xl bg-slate-50 dark:bg-slate-900/50 px-4 py-6 text-center text-sm text-slate-500 dark:text-slate-400">当前表未提供可排名的指标</p>
          )}

          {/* 明细表格 */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-700/60 overflow-hidden">
            {tab === 'stage' || tab === 'hours' ? (
              <p className="border-b border-slate-100 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 px-4 py-2 text-right text-xs text-slate-500 dark:text-slate-400">左右滑动查看完整明细列</p>
            ) : null}
            <div className="overflow-x-auto" role="region" aria-label="教师明细，可横向滚动" tabIndex={0}>
              <table className="w-full min-w-max text-left text-sm">
                <thead className="bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-500 dark:text-slate-400">
                  <tr className="border-b border-slate-200 dark:border-slate-700/60 whitespace-nowrap">
                    <th className="px-4 py-3 font-medium">教师</th>
                    <th className="px-4 py-3 font-medium">科组</th>
                    <th className="px-4 py-3 font-medium">基数</th>
                    {cols.map(col => (
                      <th key={col.key} className="px-4 py-3 font-medium">{col.label}</th>
                    ))}
                    <th className="px-4 py-3 font-medium">续科</th>
                    <th className="px-4 py-3 font-medium">续科率</th>
                    <th className="px-4 py-3 font-medium">激励差额</th>
                    <th className="px-4 py-3 font-medium" aria-label="学生状态"><span className="sr-only">学生状态</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {rankedRows.map((r, idx) => {
                    const name = teacherDisplayName(r);
                    const rowKey = r.teacherStatId !== undefined
                      ? `teacher-stat:${r.teacherStatId}`
                      : `legacy:${name}:${r.teacherNo ?? ''}:${r.subjectGroup ?? ''}:${idx}`;
                    return (
                      <TeacherRow
                        key={rowKey}
                        r={r}
                        name={name}
                        open={expanded.has(rowKey)}
                        cols={cols}
                        colSpan={8 + cols.length}
                        onToggle={() => toggleTeacher(rowKey)}
                      />
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </CardBody>
      </Card>
      {cellDetail.cell && <MatrixCellDetail cell={cellDetail.cell} type={cellDetail.type} onClose={closeCellDetail} />}
    </>
  );
}