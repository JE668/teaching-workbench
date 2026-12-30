import { useCallback, useEffect, useRef, useState } from 'react';
import { Card, CardBody } from '../ui/Card';
import { InlineEmpty } from '../ui/InlineEmpty';
import MetricTiles from './MetricTiles';
import { DrillModal, type Drill } from './DrillModal';
import { TeachingGroupMatrix, TeachingUnfinishedBoard, type DateScope } from './TeachingBreakdown';
import TeachingTodoStrip from './TeachingTodoStrip';
import { fetchTeachingService, syncTeachingService, type OpsTeachingServiceBoard } from '../../lib/operations';
import {
  fetchMetricBoard,
  fetchTeachingBatches,
  fetchTeachingRows,
  type MetricBoard,
  type MetricReport,
  type TeachingBatch,
} from '../../lib/metrics';

/**
 * 教学服务 3S。
 *
 * 3S 是这家机构教学服务体系的叫法，落地就是四件事：
 *  课堂反馈、个辅方案、阶段评估、课前备课。
 * 这页只呈现这四块（数据来自「教学数据提取」跑完后自动落库的明细行），
 * 每张卡都能点「看明细」，看到是哪几行、哪个学生、哪节课。
 *
 * 营收、现金流、饱和度、周平均、续结比、激停比这些经营指标不在这页 ——
 * 它们属于「经营总览」，那边按 BI 月报聚合，两页各管一件事。
 */

const MODEL_ORDER = ['feedback', 'tutorplan', 'evaluate_analysis', 'prepare'];

const MODEL_LABEL: Record<string, string> = {
  feedback: '课堂反馈',
  tutorplan: '个辅方案',
  evaluate_analysis: '阶段评估',
  prepare: '课前备课',
};

const DEPT_LABEL: Record<string, string> = { all: '全科组', math: '数学组', science: '理综组', arts: '文科组' };

