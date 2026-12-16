import { useMemo, useState } from 'react';
import { Banknote, CircleHelp, Download, FileSpreadsheet, Receipt } from 'lucide-react';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { EmptyState } from '../../components/ui/EmptyState';
import KpiCard, { type KpiFreshness } from './KpiCard';
import { downloadCsv } from '../../lib/exportCsv';
import {
  RECON_GAP_KIND_META,
  RECON_TIER_META,
  type ReconGapLine,
  type ReconLineDto,
  type RenewalRecon,
} from '../../lib/renewal';

/**
 * 业绩对账 · 三档。
 *
 * 为什么必须三档而不是「对得上/对不上」：
 *   差额里有相当一部分是可解释的（预存转化），剩下的才是真需要人工核的。
 *   合成一个数会让学管没法判断该不该动它；分三档后「待确认」是唯一需要动作的格子。
 */

const CNY = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', maximumFractionDigits: 0 });
// 「业绩人员」带工号（林碧桃(X138492)），差额行里的归人可能只有姓名；比较前统一去掉尾部括注。
function barePerson(value: string | null | undefined): string {
  const text = (value ?? '').replace(/[（(][^）)]*[)）]\s*$/, '').trim();
  return text || '未记录';
}

function fmtMoney(n: number): string {
  return CNY.format(n);
}

interface Props {
  recon: RenewalRecon;
  freshness?: KpiFreshness;
}

function TierRow({ line, total }: { line: ReconLineDto; total: number }) {
  const meta = RECON_TIER_META[line.tier];
  const pct = total > 0 ? Math.min(100, Math.max(0, (line.amount / total) * 100)) : 0;
  return (
    <div className="space-y-1.5" data-testid={"tier-" + line.tier}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-200">
          <span aria-hidden className={'h-2 w-2 rounded-full ' + meta.className} />
          {line.label}
          <Badge variant={line.tier === 'pending' ? 'warning' : line.tier === 'explained' ? 'info' : 'brand'}>
            {meta.label}
          </Badge>
        </span>
        <span className="tabular-nums text-sm font-semibold text-slate-800 dark:text-slate-100">{fmtMoney(line.amount)}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
        <div className={'h-2 ' + meta.className} style={{ width: pct + '%' }} />
      </div>
      <ul className="space-y-0.5 text-xs text-slate-400 dark:text-slate-500">
        {line.evidence.map(item => <li key={item}>{item}</li>)}
      </ul>
    </div>
  );
}

/**
 * 拆解的一行：学生 / 归谁 / 产品 / 金额 / 为什么算在计划外。
 * 学生名可能重名（真实数据里有 3 个「陈思源」式重名），所以 key 带上金额与产品，不靠姓名唯一。
 */
function GapRow({ line }: { line: ReconGapLine }) {
  const meta = RECON_GAP_KIND_META[line.kind];
  return (
    <tr data-testid={"gap-" + line.kind}>
      <td className="py-2 font-medium text-slate-700 dark:text-slate-200">{line.student}</td>
      <td className="py-2 text-slate-500 dark:text-slate-400">{line.person || '—'}</td>
      <td className="py-2 text-slate-500 dark:text-slate-400">{line.productType || '—'}</td>
      <td className="py-2">
        <span className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
          <span aria-hidden className={'h-1.5 w-1.5 rounded-full ' + meta.className} />
          {meta.label}
        </span>
      </td>
      <td className="py-2 text-right tabular-nums font-semibold text-slate-800 dark:text-slate-100">
        {fmtMoney(line.amount)}
      </td>
      <td className="py-2 text-xs text-slate-400 dark:text-slate-500">{line.reason}</td>
    </tr>
  );
}

