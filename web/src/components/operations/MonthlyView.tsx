import { useCallback, useEffect, useRef, useState } from 'react';
import OpportunityWindowsCard from './OpportunityWindowsCard';
import { Link } from 'react-router-dom';
import { DrillModal, type Drill } from './DrillModal';
import Modal from '../ui/Modal';
import {
  fetchChurnDetail,
  fetchMetricDetail,
  fetchMonthlyBoard,
  fetchTeachingSession,
  syncMonthlyBoard,
  syncTeachingService,
  type OpsMatrixCell,
  type OpsMatrixRow,
  type OpsMatrixColumn,
  type OpsMonthlyBoard,
  type OpsStructureSlice,
} from '../../lib/operations';
import { pct2 } from '../../lib/percent';
import { wan2 } from '../../lib/money';

/**
 * 经营总览（BI / BOSS 口径）。
 *
 * 十二行指标 × 四列（三科组 + 校区合计），3S 的四个维度各自一行、逐科组显示完成率。
 * 没同步的格子写「待同步」，不写 0；BI 周报仅提供中心汇总的周均三科组写「—」并解释不适用。
 * 点开一格先看口径，再从口径说明进入已落库明细：3S 下钻到教学原始记录，其余到指标事实。
 */

/** 业绩表同一行可正可负（退费责任抵减），分片出现负数时要说清，不然像算错 */
const CASH_NEGATIVE_NOTE = '负数行是退费责任业绩的抵减，不是漏填；各行相加等于右侧合计';

function formatCell(cell: OpsMatrixCell): string {
  if (cell.text) return cell.text;
  if (cell.value === null) return '—';
  if (cell.unit === 'pct') return pct2(cell.value);
  if (cell.unit === 'hours') return cell.value.toFixed(2) + ' h';
  if (cell.unit === 'count') return cell.value.toLocaleString('zh-CN');
  return cell.value.toFixed(2);
}

/** 点开一格看口径：九项矩阵里很多格子只是一句来源说明，悬停时那个问号光标
 *  会被当成「这里有毛病」，改成可点击的说明弹窗，需要真实明细的再给下钻入口。 */
interface CellNote {
  row: OpsMatrixRow;
  column: OpsMatrixColumn;
  cell: OpsMatrixCell;
}

function StructureCard({
  title,
  hint,
  total,
  slices,
  tone = 'brand',
  negativeNote,
  onOpen,
  actionLabel,
}: {
  title: string;
  hint?: string;
  total: number;
  slices: OpsStructureSlice[];
  tone?: 'brand' | 'sky' | 'amber' | 'emerald';
  /** 出现负数分片时的说明，没有就只在有负数时提示 */
  negativeNote?: string;
  /** 摘要卡下钻到对应明细页；月份由调用方带上，避免跳过去后看到默认月份。 */
  onOpen?: () => void;
  actionLabel?: string;
}) {
  const toneClass = {
    brand: 'bg-brand-500',
    sky: 'bg-sky-500',
    amber: 'bg-amber-500',
    emerald: 'bg-emerald-500',
  }[tone];
  return (
    <div className="glass-surface glass-hover rounded-2xl border p-4">
      <div className="flex items-baseline justify-between gap-2">
        {onOpen ? (
          <button
            type="button"
            onClick={onOpen}
            aria-label={'查看 ' + title + ' 明细'}
            className="text-left text-sm font-medium text-slate-700 underline decoration-slate-300 decoration-dotted underline-offset-4 hover:text-brand-700 dark:text-slate-200 dark:decoration-slate-600 dark:hover:text-brand-300"
          >
            {title}
          </button>
        ) : (
          <p className="text-sm font-medium text-slate-700 dark:text-slate-200">{title}</p>
        )}
        <p className="text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-50">{wan2(total)}</p>
      </div>
      {hint && <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{hint}</p>}
      <ul className="mt-3 space-y-2">
        {slices.length === 0 && <li className="text-xs text-slate-500 dark:text-slate-400">这个月还没有数据</li>}
        {negativeNote && slices.some((slice) => slice.value < 0) && (
          <li className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">{negativeNote}</li>
        )}
        {slices.map((slice) => (
          <li key={slice.label}>
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="truncate text-slate-600 dark:text-slate-300">{slice.label}</span>
              <span className="shrink-0 tabular-nums text-slate-500 dark:text-slate-400">
                {wan2(slice.value)} · {pct2(slice.share)}
              </span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className={'chart-bar-x h-full rounded-full ' + toneClass}
                style={{ width: Math.max(0, Math.min(100, Math.abs(slice.share))) + '%' }}
              />
            </div>
          </li>
        ))}
      </ul>
      {onOpen && (
        <button
          type="button"
          onClick={onOpen}
          className="mt-3 text-[11px] font-medium text-brand-700 hover:underline dark:text-brand-300"
        >
          {actionLabel ?? '查看明细'} →
        </button>
      )}
    </div>
  );
}