// 待办卡在上面、明细在下面：点完直接把视图送到未完成清单。
// jsdom 没有实现 scrollIntoView，测试环境下静默跳过，不影响断言。
function scrollToUnfinished() {
  window.requestAnimationFrame(() => {
    const el = document.getElementById('teaching-unfinished');
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

function cellText(value: unknown): string | number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  return JSON.stringify(value);
}

export default function Service3SView({
  initialMonth = null,
  onMonthChange,
  initialModel = null,
  initialScope = null,
}: {
  /** 经营总览带来的锚定月份；没有时沿用指标接口的默认最新月。 */
  initialMonth?: string | null;
  onMonthChange?: (month: string) => void;
  /** 深链带过来的模块与追欠口径：从今日行动/待办卡点进来就直接看那一块 */
  initialModel?: string | null;
  initialScope?: DateScope | null;
}) {
  const [board, setBoard] = useState<MetricBoard | null>(null);
  const [batches, setBatches] = useState<TeachingBatch[]>([]);
  const [month, setMonth] = useState<string | null>(initialMonth);
  const initialMonthRef = useRef(initialMonth);
  const onMonthChangeRef = useRef(onMonthChange);
  onMonthChangeRef.current = onMonthChange;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [detail, setDetail] = useState<OpsTeachingServiceBoard | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [modelFilter, setModelFilter] = useState(initialModel ?? 'all');
  const [groupFilter, setGroupFilter] = useState('all');
  const [dateScope, setDateScope] = useState<DateScope>(initialScope ?? 'all');
  /** 待办卡里点某位老师：只留他欠的那几条，清空则回到全量 */
  const [teacherFilter, setTeacherFilter] = useState('all');

  const load = useCallback(async (target: string | null): Promise<MetricBoard | null> => {
    setLoading(true);
    setError(null);
    try {
      const next = await fetchMetricBoard(target);
      setBoard(next);
      setMonth(next.month);
      if (next.month) onMonthChangeRef.current?.(next.month);
      return next;
    } catch (err) {
      setError(err instanceof Error ? err.message : '教学服务数据读取失败');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const pickMonth = async (next: string) => {
    setMonth(next);
    setModelFilter('all');
    setGroupFilter('all');
    setDateScope('all');
    setTeacherFilter('all');
    const loaded = await load(next);
    if (!loaded) return;
    // 切到没同步过的月份：页面原来只显示灰色「这个月没数」，得先去提取页跑一次。
    // 这里直接补抓一次，只在四块一块都没有时触发；失败不自动重试。
    const hasData = loaded.groups.some((group) =>
      group.reports.some((report) => report.source === 'teaching' && report.metrics.length > 0),
    );
    if (!hasData) {
      setSyncing(true);
      setError(null);
      try {
        await syncTeachingService(next);
        await load(next);
        void loadDetail(next);
      } catch (err) {
        setError(err instanceof Error ? err.message : '自动同步失败，可去「教学数据提取」手动跑一次');
      } finally {
        setSyncing(false);
      }
    }
  };

  // 入口月份只读一次，之后由页内选月 / 父级同步驱动 load(next)，避免回写引起重复请求。
  useEffect(() => {
    void load(initialMonthRef.current);
  }, [load]);

  const loadDetail = useCallback(async (target: string) => {
    setDetailError(null);
    try {
      setDetail(await fetchTeachingService(target));
    } catch (err) {
      setDetail(null);
      setDetailError(err instanceof Error ? err.message : '科组明细读取失败');
    }
  }, []);

  useEffect(() => {
    if (month) void loadDetail(month);
  }, [month, loadDetail]);

  const loadBatches = useCallback(() => {
    let alive = true;
    fetchTeachingBatches()
      .then((next) => {
        if (alive) setBatches(next);
      })
      .catch(() => {
        if (alive) setBatches([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(loadBatches, [loadBatches]);

  const drillOf = useCallback(
    async (batch: TeachingBatch, title: string): Promise<Drill> => {
      const data = await fetchTeachingRows(batch.batchId, 500);
      // 一张表可能跨月：先按上课日期筛这个月，筛不出东西就整批给（阶段评估按学期发，没有上课日期）
      const inMonth = month
        ? data.rows.filter((row) => String(row.courseDate ?? row['上课日期'] ?? '').startsWith(month))
        : data.rows;
      const rows = inMonth.length > 0 ? inMonth : data.rows;
      return {
        title: title + ' · 明细',
        note:
          '批次 #' +
          batch.batchId +
          (batch.startDate && batch.endDate ? '（' + batch.startDate + ' ~ ' + batch.endDate + '）' : '') +
          (month ? ' · ' + month : '') +
          ' · 明细 ' +
          rows.length +
          ' 行 / 这批共 ' +
          batch.rows +
          ' 行',
        headers: data.columns.map((column) => column.label),
        rows: rows.map((row) => data.columns.map((column) => cellText(row[column.key]))),
        filename: 'teaching-' + batch.modelType + '-' + batch.batchId + '.csv',
      };
    },
    [month],
  );

  const openReport = useCallback(
    async (report: MetricReport): Promise<Drill | null> => {
      const modelType = report.code.replace('teaching.', '');
      const batch = batches.find((item) => item.modelType === modelType);
      if (!batch) {
        throw new Error(
          (MODEL_LABEL[modelType] ?? modelType) + ' 还没有入库记录：先去「教学数据提取」跑一次，跑完自动落库',
        );
      }
      return drillOf(batch, report.title);
    },
    [batches, drillOf],
  );

  const reports = (board?.groups ?? [])
    .flatMap((group) => group.reports)
    .filter((report) => report.source === 'teaching')
    .sort(
      (a, b) =>
        MODEL_ORDER.indexOf(a.code.replace('teaching.', '')) - MODEL_ORDER.indexOf(b.code.replace('teaching.', '')),
    );
  const months = board?.months ?? [];
  const ready = reports.filter((report) => report.metrics.length > 0).length;
  const gaps = reports
    .map((report) => {
      const valueOf = (key: string) => report.metrics.find((metric) => metric.key === key)?.value ?? null;
      const must = valueOf('mustUploadNum');
      const done = valueOf('uploadNum');
      const rate = report.metrics.find((metric) => metric.primary)?.value ?? null;
      const model = report.code.replace('teaching.', '');
      return {
        code: report.code,
        label: MODEL_LABEL[model] ?? report.title,
        must,
        done,
        rate,
        gap: must === null || done === null ? null : Math.max(0, must - done),
      };
    })
    .filter((row) => row.must !== null && row.done !== null && row.gap !== null)
    .sort((a, b) => (b.gap ?? 0) - (a.gap ?? 0));
  const gapMust = gaps.reduce((sum, row) => sum + (row.must ?? 0), 0);
  const gapDone = gaps.reduce((sum, row) => sum + (row.done ?? 0), 0);
  const gapTotal = gapMust - gapDone;

  return (
    <div className="space-y-4">
      <Card>
        <CardBody>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100">教学服务 3S</h2>
              <p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">
                教学服务体系的四件事：课堂反馈、个辅方案、阶段评估、课前备课。
                {reports.length > 0 ? ' 这个共 ' + ready + ' / ' + reports.length + ' 个板块有数。' : ''}
              </p>
            </div>
            <select
              value={month ?? ''}
              disabled={syncing}
              onChange={(event) => {
                void pickMonth(event.target.value);
              }}
              aria-label="选择指标月份"
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm focus:border-brand-400 focus:outline-none dark:border-slate-700/60 dark:bg-slate-900 dark:text-slate-200"
            >
              {months.length === 0 && <option value="">还没有数据</option>}
              {months.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </div>
          <p className="mt-2 text-[11px] leading-4 text-slate-500 dark:text-slate-400">
            这四块的数据来自「教学数据提取」：每次点「开始提取」，全量行都会落库（不只是页面上那 7 列预览），
            再按上课月份汇成指标。切到还没同步过的月份会自动抓一次；也可以去提取页手动重跑。
            营收、现金流那些经营指标在「经营总览」。
          </p>
          {syncing && (
            <p className="mt-2 text-xs text-brand-600 dark:text-brand-300" role="status">
              正在从教学平台同步这个月的数据…
            </p>
          )}
        </CardBody>
      </Card>

      {error && (
        <div
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs leading-5 text-amber-800 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-200"
          role="alert"
        >
          {error}
        </div>
      )}

      {loading && !board && (
        <div className="py-16 text-center text-sm text-slate-500 dark:text-slate-400" role="status">
          正在读取教学服务数据…
        </div>
      )}

      {!loading && board && reports.length === 0 && (
        <InlineEmpty
          title="这四个板块还没有数据"
          hint="去「教学数据提取」跑一次（四个模块各跑一次），跑完这里会自动出现指标与明细。"
        />
      )}

      {reports.length > 0 && (
        <MetricTiles
          title={month ? month + ' 教学服务四件事' : '教学服务四件事'}
          hint="每个板块的完成率/考核率都由落库明细算出；点「看明细」看具体是哪些行"
          reports={reports}
          onDrill={openReport}
          columnClass="xl:grid-cols-4"
        />
      )}

      {detailError && (
        <div
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs leading-5 text-amber-800 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-200"
          role="alert"
        >
          科组拆分和未完成清单没读出来：{detailError}
        </div>
      )}

      {detail && detail.hasRows && (
        <TeachingTodoStrip
          board={detail}
          onPick={(model, scope) => {
            setModelFilter(model);
            setGroupFilter('all');
            setDateScope(scope);
            setTeacherFilter('all');
            scrollToUnfinished();
          }}
          onPickTeacher={(model, scope, teacher) => {
            setModelFilter(model);
            setGroupFilter('all');
            setDateScope(scope);
            setTeacherFilter(teacher);
            scrollToUnfinished();
          }}
        />
      )}

      {detail && detail.hasRows && (
        <TeachingGroupMatrix
          groups={detail.groups}
          activeGroup={groupFilter}
          activeModel={modelFilter}
          onPickGroup={(group) => {
            setModelFilter('all');
            setGroupFilter((current) => (current === group ? 'all' : group));
          }}
          onPickBlock={(group, model) => {
            const same = groupFilter === group && modelFilter === model;
            setGroupFilter(same ? 'all' : group);
            setModelFilter(same ? 'all' : model);
          }}
        />
      )}

      {detail && detail.hasRows && (
        <div id="teaching-unfinished">
          <TeachingUnfinishedBoard
            board={detail}
            modelFilter={modelFilter}
            groupFilter={groupFilter}
            onModelFilter={setModelFilter}
            onGroupFilter={setGroupFilter}
            dateScope={dateScope}
            onDateScopeChange={setDateScope}
            teacherFilter={teacherFilter}
            onTeacherFilter={setTeacherFilter}
          />
        </div>
      )}

      {detail && !detail.hasRows && (
        <div className="rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center dark:border-slate-700">
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">这个月只有汇总，没有明细行</p>
          <p className="mx-auto mt-1 max-w-xl text-xs leading-5 text-slate-500 dark:text-slate-400">
            科组拆分和未完成清单要读每一行明细；去「教学数据提取」把这个月重跑一次，回来就能看到。
          </p>
        </div>
      )}

      {(!detail || !detail.hasRows) && gaps.length > 0 && (
        <Card>
          <CardBody>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">四块缺口 · 先补哪一块</h3>
                <p className="mt-0.5 text-xs leading-5 text-slate-500 dark:text-slate-400">
                  按「应完成 − 已完成」排。完成率低的块缺口不一定最大，补的时候看绝对量。
                </p>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                合计{' '}
                <span className="font-semibold tabular-nums text-slate-800 dark:text-slate-100">
                  {gapDone.toLocaleString('zh-CN')}
                </span>
                {' / '}
                {gapMust.toLocaleString('zh-CN')} · 缺口{' '}
                <span className="font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                  {gapTotal.toLocaleString('zh-CN')}
                </span>
              </p>
            </div>
            <ul className="mt-4 space-y-3">
              {gaps.map((row) => {
                const width = gapMust > 0 ? ((row.done ?? 0) / gapMust) * 100 : 0;
                return (
                  <li key={row.code} className="grid items-center gap-2 sm:grid-cols-[7rem_1fr_9rem]">
                    <p className="text-xs font-medium text-slate-700 dark:text-slate-200">{row.label}</p>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div className="h-full rounded-full bg-brand-500" style={{ width: width + '%' }} />
                    </div>
                    <p className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400 sm:text-right">
                      缺口 {Math.round(row.gap ?? 0).toLocaleString('zh-CN')}
                      <span className="text-slate-500 dark:text-slate-400">
                        {' '}
                        · {(row.done ?? 0).toLocaleString('zh-CN')}/{row.must?.toLocaleString('zh-CN')}
                      </span>
                      <span className="ml-1 text-slate-500 dark:text-slate-400">
                        {row.rate === null ? '' : row.rate.toFixed(2) + '%'}
                      </span>
                    </p>
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 text-[11px] leading-4 text-slate-500 dark:text-slate-400">
              条形按全月应完成总量归一，四块长度可直接横向比；数值来自教学平台提取明细的应完成/已完成两列。
            </p>
          </CardBody>
        </Card>
      )}

      {batches.length > 0 && (
        <Card>
          <CardBody className="p-0">
            <div className="px-6 pb-2 pt-5">
              <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">教学数据入库记录</h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                每次提取都留一份：批次一行 + 明细逐行 JSON。点「明细」看那一批的原始行。
              </p>
            </div>
            <div className="overflow-x-auto px-6 pb-5">
              <table className="min-w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 dark:text-slate-400">
                    <th className="py-1.5 pr-4 font-medium">模块</th>
                    <th className="py-1.5 pr-4 font-medium">科组</th>
                    <th className="py-1.5 pr-4 font-medium">区间</th>
                    <th className="py-1.5 pr-4 font-medium">行数</th>
                    <th className="py-1.5 pr-4 font-medium">入库时间</th>
                    <th className="py-1.5 font-medium">明细</th>
                  </tr>
                </thead>
                <tbody className="text-slate-600 dark:text-slate-300">
                  {batches.map((batch) => (
                    <tr key={batch.batchId} className="border-t border-slate-100 dark:border-slate-800">
                      <td className="py-1.5 pr-4">{MODEL_LABEL[batch.modelType] ?? batch.modelType}</td>
                      <td className="py-1.5 pr-4">{DEPT_LABEL[batch.dept] ?? batch.dept}</td>
                      <td className="py-1.5 pr-4 tabular-nums">
                        {batch.startDate && batch.endDate ? batch.startDate + ' ~ ' + batch.endDate : '—'}
                      </td>
                      <td className="py-1.5 pr-4 tabular-nums">{batch.rows}</td>
                      <td className="py-1.5 pr-4 tabular-nums">{batch.createdAt.replace('T', ' ').slice(0, 16)}</td>
                      <td className="py-1.5">
                        <BatchDrillButton
                          batch={batch}
                          label={MODEL_LABEL[batch.modelType] ?? batch.modelType}
                          drillOf={drillOf}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardBody>
        </Card>
      )}
    </div>
  );
}

/** 入库记录里每行的「明细」：只在这一行被点时取数 */
function BatchDrillButton({
  batch,
  label,
  drillOf,
}: {
  batch: TeachingBatch;
  label: string;
  drillOf: (batch: TeachingBatch, title: string) => Promise<Drill>;
}) {
  const [drill, setDrill] = useState<Drill | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const open = async () => {
    setBusy(true);
    setFailed(null);
    try {
      setDrill(await drillOf(batch, label));
    } catch (err) {
      setFailed(err instanceof Error ? err.message : '明细取不到');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button
        type="button"
        onClick={() => void open()}
        disabled={busy}
        className="rounded-lg border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-brand-600 hover:bg-brand-50 disabled:opacity-50 dark:border-slate-700 dark:text-brand-400 dark:hover:bg-brand-900/20"
      >
        {busy ? '加载中…' : '明细'}
      </button>
      {failed && (
        <p className="mt-1 max-w-[16rem] whitespace-normal break-words text-left text-[11px] leading-4 text-amber-600 [overflow-wrap:anywhere] dark:text-amber-400">
          {failed}
        </p>
      )}
      {drill && <DrillModal drill={drill} onClose={() => setDrill(null)} />}
    </>
  );
}
