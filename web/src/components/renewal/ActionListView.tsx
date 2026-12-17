import { useEffect, useMemo, useState } from 'react';
import { AlarmClock, Check, Copy, Download, PhoneCall, Users, Wallet } from 'lucide-react';
import { Badge } from '../../components/ui/Badge';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import KpiCard, { type KpiFreshness } from './KpiCard';
import { cn } from '../../lib/utils';
import { downloadCsv } from '../../lib/exportCsv';
import type { DepositCouponRow, DepositOverview, RenewalWindowRow } from '../../lib/renewal';
import { fetchActionLog, saveActionLog } from '../../lib/renewalActionLog';
import { fetchActionList } from '../../lib/renewalActionList';

/**
 * 今日该催名单 —— 把两张表里「今天就能打电话」的事合成一张清单。
 *   课时见底：在册科次剩余课时 ≤10h（≤5h 最急），来自续费窗口（renewal_remaining_hours）。
 *   定金未付：支付状态为「未支付」的定金券，来自预存（BOSS 定金券）。
 * 口径都在行里写明，不把两边的金额/课时相加；同一个学生两件事都有时打「两件事」标记，
 * 让学管一通电话把两件事一起谈。
 */

const ALL = '__all__';
const SELECT_CLASS = 'h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200';
/** 已催标记只存当天：第二天名单重来，昨天的「已催」不该继续压着今天的事 */
const CONTACTED_KEY = 'renewal.action.contacted.v1';

function todayKey(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
}

function readContacted(): Record<string, string> {
  const today = todayKey();
  try {
    const raw = window.localStorage.getItem(CONTACTED_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const kept: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (value === today) kept[key] = today;
    }
    // 顺手清掉隔天的旧标记，避免 localStorage 无限长
    if (Object.keys(kept).length !== Object.keys(parsed).length) {
      window.localStorage.setItem(CONTACTED_KEY, JSON.stringify(kept));
    }
    return kept;
  } catch {
    return {};
  }
}

type ActionKind = 'hours' | 'deposit';
type KindFilter = 'all' | 'hours' | 'deposit' | 'both';

interface ActionItem {
  key: string;
  kind: ActionKind;
  studentKey: string;
  studentName: string;
  studentId: string | null;
  owner: string;
  grade: string | null;
  subject: string | null;
  remainingHours: number | null;
  studentStatus: string | null;
  subjectStatus: string | null;
  amount: number | null;
  ageDays: number | null;
  useStatus: string | null;
  /** 同一学生是否另一张表也有事 */
  alsoOther: boolean;
  /** 排序键：越小越先打 */
  rank: number;
  advice: string;
}

function studentKeyOf(name: string | null, id: string | null): string {
  const clean = (name || '').trim();
  if (id) return 'id:' + id;
  return 'name:' + clean;
}