type OverviewDrillTarget = 'weekly' | 'service3s' | 'revenue' | 'consumption';

export default function MonthlyView({
  reportId,
  initialMonth = null,
  onMonthChange,
  onOpenView,
  onOpenCashflow,
}: {
  reportId: number | null;
  /** 从 URL / 其他页签带回来的锚定月份：首次进入按它取数，而不是退回默认最新月。 */
  initialMonth?: string | null;
  onMonthChange?: (month: string) => void;
  onOpenView?: (view: OverviewDrillTarget, month?: string) => void;
  onOpenCashflow?: (month: string) => void;
}) {
  const [board, setBoard] = useState<OpsMonthlyBoard | null>(null);
  const [month, setMonth] = useState<string | null>(initialMonth);
  const initialMonthRef = useRef(initialMonth);
  const onMonthChangeRef = useRef(onMonthChange);
  onMonthChangeRef.current = onMonthChange;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [drill, setDrill] = useState<Drill | null>(null);
  const [drillBusy, setDrillBusy] = useState(false);
  const [detailBusy, setDetailBusy] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [tokenDraft, setTokenDraft] = useState('');
  const [tokenSaved, setTokenSaved] = useState<boolean | null>(null);
  const [serviceBusy, setServiceBusy] = useState(false);
  const [cellNote, setCellNote] = useState<CellNote | null>(null);
  const [churnGroup, setChurnGroup] = useState<OpsMatrixColumn>('校区');

  const load = useCallback(async (target: string | null) => {
    setError(null);
    try {
      const next = await fetchMonthlyBoard(target);
      setBoard(next);
      // 接口返回的 month 是实际展示月份；切月或首次加载都通知父级，让其他页签继承同一个期间。
      setMonth(next.month);
      onMonthChangeRef.current?.(next.month);
      return next;
    } catch (err) {
      setError(err instanceof Error ? err.message : '月度指标拉取失败');
      return null;
    }
  }, []);

  // 只在挂载时读取一次入口月份；之后父级回写同一月份不再触发第二轮请求。
  useEffect(() => {
    void load(initialMonthRef.current);
  }, [load]);

  const readSession = useCallback(() => {
    fetchTeachingSession()
      .then((result) => setTokenSaved(result.saved === true))
      .catch(() => setTokenSaved(null));
  }, []);

  useEffect(() => {
    readSession();
  }, [readSession]);

  // 用户可能在旁边的「教学数据提取」页登录完再切回来：回到本页时重查一次，
  // 面板自己消失，不用刷新整页、也不用在这里再登一次。
  useEffect(() => {
    const recheck = () => {
      if (document.visibilityState === 'hidden') return;
      fetchTeachingSession()
        .then((result) => setTokenSaved(result.saved === true))
        .catch(() => {
          /* 重查失败保留原状态，不把提示条吞掉 */
        });
    };
    window.addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', recheck);
    return () => {
      window.removeEventListener('focus', recheck);
      document.removeEventListener('visibilitychange', recheck);
    };
  }, []);

  const pickMonth = async (next: string) => {
    setMonth(next);
    setChurnGroup('校区');
    const loaded = await load(next);
    if (!loaded) return;
    // 切到没同步过的月份时，页面原来只显示灰色的「这个月没数」，得再去点一次同步。
    // 这里直接补一次 3S 抓取，只在「这个月四块一块都没有」时触发，失败也不自动重试。
    if (loaded.service.done === 0) {
      setServiceBusy(true);
      setError(null);
      try {
        await syncTeachingService(next, tokenDraft.trim() || undefined);
        if (tokenDraft.trim()) {
          setTokenDraft('');
          setTokenSaved(true);
        }
        await load(next);
      } catch (err) {
        setError(err instanceof Error ? err.message : '3S 自动同步失败，可手动点「从教学平台同步」');
      } finally {
        setServiceBusy(false);
      }
    }
  };

  const sync = async () => {
    setBusy(true);
    setError(null);
    try {
      await syncMonthlyBoard(6);
      await load(month);
    } catch (err) {
      setError(err instanceof Error ? err.message : '同步失败');
    } finally {
      setBusy(false);
    }
  };

  const syncService = async () => {
    if (!board) return;
    setServiceBusy(true);
    setError(null);
    try {
      await syncTeachingService(board.month, tokenDraft.trim() || undefined);
      if (tokenDraft.trim()) {
        setTokenDraft('');
        setTokenSaved(true);
      }
      await load(board.month);
    } catch (err) {
      setError(err instanceof Error ? err.message : '3S 同步失败');
    } finally {
      setServiceBusy(false);
    }
  };
  const openMetricDetail = async () => {
    if (!board || !cellNote || cellNote.cell.na || detailBusy) return;
    setDetailBusy(true);
    setDetailError(null);
    try {
      const detail = await fetchMetricDetail(board.month, cellNote.row.key, cellNote.column);
      setDrill({
        title: detail.title,
        note: detail.note,
        headers: detail.headers,
        rows: detail.rows,
        filename: detail.filename,
      });
      setCellNote(null);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : '明细读取失败，请稍后重试');
    } finally {
      setDetailBusy(false);
    }
  };

  const openChurn = async (key: 'finish' | 'stop' | 'active' | 'all', column: OpsMatrixColumn = churnGroup) => {
    if (!board) return;
    setDrillBusy(true);
    try {
      const detail = await fetchChurnDetail(board.month, key, column);
      const fallbackEvent =
        key === 'finish' ? '新增结课' : key === 'stop' ? '新增停课' : key === 'active' ? '停课激活' : '—';
      setDrill({
        title: detail.title,
        note:
          detail.rows.length === 0
            ? '这个月的明细还没同步（续结比 / 激停比的明细表）；如果已同步，这个范围内没有对应事件时也会是空表。'
            : column === '校区'
              ? '校区合计包含未归类科目（其他/心理/体育等），所以可能比三个科组加起来多。'
              : undefined,
        headers: ['学生', '科目', '科组', '事件', '日期', '说明'],
        rows: detail.rows.map((row) => [
          row.student,
          row.subject,
          row.group ?? '—',
          row.event ?? fallbackEvent,
          row.date,
          row.note,
        ]),
        filename: '科次流失-' + key + '-' + column + '-' + board.month + '.csv',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : '明细拉取失败');
    } finally {
      setDrillBusy(false);
    }
  };

  /** 流失事件逐条可读，点格子直接打开对应事件；其他指标仍先看口径。 */
  const openCell = (
    row: OpsMonthlyBoard['rows'][number],
    column: OpsMatrixColumn,
    cell: OpsMonthlyBoard['rows'][number]['cells'][OpsMatrixColumn],
  ) => {
    if (row.key === 'churn') {
      void openChurn('all', column);
      return;
    }
    if (row.key === 'activeStop') {
      void openChurn('stop', column);
      return;
    }
    setDetailError(null);
    setCellNote({ row, column, cell });
  };

  if (error && !board) {
    return (
      <section className="rounded-2xl border border-red-200 bg-red-50/60 p-5 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-300">
        <p>{error}</p>
        <button onClick={() => void load(null)} className="mt-2 text-xs font-medium underline">
          重试
        </button>
      </section>
    );
  }

  if (!board) {
    return <section className="h-64 animate-pulse rounded-2xl bg-slate-100 dark:bg-slate-800" />;
  }

  const consumptionIndex = board.consumption.months.indexOf(board.month);
  const monthHours = consumptionIndex >= 0 ? board.consumption.hours[consumptionIndex] : null;
  const monthSubjects = consumptionIndex >= 0 ? board.consumption.subjects[consumptionIndex] : null;
  const monthStudents = consumptionIndex >= 0 ? board.consumption.students[consumptionIndex] : null;
  const maxHours = Math.max(1, ...board.consumption.hours);
  // 当月还没过完（数据截止日不在月尾）时，最后一根柱子只是进行中的数，标注出来免得当成整月下滑
  const partialMonth = (() => {
    if (!board.dataThrough || !/^\d{4}-\d{2}-\d{2}$/.test(board.dataThrough)) return false;
    const [yearText, monthText] = board.month.split('-').map(Number);
    const lastDay = new Date(yearText, monthText, 0).getDate();
    return Number(board.dataThrough.slice(8, 10)) < lastDay;
  })();

  return (
    <div className="space-y-4">
      <OpportunityWindowsCard onOpenView={onOpenView} />

      <section className="glass-surface rounded-2xl border p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">经营总览</h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              BI 月度报表 + BOSS 业绩，全部先落本地库再看；
              {board.dataThrough ? '数据截止 ' + board.dataThrough : '还没同步过'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-xs text-slate-500 dark:text-slate-400" htmlFor="ops-monthly-month">
              月份
            </label>
            <select
              id="ops-monthly-month"
              value={board.month}
              onChange={(event) => void pickMonth(event.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              {(board.months.length > 0 ? board.months : [board.month]).map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
            <button
              onClick={() => void sync()}
              disabled={busy}
              className="rounded-lg bg-brand-600 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-60"
            >
              {busy ? '同步中…' : '从 BI 同步近 6 月'}
            </button>
          </div>
        </div>

        {board.stale.length > 0 && (
          <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[11px] leading-4 text-amber-700 dark:bg-amber-950/30 dark:text-amber-300">
            {board.stale.length} 项数据还没同步：{board.stale.slice(0, 4).join('、')}
            {board.stale.length > 4 ? ' 等' : ''}。点右上「从 BI 同步」补上，格子会显示「待同步」而不是 0。
          </p>
        )}
        {busy && (
          <p
            className="mt-3 rounded-lg bg-brand-50 px-3 py-2 text-[11px] leading-4 text-brand-700 dark:bg-brand-950/40 dark:text-brand-300"
            role="status"
          >
            正在逐月拉近 6 个月的 BI 报表（含状态快照、停课明细、课时回填），通常 1–5 分钟；这次不会 15
            秒就断，跑完页面自己刷新，别重复点。
          </p>
        )}
        {error && <p className="mt-3 text-xs text-red-600 dark:text-red-400">{error}</p>}

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-sm table-enhance">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="py-2 pr-3 text-left font-medium">指标</th>
                {board.columns.map((column) => (
                  <th key={column} className="px-3 py-2 text-right font-medium">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {board.rows.map((row) => (
                <tr key={row.key} className="border-b border-slate-100 last:border-0 dark:border-slate-800/60">
                  <td className="py-2 pr-3">
                    <p className="text-slate-700 dark:text-slate-200">{row.label}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{row.hint}</p>
                  </td>
                  {board.columns.map((column) => {
                    const cell = row.cells[column];
                    return (
                      <td key={column} className="px-3 py-2 text-right align-top">
                        {cell.na ? (
                          <button
                            type="button"
                            onClick={() => openCell(row, column, cell)}
                            className="cursor-pointer text-slate-300 underline decoration-dotted underline-offset-2 dark:text-slate-600"
                            title={cell.detail ?? undefined}
                          >
                            —
                          </button>
                        ) : cell.stale ? (
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500 dark:bg-slate-800 dark:text-slate-500">
                            待同步
                          </span>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => openCell(row, column, cell)}
                              className={
                                cell.text
                                  ? 'text-[11px] leading-snug text-slate-900 underline decoration-dotted decoration-slate-300 underline-offset-2 hover:text-brand-700 dark:text-slate-50 dark:decoration-slate-600 dark:hover:text-brand-300'
                                  : 'tabular-nums text-slate-900 underline decoration-dotted decoration-slate-300 underline-offset-2 hover:text-brand-700 dark:text-slate-50 dark:decoration-slate-600 dark:hover:text-brand-300'
                              }
                              title={cell.detail ?? '点开看这一格的口径和来源'}
                            >
                              {formatCell(cell)}
                            </button>
                            {row.key === 'activeStop' && (
                              <span className="ml-1 text-[11px] text-amber-600 dark:text-amber-400">BI 原表</span>
                            )}
                          </>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <span>科次流失率 =（新增结课 + 新增停课 − 停课激活）÷ 辅导科次；先选科组/校区，再点事件看明细：</span>
          <select
            aria-label="流失明细科组"
            value={churnGroup}
            onChange={(event) => setChurnGroup(event.target.value as OpsMatrixColumn)}
            className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          >
            {board.columns.map((column) => (
              <option key={column} value={column}>
                {column}
              </option>
            ))}
          </select>
          {(
            [
              ['all', '全部事件'],
              ['finish', '新增结课'],
              ['stop', '新增停课'],
              ['active', '停课激活'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => void openChurn(key, churnGroup)}
              disabled={drillBusy}
              className="rounded-full border border-slate-200 px-2 py-0.5 tabular-nums text-slate-600 hover:border-brand-300 hover:text-brand-700 disabled:opacity-60 dark:border-slate-700 dark:text-slate-300 dark:hover:border-brand-700 dark:hover:text-brand-300"
            >
              {label}{' '}
              {key === 'all'
                ? board.churn.byColumn[churnGroup].finish +
                  board.churn.byColumn[churnGroup].stop +
                  board.churn.byColumn[churnGroup].reactivated
                : key === 'finish'
                  ? board.churn.byColumn[churnGroup].finish
                  : key === 'stop'
                    ? board.churn.byColumn[churnGroup].stop
                    : board.churn.byColumn[churnGroup].reactivated}
            </button>
          ))}
          <span className="text-slate-500 dark:text-slate-400">
            分母：{churnGroup}辅导科次 {board.churn.byColumn[churnGroup].subjects}
          </span>
        </div>
      </section>

      <Modal
        open={cellNote !== null}
        onClose={() => setCellNote(null)}
        title={cellNote ? cellNote.row.label + ' · ' + cellNote.column : '指标口径'}
        description={cellNote ? board.month + ' · ' + formatCell(cellNote.cell) : undefined}
        size="lg"
      >
        {cellNote && (
          <div className="space-y-4 text-sm text-slate-600 dark:text-slate-300">
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">这一格在算什么</p>
              <p className="mt-1 leading-6">{cellNote.row.hint}</p>
            </div>
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">口径与来源</p>
              <p className="mt-1 leading-6">
                {cellNote.cell.detail ?? '这一格是 BI 月度聚合值，原表没有更细的拆分说明。'}
              </p>
            </div>
            {!cellNote.cell.na && (
              <div>
                <button
                  type="button"
                  onClick={() => void openMetricDetail()}
                  disabled={detailBusy}
                  className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-60"
                >
                  {detailBusy
                    ? '正在读取明细…'
                    : cellNote.row.key.startsWith('service3s:')
                      ? '查看逐条教学明细'
                      : '查看这一格的明细'}
                </button>
                {detailError && (
                  <p role="alert" className="mt-2 text-xs leading-5 text-red-600 dark:text-red-400">
                    {detailError}{' '}
                    <button
                      type="button"
                      onClick={() => void openMetricDetail()}
                      disabled={detailBusy}
                      className="font-medium underline"
                    >
                      重试
                    </button>
                  </p>
                )}
              </div>
            )}
            {(cellNote.row.key === 'churn' || cellNote.row.key === 'activeStop') && (
              <div className="flex flex-wrap gap-2">
                {(cellNote.row.key === 'churn'
                  ? ([
                      ['all', '看全部事件明细'],
                      ['finish', '看新增结课明细'],
                      ['stop', '看新增停课明细'],
                      ['active', '看停课激活明细'],
                    ] as const)
                  : ([
                      ['stop', '看新增停课明细'],
                      ['active', '看停课激活明细'],
                    ] as const)
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      const column = cellNote.column;
                      setCellNote(null);
                      setChurnGroup(column);
                      void openChurn(key, column);
                    }}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    {label}（{cellNote.column}）
                  </button>
                ))}
              </div>
            )}
            <p className="text-[11px] leading-5 text-slate-500 dark:text-slate-400">
              明细按来源粒度展示：3S 和流失事件可看到逐条记录；BI
              只回汇总的指标，展示已落库的事实与字段，并标明本地没有逐条原始记录。
            </p>
          </div>
        )}
      </Modal>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <StructureCard
          title={'营业收入 · ' + board.revenue.month}
          hint="BI「财务类-营业收入」，按产品结构"
          total={board.revenue.total}
          slices={board.revenue.byProduct}
          tone="brand"
          onOpen={onOpenView ? () => onOpenView('revenue', board.revenue.month) : undefined}
          actionLabel="去收入与回款"
        />
        <StructureCard
          title={'现金流 · 按产品 · ' + board.cashflow.month}
          hint="BOSS 个人业绩统计的「总业绩」"
          total={board.cashflow.total}
          slices={board.cashflow.byProduct}
          tone="sky"
          negativeNote={CASH_NEGATIVE_NOTE}
          onOpen={onOpenCashflow ? () => onOpenCashflow(board.cashflow.month) : undefined}
          actionLabel="去续费合同业绩"
        />
        <StructureCard
          title="现金流 · 按合同类型"
          hint="续费合同 / 新签合同"
          total={board.cashflow.total}
          slices={board.cashflow.byContract}
          tone="amber"
          negativeNote={CASH_NEGATIVE_NOTE}
          onOpen={onOpenCashflow ? () => onOpenCashflow(board.cashflow.month) : undefined}
          actionLabel="去续费合同业绩"
        />
        <StructureCard
          title="现金流 · 按业绩部门"
          hint="业绩人员的归属部门"
          total={board.cashflow.total}
          slices={board.cashflow.byDepartment ?? board.cashflow.byOrg}
          tone="emerald"
          negativeNote={CASH_NEGATIVE_NOTE}
          onOpen={onOpenCashflow ? () => onOpenCashflow(board.cashflow.month) : undefined}
          actionLabel="去续费合同业绩"
        />
      </div>
      <p className="-mt-1 text-[11px] leading-5 text-slate-500 dark:text-slate-400">
        现金流是 BOSS 全部门「总业绩」，续费分析里的学管现金流只算学管名册，两者差额是非学管签单，不是数据打架。
      </p>

      <section className="glass-surface rounded-2xl border p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-medium text-slate-700 dark:text-slate-200">教学服务 3S · {board.month}</h3>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              教学平台（teaching）四张表，按上课日期归月；阶段评估按学期发布，同一学期各月看到的是同一批数。
              {board.service?.syncedAt ? '上次同步 ' + board.service.syncedAt : '还没从教学平台同步过'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenView && (
              <button
                type="button"
                onClick={() => onOpenView('service3s', board.month)}
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                查看 3S 明细 →
              </button>
            )}
            <button
              onClick={() => void syncService()}
              disabled={serviceBusy}
              className="rounded-lg bg-brand-600 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-60"
            >
              {serviceBusy ? '同步中…' : '从教学平台同步'}
            </button>
          </div>
        </div>

        {(tokenSaved === false || (board.service?.blocks ?? []).some((block) => block.status === 'auth_expired')) && (
          <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[11px] leading-5 text-amber-700 dark:bg-amber-950/30 dark:text-amber-300">
            <p>
              还没连上教学平台。到
              <Link to="/renewal/upload" className="mx-1 font-medium underline">
                数据同步中心
              </Link>
              用数据平台账号登录一次（BI / BOSS / 教学平台共用同一套账号），登录态会存到工作台，这里不用再单独贴
              token；登录后回来点「从教学平台同步」即可。过期了同样在那边重登一次。
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                type="password"
                value={tokenDraft}
                onChange={(event) => setTokenDraft(event.target.value)}
                placeholder="也可以直接粘贴 access-token"
                className="w-64 rounded-lg border border-amber-200 bg-white px-2 py-1 text-xs text-slate-700 dark:border-amber-900/50 dark:bg-slate-900 dark:text-slate-200"
              />
              <button
                onClick={() => void syncService()}
                disabled={serviceBusy || tokenDraft.trim().length < 8}
                className="rounded-lg bg-amber-600 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-50"
              >
                保存并同步
              </button>
            </div>
          </div>
        )}

        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {(board.service?.blocks ?? []).map((block) => {
            const failed = block.status === 'auth_expired' || block.status === 'failed';
            return (
              <div key={block.code} className="rounded-xl border border-slate-100 p-3 dark:border-slate-800">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-300">{block.label}</p>
                  <p className="text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                    {block.rate === null ? '—' : pct2(block.rate)}
                  </p>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  <div
                    className="h-full rounded-full bg-brand-500"
                    style={{ width: Math.max(0, Math.min(100, block.rate ?? 0)) + '%' }}
                  />
                </div>
                <p className="mt-1.5 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                  {block.must === null
                    ? '待同步'
                    : block.rateLabel + ' ' + (block.uploaded ?? 0) + ' / ' + block.must + ' · ' + block.rows + ' 行'}
                </p>
                {failed && (
                  <p className="mt-1 text-[11px] leading-4 text-amber-600 dark:text-amber-400">
                    {block.status === 'auth_expired'
                      ? '登录态失效：去「数据接入」页重新登录教学平台后再同步'
                      : (block.message ?? '同步失败')}
                  </p>
                )}
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-[11px] text-slate-500 dark:text-slate-400">
          课堂反馈 /
          课前备课的分母是当月课次数；个辅方案按计划条数；阶段评估按学期应考核科次，率的分子是按时完成科次（考核率），不是覆盖率。当月没上完的课还没到截止日，率会偏低，月过完再看才准。
        </p>
      </section>
      <section className="glass-surface rounded-2xl border p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h3 className="text-base font-medium text-slate-700 dark:text-slate-200">课时消耗按月</h3>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              BI 个性化辅导明细逐月落库，切月份看的是那个月自己的数
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {board.month}：{monthHours === null ? '—' : monthHours.toFixed(2) + ' h'}
              {monthSubjects !== null ? ' · ' + monthSubjects + ' 科次' : ''}
              {monthStudents !== null ? ' · ' + monthStudents + ' 人' : ''}
            </p>
            {onOpenView && (
              <button
                type="button"
                onClick={() => onOpenView('consumption', board.month)}
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                去课时与产能 →
              </button>
            )}
          </div>
        </div>
        <div className="mt-4 flex items-end gap-3">
          {board.consumption.months.map((item, index) => {
            const hours = board.consumption.hours[index] ?? 0;
            const active = item === board.month;
            return (
              <button
                key={item}
                onClick={() => void pickMonth(item)}
                className="group flex min-w-0 flex-1 flex-col items-center"
                title={
                  item +
                  '：' +
                  hours.toFixed(2) +
                  ' h' +
                  (item === board.month && partialMonth ? '（月未过完，截至 ' + board.dataThrough + '）' : '')
                }
              >
                <div className="flex h-24 w-full items-end">
                  <div
                    className={
                      'w-full rounded-t ' +
                      (active ? 'bg-brand-500' : 'bg-slate-200 group-hover:bg-brand-300 dark:bg-slate-700')
                    }
                    style={{ height: Math.max(4, (hours / maxHours) * 100) + '%' }}
                  />
                </div>
                {/* 月份文字不许换行、上下两行各留固定高度：各柱子的起点只由 h-24 决定。 */}
                <span
                  className={
                    'mt-1 flex h-4 items-center gap-1 whitespace-nowrap text-[11px] tabular-nums ' +
                    (active ? 'text-brand-700 dark:text-brand-300' : 'text-slate-500 dark:text-slate-400')
                  }
                >
                  {Number(item.slice(5)) + ' 月'}
                  {active && partialMonth && (
                    <span className="rounded bg-amber-50 px-1 text-[9px] font-medium leading-4 text-amber-600 dark:bg-amber-950/40 dark:text-amber-300">
                      进行中
                    </span>
                  )}
                </span>
                <span className="flex h-4 items-center whitespace-nowrap text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                  {hours.toFixed(0)} h
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {drill && <DrillModal drill={drill} onClose={() => setDrill(null)} />}
      {reportId === null && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400">没有批次也能看月度矩阵；排课与断档仍按批次算。</p>
      )}
    </div>
  );
}