export default function ReconciliationView({ recon, freshness }: Props) {
  const hasData = recon.byPerson.length > 0 || recon.perfTotal !== 0 || recon.subjectRenewedHours !== 0;

  if (!hasData) {
    return (
      <Card className="h-full">
        <CardHeader title="业绩对账" description="业绩 ↔ 续课 三档" icon={<Receipt className="h-5 w-5" />} />
        <CardBody className="p-4">
          <EmptyState
            icon={<Receipt className="h-7 w-7" />}
            title="本批次没有可用于对账的业绩或科次数据"
            description="这个统计月的批次里没有可对账的业绩与续科记录：个人业绩与续科率两侧至少要有金额或课时。先确认该月批次已导入。"
          />
        </CardBody>
      </Card>
    );
  }

  const total = recon.perfTotal || 0;
  const pendingLine = recon.lines.find(l => l.tier === 'pending');
  const gapBreakdown = recon.gapBreakdown ?? [];
  const gapTotal = gapBreakdown.reduce((sum, line) => sum + line.amount, 0);
  const [kindFilter, setKindFilter] = useState<ReconGapLine['kind'] | 'all'>('all');
  const [personFilter, setPersonFilter] = useState('all');
  const [gapSort, setGapSort] = useState<'amount-desc' | 'amount-asc' | 'student'>('amount-desc');

  // 拆解表要能回答两个问题：这类差额一共多少（成因筛选）、先核哪几笔（金额排序）。
  const kindCounts = useMemo(() => {
    const map = new Map<ReconGapLine['kind'], { count: number; amount: number }>();
    for (const line of gapBreakdown) {
      const cur = map.get(line.kind) ?? { count: 0, amount: 0 };
      map.set(line.kind, { count: cur.count + 1, amount: cur.amount + line.amount });
    }
    return map;
  }, [gapBreakdown]);

  const shownGaps = useMemo(() => {
    const list = gapBreakdown.filter(line =>
      (kindFilter === 'all' || line.kind === kindFilter)
      && (personFilter === 'all' || barePerson(line.person) === personFilter),
    );
    return [...list].sort((a, b) =>
      gapSort === 'student'
        ? a.student.localeCompare(b.student, 'zh-Hans-CN')
        : gapSort === 'amount-asc'
          ? a.amount - b.amount
          : b.amount - a.amount,
    );
  }, [gapBreakdown, kindFilter, gapSort, personFilter]);

  const shownGapTotal = shownGaps.reduce((sum, line) => sum + line.amount, 0);
  const personGapCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of gapBreakdown) map.set(barePerson(line.person), (map.get(barePerson(line.person)) ?? 0) + 1);
    return map;
  }, [gapBreakdown]);
  const gapPersons = useMemo(
    () => Array.from(new Set(gapBreakdown.map(line => barePerson(line.person)))).sort((a, b) => a.localeCompare(b, 'zh-Hans-CN')),
    [gapBreakdown],
  );

  function exportGaps() {
    if (shownGaps.length === 0) return;
    downloadCsv('续费差额拆解-' + shownGaps.length + '条.csv', [
      { label: '学生', value: (line: ReconGapLine) => line.student },
      { label: '归人', value: (line: ReconGapLine) => line.person },
      { label: '产品', value: (line: ReconGapLine) => line.productType },
      { label: '成因', value: (line: ReconGapLine) => RECON_GAP_KIND_META[line.kind].label },
      { label: '金额', value: (line: ReconGapLine) => line.amount },
      { label: '说明', value: (line: ReconGapLine) => line.reason },
    ], shownGaps);
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <KpiCard
          label="业绩合计"
          value={fmtMoney(recon.perfTotal)}
          tone="brand"
          freshness={freshness}
          icon={<Banknote className="h-4 w-4" />}
          hint={recon.byPerson.length + ' 位业绩人员 · 全额计入'}
        />
        <KpiCard
          label="续科率侧续出"
          value={recon.subjectRenewedHours + 'h'}
          tone="sky"
          freshness={freshness}
          icon={<FileSpreadsheet className="h-4 w-4" />}
          hint="续科率明细「续费小时」合计"
        />
        <KpiCard
          label="待确认差额"
          value={fmtMoney(recon.pending)}
          tone="amber"
          freshness={freshness}
          icon={<CircleHelp className="h-4 w-4" />}
          hint="不进任何 KPI，等人工核对"
        />
        <KpiCard
          label="可解释差额"
          value={fmtMoney(recon.lines.find(l => l.tier === 'explained')?.amount ?? 0)}
          tone="emerald"
          freshness={freshness}
          icon={<Receipt className="h-4 w-4" />}
          hint="预存转化 · 不进续生率表属正常"
        />
      </div>

      <Card>
        <CardHeader
          title="三档对账"
          description="可解释与待确认必须分开看：只有「待确认」需要动作"
          icon={<Receipt className="h-5 w-5" />}
        />
        <CardBody className="space-y-5 p-4">
          {recon.lines.map(line => <TierRow key={line.tier} line={line} total={total} />)}
          {pendingLine && pendingLine.amount !== 0 && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700 dark:bg-amber-950/30 dark:text-amber-300">
              待确认差额 {fmtMoney(pendingLine.amount)} 暂不并入业绩口径与续生率口径。
              核清后在「学管业绩」里用目标覆盖修正，不要把差额摊进预存转化。
            </p>
          )}
        </CardBody>
      </Card>

      {gapBreakdown.length > 0 && (
        <Card>
          <CardHeader
            title="差额拆解 · 学生级"
            description={`${gapBreakdown.length} 条 · 合计 ${fmtMoney(gapTotal)} · 每条都能落到具体学生`}
            icon={<CircleHelp className="h-5 w-5" />}
            action={(
              <button
                type="button"
                onClick={exportGaps}
                disabled={shownGaps.length === 0}
                title="导出当前成因筛选下的拆解（不是全部）"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" aria-hidden />
                导出 {shownGaps.length} 条
              </button>
            )}
          />
          <CardBody className="space-y-3 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setKindFilter('all')}
                aria-pressed={kindFilter === 'all'}
                className={'rounded-full px-2.5 py-1 text-xs ' + (kindFilter === 'all' ? 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900' : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300')}
              >
                全部 {gapBreakdown.length}
              </button>
              {(Object.keys(RECON_GAP_KIND_META) as ReconGapLine['kind'][]).map(kind => {
                const stat = kindCounts.get(kind);
                if (!stat) return null;
                const active = kindFilter === kind;
                return (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => setKindFilter(active ? 'all' : kind)}
                    aria-pressed={active}
                    title={RECON_GAP_KIND_META[kind].hint + ' · 合计 ' + fmtMoney(stat.amount)}
                    className={'flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs ' + (active ? 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900' : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300')}
                  >
                    <span aria-hidden className={'h-1.5 w-1.5 rounded-full ' + RECON_GAP_KIND_META[kind].className} />
                    {RECON_GAP_KIND_META[kind].label} {stat.count}
                  </button>
                );
              })}
              <select
                aria-label="拆解排序"
                value={gapSort}
                onChange={e => setGapSort(e.target.value as typeof gapSort)}
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              >
                <option value="amount-desc">金额从大到小</option>
                <option value="amount-asc">金额从小到大</option>
                <option value="student">按学生姓名</option>
              </select>
              <select
                aria-label="按归人筛选"
                value={personFilter}
                onChange={e => setPersonFilter(e.target.value)}
                className="ml-auto rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              >
                <option value="all">全部归人</option>
                {gapPersons.map(person => <option key={person} value={person}>{person}</option>)}
              </select>
              {personFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setPersonFilter('all')}
                  className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
                >
                  清空归人
                </button>
              )}
            </div>
            <p className="text-xs text-slate-400 dark:text-slate-500" role="status">
              筛出 {shownGaps.length} / 共 {gapBreakdown.length} 条 · 合计 {fmtMoney(shownGapTotal)}
            </p>
            <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500 dark:bg-slate-800/40 dark:text-slate-400">
              拆解口径：每名学生在「续费分配」里的计划额即本次预算。预算里没有的学生整笔记「无计划签约」，
              有预算但多签了小班/其他产品的逐条记「计划外产品」。低于预算的不算差额（那是没签满，不是多签）。
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-slate-500 dark:text-slate-400">
                  <tr className="border-b border-slate-200 dark:border-slate-700/60">
                    <th className="py-2 font-medium">学生</th>
                    <th className="py-2 font-medium">归人</th>
                    <th className="py-2 font-medium">产品</th>
                    <th className="py-2 font-medium">成因</th>
                    <th className="py-2 text-right font-medium">金额</th>
                    <th className="py-2 font-medium">说明</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {shownGaps.map(line => (
                    <GapRow key={line.student + '|' + line.productType + '|' + line.amount} line={line} />
                  ))}
                  {shownGaps.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-4 text-center text-xs text-slate-400 dark:text-slate-500">
                        当前筛选下没有差额，换个筛选看。
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-200 dark:border-slate-700/60">
                    <td className="py-2 text-xs text-slate-500 dark:text-slate-400" colSpan={4}>合计</td>
                    <td className="py-2 text-right tabular-nums font-semibold text-slate-800 dark:text-slate-100">
                      {fmtMoney(shownGapTotal)}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-400 dark:text-slate-500">
              {(Object.keys(RECON_GAP_KIND_META) as ReconGapLine['kind'][]).map(kind => (
                <li key={kind} className="flex items-center gap-1.5">
                  <span aria-hidden className={'h-1.5 w-1.5 rounded-full ' + RECON_GAP_KIND_META[kind].className} />
                  {RECON_GAP_KIND_META[kind].label}：{RECON_GAP_KIND_META[kind].hint}
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="按业绩人员"
            description="合同明细里的续费金额合计"
            icon={<Banknote className="h-5 w-5" />}
            action={(
              <button
                type="button"
                onClick={() => downloadCsv('续费对账-按业绩人员.csv', [
                  { label: '业绩人员', value: (row: RenewalRecon['byPerson'][number]) => row.person },
                  { label: '工号', value: (row: RenewalRecon['byPerson'][number]) => row.personNo },
                  { label: '合同数', value: (row: RenewalRecon['byPerson'][number]) => row.contracts },
                  { label: '续费金额', value: (row: RenewalRecon['byPerson'][number]) => row.amount },
                ], recon.byPerson)}
                disabled={recon.byPerson.length === 0}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" aria-hidden />
                导出
              </button>
            )}
          />
          <CardBody className="p-4">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-slate-500 dark:text-slate-400">
                <tr className="border-b border-slate-200 dark:border-slate-700/60">
                  <th className="py-2 font-medium">业绩人员</th>
                  <th className="py-2 font-medium">工号</th>
                  <th className="py-2 text-right font-medium">合同数</th>
                  <th className="py-2 text-right font-medium">续费金额</th>
                  <th className="py-2 text-right font-medium">差额</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {recon.byPerson.map(row => (
                  <tr key={row.person + '|' + (row.personNo ?? '')}>
                    <td className="py-2 font-medium text-slate-700 dark:text-slate-200">{row.person}</td>
                    <td className="py-2 tabular-nums text-xs text-slate-400 dark:text-slate-500">{row.personNo || '—'}</td>
                    <td className="py-2 text-right tabular-nums text-slate-500 dark:text-slate-400">{row.contracts}</td>
                    <td className="py-2 text-right tabular-nums font-semibold text-slate-800 dark:text-slate-100">{fmtMoney(row.amount)}</td>
                    <td className="py-2 text-right">
                      {(() => {
                        const person = barePerson(row.person);
                        const count = personGapCounts.get(person) ?? 0;
                        if (count === 0) return <span className="text-xs text-slate-300 dark:text-slate-600">—</span>;
                        const active = personFilter === person;
                        return (
                          <button
                            type="button"
                            onClick={() => setPersonFilter(active ? 'all' : person)}
                            aria-pressed={active}
                            aria-label={'看差额 ' + person}
                            title={'把上面的差额拆解筛到 ' + person}
                            className={'rounded-full px-2 py-0.5 text-xs tabular-nums ' + (active ? 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900' : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300')}
                          >
                            {count} 条
                          </button>
                        );
                      })()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="按产品类型" description="同一份明细按产品拆分" icon={<FileSpreadsheet className="h-5 w-5" />} />
          <CardBody className="p-4">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-slate-500 dark:text-slate-400">
                <tr className="border-b border-slate-200 dark:border-slate-700/60">
                  <th className="py-2 font-medium">产品类型</th>
                  <th className="py-2 text-right font-medium">合同数</th>
                  <th className="py-2 text-right font-medium">续费金额</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {recon.byProduct.map(row => (
                  <tr key={row.productType}>
                    <td className="py-2 font-medium text-slate-700 dark:text-slate-200">{row.productType}</td>
                    <td className="py-2 text-right tabular-nums text-slate-500 dark:text-slate-400">{row.contracts}</td>
                    <td className="py-2 text-right tabular-nums font-semibold text-slate-800 dark:text-slate-100">{fmtMoney(row.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
