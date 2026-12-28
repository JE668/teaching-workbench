import { useState } from 'react';
import type React from 'react';
import { Card, CardBody } from '../ui/Card';
import KpiCard from '../renewal/KpiCard';
import { pct } from '../../lib/renewal';
import { ColumnAxis, Donut, StackedColumns, BiStat } from '../renewal/bi/BiCharts';
import DrillDrawer, { type DrillPayload } from '../renewal/bi/DrillDrawer';
import { downloadCsv } from '../../lib/exportCsv';
import { fetchPerfDeals, schoolYearStartOf } from '../../lib/operations';
import { wan2 as wan, yuanSmall as tiny } from '../../lib/money';
import type { OpsRevenue, OpsRevenueBucket, OpsRevenuePerson, OpsRevenueStudent, OperationsTrend } from '../../lib/operations';

/**
 * 合同业绩视图（原误标为「营业收入」）。
 *
 * 口径：新签 + 续费 = 业绩人员业绩快照的合同确认额，退费单列、不冲减。
 * 个人业绩不是财务确认的营业收入；正确营业收入源接入前只展示明确的合同业绩，不冒用营业收入或编造同比。
 */

/** 卡片头：CardHeader 只认 title/description 属性，children 会被丢掉，这里自己写一个能放右侧小字的版本 */
function Head({ title, description, right }: { title: string; description?: string; right?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 px-6 pb-2 pt-6">
      <div>
        <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">{title}</h3>
        {description ? <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{description}</p> : null}
      </div>
      {right}
    </div>
  );
}

const SKY = '#0ea5e9';
const PURPLE = '#8b5cf6';
const GREEN = '#16a34a';
const GRAY = '#94a3b8';
const RED = '#ef4444';

/* 金额一律两位小数，一万以下回落成元，规则在 lib/money.ts，别在这一页另写一份 */

function ExportButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
    >
      {label}
    </button>
  );
}

/** 条形榜的一行；tag 是名字后面的小标记（比如非学管），只影响显示，不参与点位 */
type BarRow = OpsRevenueBucket & { tag?: string };

/** 金额条形榜：签单人 / 产品 / 年级共用；传 onPick 才可点（点开看这一项的合同明细） */
function AmountBars({ rows, color, maxItems = 8, onPick }: {
  rows: BarRow[];
  color: string;
  maxItems?: number;
  onPick?: (label: string) => void;
}) {
  const shown = rows.slice(0, maxItems);
  const max = Math.max(1, ...shown.map(row => Math.abs(row.amount)));
  return (
    <ul className="space-y-2.5">
      {shown.map(row => {
        const body = (
          <>
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="flex min-w-0 items-baseline gap-1">
                <span className="truncate text-slate-600 dark:text-slate-300">{row.label}</span>
                {row.tag && (
                  <span className="shrink-0 rounded bg-slate-100 px-1 text-[11px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">{row.tag}</span>
                )}
              </span>
              <span className={'shrink-0 tabular-nums font-medium ' + (row.amount < 0 ? 'text-red-600' : 'text-slate-700 dark:text-slate-200')}>
                {tiny(row.amount)}
                <span className="ml-1 text-[11px] font-normal text-slate-500">{row.contracts} 份</span>
              </span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div className="h-full rounded-full" style={{ width: (Math.abs(row.amount) / max) * 100 + '%', backgroundColor: row.amount < 0 ? RED : color }} />
            </div>
          </>
        );
        return (
          <li key={row.label}>
            {onPick ? (
              <button
                type="button"
                onClick={() => onPick(row.label)}
                title={'查看 ' + row.label + ' 的合同明细（' + row.contracts + ' 份合同'
                  + (row.detailRows > row.contracts ? ' / ' + row.detailRows + ' 行明细' : '') + '）'}
                className="-mx-1 w-full rounded-lg px-1 py-0.5 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60"
              >
                {body}
              </button>
            ) : body}
          </li>
        );
      })}
      {shown.length === 0 && <li className="py-4 text-center text-sm text-slate-500">暂无数据</li>}
    </ul>
  );
}