function fmtHours(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function money(value: number): string {
  return '¥' + value.toLocaleString('zh-CN');
}

/** 建券到今天的天数，与预存页同口径：解析失败按 0，不让 NaN 进制表 */
function couponAgeDays(createdAt: string | null): number {
  if (!createdAt) return 0;
  const created = Date.parse(createdAt);
  if (Number.isNaN(created)) return 0;
  const today = new Date();
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  return Math.max(0, Math.round((startOfToday - created) / 86400000));
}

function buildItems(windowRows: RenewalWindowRow[], depositRows: DepositCouponRow[]): ActionItem[] {
  const hoursKeys = new Set<string>();
  const depositKeys = new Set<string>();
  for (const row of windowRows) {
    if (row.remainingHours <= 10) hoursKeys.add(studentKeyOf(row.studentName, row.studentId));
  }
  for (const row of depositRows) {
    if (row.payStatus === '未支付') depositKeys.add(studentKeyOf(row.studentName, row.studentId));
  }

  const items: ActionItem[] = [];
  for (const row of windowRows) {
    if (row.remainingHours > 10) continue;
    const key = studentKeyOf(row.studentName, row.studentId);
    const urgent = row.remainingHours <= 5;
    items.push({
      key: 'hours:' + key + ':' + (row.subject || ''),
      kind: 'hours',
      studentKey: key,
      studentName: row.studentName,
      studentId: row.studentId,
      owner: row.manager || '未分配',
      grade: row.grade,
      subject: row.subject,
      remainingHours: row.remainingHours,
      studentStatus: row.studentStatus,
      subjectStatus: row.subjectStatus,
      amount: null,
      ageDays: null,
      useStatus: null,
      alsoOther: depositKeys.has(key),
      rank: urgent ? 0 : 1,
      advice: urgent ? '本周内约谈续科' : '排续科沟通',
    });
  }
  for (const row of depositRows) {
    if (row.payStatus !== '未支付') continue;
    const key = studentKeyOf(row.studentName, row.studentId);
    const age = row.createdAt ? couponAgeDays(row.createdAt) : 0;
    items.push({
      key: 'deposit:' + row.id,
      kind: 'deposit',
      studentKey: key,
      studentName: row.studentName || '未关联学生',
      studentId: row.studentId,
      owner: row.employee || '未分配',
      grade: row.grade || row.intendedGrade,
      subject: null,
      remainingHours: null,
      studentStatus: null,
      subjectStatus: null,
      amount: row.amount,
      ageDays: age,
      useStatus: row.useStatus,
      alsoOther: hoursKeys.has(key),
      rank: 2,
      advice: age >= 7 ? '今天催付（建券超 7 天易流失）' : '提醒家长完成支付',
    });
  }
  items.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.kind === 'hours' && b.kind === 'hours') return (a.remainingHours ?? 0) - (b.remainingHours ?? 0);
    if (a.kind === 'deposit' && b.kind === 'deposit') return (b.ageDays ?? 0) - (a.ageDays ?? 0);
    return a.studentName.localeCompare(b.studentName, 'zh-CN');
  });
  return items;
}

interface Props {
  windowRows: RenewalWindowRow[];
  depositOverview: DepositOverview | null;
  freshness?: KpiFreshness;
  /** 报表批次：有它才能把「已催」记到服务端；没有（老调用/测试）就退回只存本机 */
  reportId?: number | null;
}