export default function RevenueView({
  data,
  trend,
  reportId,
}: {
  data: OpsRevenue;
  trend?: OperationsTrend | null;
  reportId?: number | null;
}) {
  const [drill, setDrill] = useState<DrillPayload | null>(null);
  const [loadingKey, setLoadingKey] = useState<string | null>(null);

  // 本学年累计：9 月 1 日起，只加各月「合同确认额」，不把现金流/收款混进来。
  // trend 已按「同一统计月只留最新批次」去重，直接按月相加不会重复。
  const currentPoint = trend?.points.find(point => point.reportId === reportId)
    ?? (trend && trend.points.length > 0 ? trend.points[trend.points.length - 1] : null);
  const currentMonth = currentPoint?.month ?? null;
  const schoolStart = schoolYearStartOf(currentMonth);
  const schoolPoints = schoolStart && currentMonth
    ? trend!.points.filter(point => point.month >= schoolStart && point.month <= currentMonth)
    : [];
  const schoolTotal = schoolPoints.reduce((sum, point) => sum + point.revenue, 0);
  const schoolContracts = schoolPoints.reduce((sum, point) => sum + point.contracts, 0);

  const productData = data.byProduct.slice(0, 4).map((item, index) => ({
    label: item.label,
    value: Math.max(item.amount, 0),
    color: [SKY, PURPLE, GREEN, GRAY][index % 4],
  }));
  const grades = data.byGrade.slice(0, 10);
  const gradeItems = grades.map(item => ({
    label: item.label,
    segments: [{ label: item.label, value: Math.max(item.amount, 0), color: PURPLE }],
  }));
  const netRate = data.total > 0 ? data.newAmount / data.total * 100 : null;
  /**
   * 签单人榜：学管和「其他签单人」（代签、教务代录）排在同一张榜上 ——
   * 经营看板要看到门店的钱到底是谁签的，把它单列成一小段反而看不全。
   * 非学管的行带一个小标记，免得跟学管考核混着读。
   */
  // 金额为 0 的签单人（只有班课 / 赠送合同）不进榜，否则榜底一排「0 元」占地方
  const signerBars: BarRow[] = data.byPerson
    .filter(row => row.amount !== 0)
    .map(row => ({
      label: row.person,
      amount: row.amount,
      contracts: row.contracts,
      detailRows: row.detailRows,
      ...(row.isManager ? {} : { tag: '非学管' }),
    }));
  const SIGNER_MAX = 12;
  const signerHidden = Math.max(0, data.byPerson.length - Math.min(signerBars.length, SIGNER_MAX));
  const topContracts = data.topStudents.slice(0, 10);

  /** 跨批次收入走势：同一统计月只取最新一份，最近 6 期 */
  const eras = (trend?.points ?? []).slice(-6);
  const eraRevenue = eras.filter(point => point.revenue > 0);
  const eraItems = eraRevenue.map(point => ({
    label: point.month.split('-')[1] + '月',
    segments: [{ label: '合同业绩（未扣退费）', value: point.revenue, color: SKY }],
  }));
  const hasEra = eras.length > 1;
  const sparkline = (trend?.points ?? []).slice(-8).map(point => point.revenue);

  /** 点开合同级明细：一个学生多笔会分行列出，比学管维度的汇总更能解释「钱从哪来」 */
  async function openDeals(key: string, title: string, subtitle: string, opts: { person?: string; keyword?: string }) {
    if (!reportId) return;
    setLoadingKey(key);
    try {
      const rows = await fetchPerfDeals(reportId, opts);
      setDrill({ kind: 'perf', title, subtitle, rows });
    } catch {
      setDrill({ kind: 'perf', title, subtitle: '明细读取失败，稍后重试', rows: [] });
    } finally {
      setLoadingKey(null);
    }
  }

  return (
    <div className="space-y-5">
      <p role="note" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs leading-relaxed text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-300">
        口径校对：这里统计的是个人业绩的新签 + 续费合同额，不等于财务确认的营业收入。当前未接入教学服务确认收入源，因此暂不展示营业收入同比与增长率；以下数字只用于合同业绩分析。
      </p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <KpiCard label="本学年合同业绩（未扣退费）" value={schoolStart ? wan(schoolTotal) : '—'}
          hint={schoolStart
            ? schoolStart + '-01 起 · ' + schoolPoints.length + ' 个月 · 合同 ' + schoolContracts + ' 份'
            : '跨批次趋势还没加载，先看当月'}
          tone="emerald" />
        <KpiCard label="当月合同业绩（未扣退费）" value={wan(data.total)}
          hint={(currentMonth ? currentMonth + ' · ' : '') + '合同 ' + data.contracts + ' 份 · 覆盖 ' + data.students + ' 名学生'
            + (data.detailRows > data.contracts ? ' · 明细 ' + data.detailRows + ' 行' : '')}
          sparkline={sparkline.length > 1 ? sparkline : undefined}
          tone="amber" />
        <KpiCard label="单均合同额" value={wan(data.avgOrder)}
          hint={'分母 = ' + data.contracts + ' 份合同'
            + (data.zeroContracts > 0 ? '（含 ' + data.zeroContracts + ' 份零金额）' : '')
            + ' · 续费 ' + wan(data.renewAmount)} tone="sky" />
        <KpiCard label="退费金额" value={wan(Math.abs(data.refundAmount))}
          hint={'退费率 ' + pct(data.refundRate) + '（占新签+续费）· 单独列，不冲减合同业绩'} tone={Math.abs(data.refundAmount) > 0 ? 'red' : 'slate'} />
        <KpiCard label="新签占比" value={pct(netRate)}
          hint={data.source === 'live' ? '实时业绩快照' + (data.syncedAt ? ' · ' + data.syncedAt.slice(5, 16) : '') : '业绩尚未同步 · 请到经营看板同步 BOSS'} tone="violet" />
      </div>

      <Card>
        <Head
          title="合同业绩构成"
          description="新签 + 续费 = 合同业绩（未扣退费；合同确认口径，不是收款；退费单列，不冲减；本学年累计只加这一列）"
          right={<p className="text-[11px] text-slate-500 dark:text-slate-400">现金流看板数的是到账，这里数的是合同额，两者本来就会差</p>}
        />
        <CardBody>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            <BiStat label="新签合同额" value={wan(data.newAmount)} hint={pct(netRate) + ' 的合同业绩'} tone="sky" />
            <BiStat label="续费合同额" value={wan(data.renewAmount)} hint="续费合同（含预存转化）" tone="emerald" />
            <BiStat label="退费（单列）" value={wan(Math.abs(data.refundAmount))} hint={'退费率 ' + pct(data.refundRate) + ' · 不冲减合同业绩'} tone="amber" />
            <BiStat label="合同业绩（未扣退费）" value={wan(data.total)} hint="新签 + 续费" tone="amber" />
          </div>
        </CardBody>
      </Card>

      {hasEra && (
        <Card>
          <Head
            title="跨批次合同业绩对照"
            description="同一个月有多份批次时只取最新一份；柱高 = 该期合同业绩（未扣退费）"
            right={
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-500 dark:text-slate-400">最近 {eras.length} 期</span>
                <ExportButton label="导出 CSV" onClick={() => downloadCsv('经营看板-合同业绩走势',
                  [
                    { label: '统计月', value: row => row.month },
                    { label: '批次', value: row => row.reportId },
                    { label: '合同业绩（未扣退费）', value: row => row.revenue },
                    { label: '合同数', value: row => row.contracts },
                    { label: '学生数', value: row => row.students },
                    { label: '课时', value: row => row.actualHours },
                    { label: '数据源', value: row => (row.revenueSource === 'live' ? 'BOSS 实时快照' : '未同步') },
                  ], eras)} />
              </div>
            }
          />
          <CardBody>
            <StackedColumns items={eraItems} height={170} formatValue={value => wan(value)} unit="元" />
            <ColumnAxis labels={eraRevenue.map(point => point.month.split('-')[1] + '月')} />
            <ul className="mt-3 grid gap-2 text-[11px] text-slate-500 dark:text-slate-400 sm:grid-cols-2 lg:grid-cols-3">
              {eras.map(point => (
                <li key={point.reportId} className="flex items-baseline justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 dark:bg-slate-800/60">
                  <span className="truncate">
                    {point.month}
                    <span className="ml-1 text-slate-500 dark:text-slate-400">#{point.reportId}</span>
                  </span>
                  <span className="shrink-0 tabular-nums">{wan(point.revenue)} · {point.contracts} 份</span>
                </li>
              ))}
            </ul>
            {trend?.note ? <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">{trend.note}</p> : null}
          </CardBody>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Card>
          <Head title="产品结构" description="按合同确认额（新签 + 续费），退费不冲减产品合同业绩" />
          <CardBody>
            <Donut data={productData} centerValue={wan(data.total)} centerLabel="合同业绩"
              formatValue={(value) => wan(value)} />
            {data.byProduct.some(item => item.amount < 0) && (
              <ul className="mt-3 space-y-1 border-t border-slate-100 pt-2 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-500">
                {data.byProduct.filter(item => item.amount < 0).map(item => (
                  <li key={item.label} className="flex justify-between">
                    <span>{item.label}（含退费）</span>
                    <span className="tabular-nums text-red-500">{wan(item.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card className="min-w-0">
          <Head title="年级贡献" description={'合同金额前 ' + grades.length + ' 个年级'} />
          <CardBody>
            {/* 十个年级挤在 310px 里，柱子和年级名都会被压成两个字；手机上给一个可以横向滑动的画布。 */}
            <div className="-mx-1 overflow-x-auto px-1">
              <div className="min-w-[420px]">
                <StackedColumns items={gradeItems} height={190} formatValue={value => wan(value)} unit="元" />
                <ColumnAxis labels={grades.map(item => item.label)} />
              </div>
            </div>
          </CardBody>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Card>
          <Head
            title="签单人合同业绩榜"
            description="学管和其他签单人（代签、教务代录）都在同一张榜上；点名字看这一位的合同级明细"
            right={<ExportButton label="导出签单人明细" onClick={() => downloadCsv('经营看板-签单人业绩',
              [
                { label: '签单人', value: (row: OpsRevenuePerson) => row.person },
                { label: '角色', value: (row: OpsRevenuePerson) => (row.isManager ? '学管' : '非学管') },
                { label: '合同业绩（未扣退费）', value: (row: OpsRevenuePerson) => row.amount },
                { label: '合同数', value: (row: OpsRevenuePerson) => row.contracts },
                { label: '退费', value: (row: OpsRevenuePerson) => row.refund },
              ], data.byPerson)} />}
          />
          <CardBody>
            <AmountBars rows={signerBars} color={SKY} maxItems={SIGNER_MAX}
              onPick={(label) => {
                const row = data.byPerson.find(item => item.person === label);
                openDeals((row?.isManager ? 'mgr:' : 'psn:') + label,
                  (row?.isManager ? '学管合同明细 · ' : '签单人合同明细 · ') + label,
                  row?.isManager ? '点击前的汇总口径：合同确认金额' : '非学管签单（代签 / 教务代录）', { person: label });
              }} />
            {loadingKey && (
              <p className="mt-2 text-[11px] text-slate-500">正在取 {loadingKey.replace(/^(mgr|psn):/, '')} 的合同明细…</p>
            )}
            {signerHidden > 0 && (
              <p className="mt-3 text-[11px] text-slate-500 dark:text-slate-400">
                另有 {signerHidden} 位签单人没进榜（金额为 0 或排在 {SIGNER_MAX} 名之后），导出的 CSV 是全部 {data.byPerson.length} 位
              </p>
            )}
          </CardBody>
        </Card>

        <Card>
          <Head
            title="TOP 合同业绩"
            description={'单份合同金额最高的 ' + topContracts.length + ' 份，同一学生多笔会分别列出'}
            right={<ExportButton label="导出明细" onClick={() => downloadCsv('经营看板-TOP合同业绩',
              [
                { label: '学生', value: (row: OpsRevenueStudent) => row.student },
                { label: '年级', value: (row: OpsRevenueStudent) => row.grade },
                { label: '产品', value: (row: OpsRevenueStudent) => row.product },
                { label: '学管', value: (row: OpsRevenueStudent) => row.manager },
                { label: '合同金额', value: (row: OpsRevenueStudent) => row.amount },
              ], data.topStudents)} />}
          />
          <CardBody className="px-0 pb-2 pt-0">
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {topContracts.map(row => (
                <li key={row.student + row.grade + row.amount}>
                  <button
                    type="button"
                    onClick={() => openDeals('stu:' + row.student, '学生合同明细 · ' + row.student, '同一学生多笔会分行列出', { keyword: row.student })}
                    className="flex w-full items-center gap-3 px-5 py-2 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-slate-700 dark:text-slate-200">{row.student}</p>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{row.grade} · {row.product} · {row.manager}</p>
                    </div>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-800 dark:text-slate-100">{wan(row.amount)}</span>
                  </button>
                </li>
              ))}
              {topContracts.length === 0 && (
                <li className="px-5 py-6 text-center text-sm text-slate-500">这份批次没有业绩明细</li>
              )}
            </ul>
          </CardBody>
        </Card>
      </div>

      {/* 口径是解释，不是主内容：默认折起来，省掉三行灰字把页面拖长 */}
      <details className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
        <summary className="cursor-pointer select-none font-medium text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200">
          口径说明（合同怎么数、和续费看板差在哪）
        </summary>
      <p className="mt-1">
        {'合同按「业绩人员 + 学生 + 年级 + 合同类型」去重：一个学生一次续了 1对1 和 1对多，'
          + '业绩表里是两行、但只签了一份合同，所以合同数总小于明细行数。续费看板的现金流合同数用的是同一条去重规则，'
          + '但只数「学管名册内 + 当月有续费金额」的合同；这里的范围是全部签单人，含赠课与退费合同，所以这边的数一定大于那边。'
          + '产品结构按行拆分统计，同一份合同会在它涉及的每个产品里各算一次。'}
      </p>
      </details>

      <DrillDrawer payload={drill} onClose={() => setDrill(null)} />
    </div>
  );
}