export default function ActionListView({ windowRows, depositOverview, freshness, reportId }: Props) {
  const depositRows = depositOverview?.rows ?? [];
  const localItems = useMemo(() => buildItems(windowRows, depositRows), [windowRows, depositRows]);
  // 有批次号就以服务端名单为准：同一份数据、同一套阈值，换个人打开看到的是同一张单子。
  // 请求失败或老调用没有 reportId 时，仍用本地算的那份，页面不会空。
  const [serverItems, setServerItems] = useState<ActionItem[] | null>(null);
  const items = serverItems ?? localItems;
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [ownerFilter, setOwnerFilter] = useState(ALL);
  const [keyword, setKeyword] = useState('');
  const [copied, setCopied] = useState(false);
  const [today] = useState(todayKey);
  const [contacted, setContacted] = useState<Record<string, string>>(readContacted);
  const [hideContacted, setHideContacted] = useState(false);
  // server = 已从服务端拉到今天的记录；local = 只在本机（没批次号或请求失败）；pending = 正在拉
  const [logState, setLogState] = useState<'pending' | 'server' | 'local'>(reportId ? 'pending' : 'local');

  useEffect(() => {
    if (!reportId) {
      setServerItems(null);
      return;
    }
    let cancelled = false;
    fetchActionList(reportId, today)
      .then(payload => { if (!cancelled) setServerItems(payload.items as ActionItem[]); })
      .catch(() => { if (!cancelled) setServerItems(null); });
    return () => {
      cancelled = true;
    };
  }, [reportId, today]);

  // 打开页面先把今天服务端记录的「已催」并进本地状态：换台电脑、换个人接手都能看到同样的进度。
  useEffect(() => {
    if (!reportId) {
      setLogState('local');
      return;
    }
    let cancelled = false;
    fetchActionLog(reportId, today)
      .then(records => {
        if (cancelled) return;
        if (records.length > 0) {
          setContacted(prev => {
            const next = { ...prev };
            for (const record of records) next[record.actionKey] = today;
            return next;
          });
        }
        setLogState('server');
      })
      .catch(() => {
        if (!cancelled) setLogState('local');
      });
    return () => {
      cancelled = true;
    };
  }, [reportId, today]);


  const stats = useMemo(() => {
    const urgent5 = items.filter(item => item.kind === 'hours' && item.rank === 0);
    const hours10 = items.filter(item => item.kind === 'hours');
    const deposits = items.filter(item => item.kind === 'deposit');
    const students = new Set(items.map(item => item.studentKey));
    const bothStudents = new Set(items.filter(item => item.alsoOther).map(item => item.studentKey));
    const oldDeposits = deposits.filter(item => (item.ageDays ?? 0) >= 7);
    return {
      urgent5: urgent5.length,
      hours10: hours10.length,
      hoursStudents: new Set(hours10.map(item => item.studentKey)).size,
      depositCount: deposits.length,
      depositAmount: deposits.reduce((sum, item) => sum + (item.amount ?? 0), 0),
      oldDeposits: oldDeposits.length,
      students: students.size,
      bothStudents: bothStudents.size,
      bothItems: items.filter(item => item.alsoOther).length,
    };
  }, [items]);

  const contactedCount = useMemo(() => items.filter(item => contacted[item.key] === today).length, [items, contacted, today]);

  const ownerOptions = useMemo(
    () => Array.from(new Set(items.map(item => item.owner))).sort((a, b) => a.localeCompare(b, 'zh-CN')),
    [items],
  );

  const visible = useMemo(() => {
    const bothKeys = new Set(items.filter(item => item.alsoOther).map(item => item.studentKey));
    const kw = keyword.trim().toLowerCase();
    return items.filter(item => {
      if (kindFilter === 'hours' && item.kind !== 'hours') return false;
      if (kindFilter === 'deposit' && item.kind !== 'deposit') return false;
      if (kindFilter === 'both' && !bothKeys.has(item.studentKey)) return false;
      if (hideContacted && contacted[item.key] === today) return false;
      if (ownerFilter !== ALL && item.owner !== ownerFilter) return false;
      if (kw) {
        const hay = [item.studentName, item.owner, item.grade, item.subject].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [items, kindFilter, ownerFilter, keyword, hideContacted, contacted, today]);

  const filtering = kindFilter !== 'all' || ownerFilter !== ALL || keyword.trim() !== '' || hideContacted;
  const clearFilters = () => {
    setKindFilter('all');
    setOwnerFilter(ALL);
    setKeyword('');
    setHideContacted(false);
  };

  const persistContacted = (next: Record<string, string>) => {
    setContacted(next);
    try {
      window.localStorage.setItem(CONTACTED_KEY, JSON.stringify(next));
    } catch {
      // 隐私模式下写不进去也不影响当前会话，标记只在这次打开有效
    }
  };
  // 先把界面改掉（勾选要跟手），再异步写服务端；写失败就退回「仅本机记录」，下次打开重试拉取。
  const pushLog = (input: Parameters<typeof saveActionLog>[0]) => {
    if (!reportId) return;
    saveActionLog(input)
      .then(() => setLogState('server'))
      .catch(() => setLogState('local'));
  };
  const toggleContacted = (item: ActionItem) => {
    const key = item.key;
    const wasDone = contacted[key] === today;
    const next = { ...contacted };
    if (wasDone) delete next[key];
    else next[key] = today;
    persistContacted(next);
    if (!reportId) return;
    pushLog({
      reportId,
      actionDate: today,
      actionKey: key,
      done: !wasDone,
      studentId: item.studentId,
      studentName: item.studentName,
      kind: item.kind,
      owner: item.owner,
    });
  };
  const clearContacted = () => {
    const doneItems = items.filter(item => contacted[item.key] === today);
    persistContacted({});
    if (!reportId) return;
    for (const item of doneItems) {
      pushLog({ reportId, actionDate: today, actionKey: item.key, done: false });
    }
  };
  const toggleKind = (next: KindFilter) => setKindFilter(kindFilter === next ? 'all' : next);

  const summary = useMemo(() => {
    const map = new Map<string, { owner: string; students: Set<string>; urgent5: number; hours10: number; deposits: number; depositAmount: number }>();
    const entry = (owner: string) => {
      let item = map.get(owner);
      if (!item) {
        item = { owner, students: new Set(), urgent5: 0, hours10: 0, deposits: 0, depositAmount: 0 };
        map.set(owner, item);
      }
      return item;
    };
    for (const item of items) {
      const target = entry(item.owner);
      target.students.add(item.studentKey);
      if (item.kind === 'hours') {
        target.hours10 += 1;
        if (item.rank === 0) target.urgent5 += 1;
      } else {
        target.deposits += 1;
        target.depositAmount += item.amount ?? 0;
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      (b.urgent5 - a.urgent5) || (b.deposits - a.deposits) || (b.hours10 - a.hours10) || a.owner.localeCompare(b.owner, 'zh-CN'));
  }, [items]);

  const exportColumns = [
    { label: '优先级', value: (item: ActionItem) => (item.kind === 'deposit' ? '定金待收' : item.rank === 0 ? '高危≤5h' : '课时≤10h') },
    { label: '学生', value: (item: ActionItem) => item.studentName },
    { label: '学生ID', value: (item: ActionItem) => item.studentId },
    { label: '年级', value: (item: ActionItem) => item.grade },
    { label: '学管/建券人', value: (item: ActionItem) => item.owner },
    { label: '类型', value: (item: ActionItem) => (item.kind === 'hours' ? '课时见底' : '定金未付') },
    { label: '科目', value: (item: ActionItem) => item.subject },
    { label: '剩余课时', value: (item: ActionItem) => item.remainingHours },
    { label: '待收定金', value: (item: ActionItem) => item.amount },
    { label: '建券天数', value: (item: ActionItem) => item.ageDays },
    { label: '两件事都有', value: (item: ActionItem) => (item.alsoOther ? '是' : '') },
    { label: '建议动作', value: (item: ActionItem) => item.advice },
  ];

  const copyList = async () => {
    if (visible.length === 0) return;
    const today = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const head = '今日该催名单 · ' + today.getFullYear() + '-' + pad(today.getMonth() + 1) + '-' + pad(today.getDate())
      + ' · 共 ' + visible.length + ' 条 / ' + new Set(visible.map(item => item.studentKey)).size + ' 名学生';
    const groups = new Map<string, ActionItem[]>();
    for (const item of visible) {
      const list = groups.get(item.owner) ?? [];
      list.push(item);
      groups.set(item.owner, list);
    }
    const body: string[] = [];
    for (const [owner, list] of groups) {
      body.push('【' + owner + '】' + list.length + ' 条');
      for (const item of list) {
        const who = item.studentName + (item.grade ? '（' + item.grade + '）' : '');
        const clue = item.kind === 'hours'
          ? (item.subject || '科目未填') + ' 剩余 ' + fmtHours(item.remainingHours ?? 0) + 'h'
          : '定金 ' + money(item.amount ?? 0) + ' 未支付' + (item.ageDays !== null ? '（建券 ' + item.ageDays + ' 天）' : '');
        body.push('- ' + who + ' · ' + clue + (item.alsoOther ? ' · 两件事都有' : '') + ' → ' + item.advice);
      }
    }
    const text = [head, ...body].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // 剪贴板不给权限时退化成导出，不弹失败提示打断催续
      downloadCsv('今日该催名单-' + visible.length + '条.csv', exportColumns, visible);
    }
  };

  if (items.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={<PhoneCall className="h-7 w-7" />}
          title="今天没有要催的名单"
          description="课时都还有余量、定金券也都付清了；有新数据同步后这里会自动更新。"
        />
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <KpiCard
          label="今日该催"
          value={String(items.length)}
          unit="条"
          tone="brand"
          freshness={freshness}
          icon={<PhoneCall className="h-4 w-4" />}
          hint={stats.students + ' 名学生 · 今天已催 ' + contactedCount + ' 条'} 
          onClick={() => setKindFilter('all')}
          pressed={kindFilter === 'all'}
        />
        <KpiCard
          label="高危 ≤5h"
          value={String(stats.urgent5)}
          unit="科次"
          tone="red"
          freshness={freshness}
          icon={<AlarmClock className="h-4 w-4" />}
          hint={stats.hours10 + ' 个科次 ≤10h · 点开只看课时见底'}
          onClick={() => toggleKind('hours')}
          pressed={kindFilter === 'hours'}
        />
        <KpiCard
          label="定金待收"
          value={String(stats.depositCount)}
          unit="笔"
          tone="amber"
          freshness={freshness}
          icon={<Wallet className="h-4 w-4" />}
          hint={money(stats.depositAmount) + ' 未支付 · 其中建券≥7天 ' + stats.oldDeposits + ' 张'}
          onClick={() => toggleKind('deposit')}
          pressed={kindFilter === 'deposit'}
        />
        <KpiCard
          label="两件事都有"
          value={String(stats.bothStudents)}
          unit="人"
          tone="violet"
          freshness={freshness}
          icon={<Users className="h-4 w-4" />}
          hint={'课时见底且定金未付 · ' + stats.bothItems + ' 条线索，今天先打'}
          onClick={() => toggleKind('both')}
          pressed={kindFilter === 'both'}
        />
      </div>

      {summary.length > 0 && (
        <Card>
          <CardHeader
            title="按负责人看今天该催什么"
            description="课时见底按学管师归属；定金未付按建券员工归属（券上只记建券人）。点名字把下面明细筛到这个人"
            icon={<Users className="h-5 w-5" />}
          />
          <CardBody className="p-4">
            <div className="overflow-x-auto">
              <table data-testid="action-summary-table" className="w-full text-left text-sm">
                <thead className="text-xs text-slate-500 dark:text-slate-400">
                  <tr className="border-b border-slate-100 dark:border-slate-800">
                    <th className="py-2 pr-4 font-medium">学管 / 建券人</th>
                    <th className="py-2 pr-4 text-right font-medium">待催学生</th>
                    <th className="py-2 pr-4 text-right font-medium">≤5h 科次</th>
                    <th className="py-2 pr-4 text-right font-medium">≤10h 科次</th>
                    <th className="py-2 pr-4 text-right font-medium">定金待收</th>
                    <th className="py-2 text-right font-medium">待收金额</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {summary.map(row => (
                    <tr key={row.owner} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/50">
                      <td className="py-2 pr-4">
                        <button
                          type="button"
                          onClick={() => setOwnerFilter(ownerFilter === row.owner ? ALL : row.owner)}
                          aria-pressed={ownerFilter === row.owner}
                          aria-label={'只看' + row.owner}
                          className={cn(
                            'rounded px-1.5 py-0.5 text-sm font-medium underline-offset-2 hover:underline',
                            ownerFilter === row.owner ? 'bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-300' : 'text-slate-700 dark:text-slate-200',
                          )}
                        >
                          {row.owner}
                        </button>
                      </td>
                      <td className="py-2 pr-4 text-right tabular-nums text-slate-600 dark:text-slate-300">{row.students.size}</td>
                      <td className={cn('py-2 pr-4 text-right tabular-nums', row.urgent5 > 0 ? 'font-semibold text-red-600 dark:text-red-400' : 'text-slate-400 dark:text-slate-500')}>{row.urgent5}</td>
                      <td className="py-2 pr-4 text-right tabular-nums text-slate-600 dark:text-slate-300">{row.hours10}</td>
                      <td className={cn('py-2 pr-4 text-right tabular-nums', row.deposits > 0 ? 'font-medium text-amber-600 dark:text-amber-400' : 'text-slate-400 dark:text-slate-500')}>{row.deposits}</td>
                      <td className="py-2 text-right tabular-nums text-slate-700 dark:text-slate-200">{row.depositAmount > 0 ? money(row.depositAmount) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardBody>
        </Card>
      )}

      <Card>
        <CardHeader
          title="今日该催名单"
          description="课时 ≤5h 排最前，其次 ≤10h，最后是定金未付（建券越久越靠前）；两件事都在一个学生身上时先打这一通"
          icon={<PhoneCall className="h-5 w-5" />}
        />
        <CardBody className="p-4">
          <div className="mb-4 flex flex-wrap items-center gap-1.5" role="group" aria-label="催办类型筛选">
            {([
              { key: 'all', label: '全部 ' + items.length },
              { key: 'hours', label: '课时见底 ' + stats.hours10 },
              { key: 'deposit', label: '定金待收 ' + stats.depositCount },
              { key: 'both', label: '两件事都有 ' + stats.bothStudents },
            ] as { key: KindFilter; label: string }[]).map(item => (
              <button
                key={item.key}
                type="button"
                onClick={() => setKindFilter(item.key)}
                aria-pressed={kindFilter === item.key}
                className={cn(
                  'rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors',
                  kindFilter === item.key
                    ? 'bg-brand-600 text-white shadow-soft'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 ring-1 ring-slate-200 dark:ring-slate-700 hover:bg-slate-50 dark:hover:bg-slate-900/50',
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="mb-4 flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="action-keyword">搜索学生 / 学管 / 科目</label>
            <input
              id="action-keyword"
              value={keyword}
              onChange={event => setKeyword(event.target.value)}
              placeholder="搜学生 / 学管 / 科目"
              className="h-9 w-48 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            />
            <label className="sr-only" htmlFor="action-owner">按负责人筛选</label>
            <select
              id="action-owner"
              value={ownerFilter}
              onChange={event => setOwnerFilter(event.target.value)}
              className={SELECT_CLASS}
            >
              <option value={ALL}>全部负责人</option>
              {ownerOptions.map(owner => <option key={owner} value={owner}>{owner}</option>)}
            </select>
            <button
              type="button"
              onClick={() => setHideContacted(value => !value)}
              aria-pressed={hideContacted}
              className={cn(
                'rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors',
                hideContacted
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
              )}
              title="把今天已催过的行藏起来，只留还没打的电话"
            >
              只看未催{contactedCount > 0 ? '（剩 ' + (items.length - contactedCount) + '）' : ''}
            </button>
            {contactedCount > 0 && (
              <button
                type="button"
                onClick={clearContacted}
                className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
              >
                清空已催标记
              </button>
            )}
            <span
              className="text-[11px] text-slate-400 dark:text-slate-500"
              title={logState === 'server'
                ? '已催记录存在服务端，换台电脑或换人接手都能看到'
                : logState === 'pending'
                  ? '正在读取今天的已催记录'
                  : '还没连上服务端，勾选只记在这台电脑上'}
            >
              {logState === 'server' ? '已同步到服务端' : logState === 'pending' ? '同步中…' : '仅本机记录'}
            </span>
            {filtering && (
              <button
                type="button"
                onClick={clearFilters}
                className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-brand-600 hover:bg-brand-50 dark:text-brand-400 dark:hover:bg-brand-500/10"
              >
                清空筛选
              </button>
            )}
            <span className="text-xs text-slate-500 dark:text-slate-400" role="status">
              {filtering ? '筛出 ' + visible.length + ' / 共 ' + items.length + ' 条' : '共 ' + items.length + ' 条 · ' + stats.students + ' 名学生'}
            </span>
            <span className="ml-auto flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void copyList()}
                disabled={visible.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-brand-600 hover:bg-brand-50 disabled:opacity-40 dark:text-brand-400 dark:hover:bg-brand-500/10"
                title="按负责人分组复制成文字，直接发到学管群"
              >
                {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
                {copied ? '已复制' : '复制名单'}
              </button>
              <button
                type="button"
                onClick={() => downloadCsv('今日该催名单-' + visible.length + '条.csv', exportColumns, visible)}
                disabled={visible.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" aria-hidden />
                导出名单
              </button>
            </span>
          </div>

          {visible.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-400 dark:text-slate-500">当前筛选下没有待催事项</p>
          ) : (
            <div className="overflow-x-auto">
              <table data-testid="action-table" className="w-full text-left text-sm">
                <thead className="text-xs text-slate-500 dark:text-slate-400">
                  <tr className="border-b border-slate-100 dark:border-slate-800">
                    <th className="py-2 pr-3 font-medium">优先级</th>
                    <th className="py-2 pr-3 font-medium">学生</th>
                    <th className="py-2 pr-3 font-medium">年级</th>
                    <th className="py-2 pr-3 font-medium">学管 / 建券人</th>
                    <th className="py-2 pr-3 font-medium">线索</th>
                    <th className="py-2 pr-3 text-right font-medium">课时 / 金额</th>
                    <th className="py-2 font-medium">建议动作</th>
                    <th className="py-2 pl-3 font-medium">催办</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {visible.map(item => {
                    const done = contacted[item.key] === today;
                    return (
                    <tr key={item.key} className={cn('hover:bg-slate-50/60 dark:hover:bg-slate-900/50', done && 'opacity-60')}>
                      <td className="py-2.5 pr-3">
                        {item.kind === 'hours' ? (
                          item.rank === 0
                            ? <Badge variant="danger">高危 ≤5h</Badge>
                            : <Badge variant="warning">≤10h</Badge>
                        ) : (
                          <Badge variant="info">定金未付</Badge>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 font-medium text-slate-800 dark:text-slate-100">
                        <span>{item.studentName}</span>
                        {item.alsoOther && (
                          <span
                            className="ml-1.5 inline-flex items-center rounded-full bg-violet-100 px-1.5 py-0.5 text-[10px] font-medium text-violet-700 dark:bg-violet-900/40 dark:text-violet-300"
                            title="这个学生课时见底和定金未付两件事都有，一通电话一起谈"
                          >
                            两件事
                          </span>
                        )}
                        {done && (
                          <span className="ml-1.5 inline-flex items-center gap-0.5 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
                            已催
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-500 dark:text-slate-400">{item.grade || '—'}</td>
                      <td className="py-2.5 pr-3 text-slate-600 dark:text-slate-300">{item.owner}</td>
                      <td className="py-2.5 pr-3 text-slate-600 dark:text-slate-300">
                        {item.kind === 'hours' ? (
                          <span className="inline-flex flex-wrap items-center gap-1.5">
                            <span>{item.subject || '科目未填'} · 剩余 {fmtHours(item.remainingHours ?? 0)}h</span>
                            {item.studentStatus && item.studentStatus !== '在读' && <Badge variant="warning" size="sm">{item.studentStatus}</Badge>}
                            {item.subjectStatus && item.subjectStatus !== '在读' && <Badge variant="neutral" size="sm">{item.subjectStatus}</Badge>}
                          </span>
                        ) : (
                          <span className="inline-flex flex-wrap items-center gap-1.5">
                            <span>定金未支付{item.ageDays !== null ? ' · 建券 ' + item.ageDays + ' 天' : ''}</span>
                            {item.useStatus && item.useStatus !== '待使用' && <Badge variant="neutral" size="sm">{item.useStatus}</Badge>}
                          </span>
                        )}
                      </td>
                      <td className={cn('py-2.5 pr-3 text-right tabular-nums font-semibold', item.kind === 'hours' ? (item.rank === 0 ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400') : 'text-slate-700 dark:text-slate-200')}>
                        {item.kind === 'hours' ? fmtHours(item.remainingHours ?? 0) + 'h' : money(item.amount ?? 0)}
                      </td>
                      <td className="py-2.5 text-slate-600 dark:text-slate-300">{item.advice}</td>
                      <td className="py-2.5 pl-3">
                        <button
                          type="button"
                          onClick={() => toggleContacted(item)}
                          aria-pressed={done}
                          aria-label={(done ? '取消已催标记 ' : '标记已催 ') + item.studentName}
                          className={cn(
                            'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium transition-colors',
                            done
                              ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-300'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300',
                          )}
                        >
                          {done && <Check className="h-3 w-3" aria-hidden />}
                          {done ? '已催' : '标记已催'}
                        </button>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-3 text-xs text-slate-400 dark:text-slate-500">
            口径：课时见底＝在册科次剩余课时 ≤10h（单科）；定金未付＝定金券支付状态「未支付」。两者是不同的事，金额与课时不相加。
            名单由当前批次的续费窗口与定金券两套数据合成，不是历史欠费催收。
          </p>
        </CardBody>
      </Card>
    </div>
  );
}
