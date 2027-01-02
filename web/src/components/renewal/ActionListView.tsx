import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlarmClock,
  ArrowRight,
  CalendarX,
  Check,
  ClipboardCheck,
  Copy,
  Download,
  PhoneCall,
  ShieldAlert,
  UserX,
  Users,
} from 'lucide-react';
import { Badge } from '../../components/ui/Badge';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import KpiCard, { type KpiFreshness } from './KpiCard';
import StudentDossierDrawer from './StudentDossierDrawer';
import { cn } from '../../lib/utils';
import { downloadCsv } from '../../lib/exportCsv';
import { localStamp } from '../../lib/localDate';
import { ImageDown } from 'lucide-react';
import { downloadPendingSheetPng } from '../../lib/exportImage';
import { actionSheetFilename, buildActionSheet } from '../../lib/actionSheet';
import { fetchActionLog, saveActionLog } from '../../lib/renewalActionLog';
import {
  ACTION_LEDGER_CHANNEL_LABEL,
  ACTION_LEDGER_CLOSE_REASON_LABEL,
  ACTION_LEDGER_STATUS_LABEL,
  fetchActionLedger,
  saveActionLedger,
  type ActionLedgerPayload,
  type ActionLedgerStatus,
} from '../../lib/renewalActionLedger';
import {
  ACTION_KIND_LABEL,
  ACTION_RANK_LABEL,
  fetchActionList,
  type ActionFocusPlan,
  type ActionKind,
  type ActionListItem,
  type ActionListStats,
} from '../../lib/renewalActionList';

/**
 * 今日行动 —— 学管每天能直接处理的经营动作：
 *   今天上课（classToday）：BI 按日排课快照中今天有课的学生，多科合并
 *   本周即将结课（hours）：本周有排课，剩余课时不超过本周排课的两倍（含本周排完归零）
 *   续生未续（unrenewed）：续生率学生明细里 renewed = 0 的学生
 *   未排课（noPlan）：上周有课、本周没排，且仍有剩余课时或余额未知
 *   科次流失（churn）：学生×科目连续两周实际已扣费不足2h；沉默风险高优先，低效预警同样跟进
 *
 * 没同步或同步失败时没有可确认的今日清单，不用周排课补造；名单由服务端统一生成。
 */

const ALL = '__all__';
const SELECT_CLASS =
  'h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200';
/** 已催标记只存当天：第二天名单重来，昨天的「已催」不该继续压着今天的事 */
const CONTACTED_KEY = 'renewal.action.contacted.v1';

type KindFilter = 'all' | ActionKind | 'multi';
type ListState = 'idle' | 'loading' | 'ready' | 'error';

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

function fmtHours(value: number | null): string {
  if (value === null) return '—';
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function computeStats(items: ActionListItem[]): ActionListStats {
  const students = new Set(items.map((item) => item.studentKey));
  const multi = items.filter((item) => item.alsoOther);
  const hours = items.filter((item) => item.kind === 'hours');
  return {
    total: items.length,
    students: students.size,
    urgent: items.filter((item) => item.rank === 0).length,
    classToday: items.filter((item) => item.kind === 'classToday').length,
    hours: hours.length,
    hoursRunout: hours.filter((item) => item.rank === 0).length,
    unrenewed: items.filter((item) => item.kind === 'unrenewed').length,
    noPlan: items.filter((item) => item.kind === 'noPlan').length,
    churn: items.filter((item) => item.kind === 'churn').length,
    multiStudents: new Set(multi.map((item) => item.studentKey)).size,
    multiItems: multi.length,
  };
}

function rankVariant(rank: number): 'danger' | 'warning' | 'neutral' {
  if (rank === 0) return 'danger';
  if (rank === 1) return 'warning';
  return 'neutral';
}

function kindVariant(kind: ActionKind): 'brand' | 'warning' | 'info' | 'danger' {
  if (kind === 'classToday') return 'info';
  if (kind === 'hours') return 'brand';
  if (kind === 'churn') return 'danger';
  if (kind === 'unrenewed') return 'warning';
  return 'info';
}

interface Props {
  freshness?: KpiFreshness;
  reportId?: number | null;
}

export default function ActionListView({ freshness, reportId }: Props) {
  const [items, setItems] = useState<ActionListItem[]>([]);
  const [listState, setListState] = useState<ListState>(reportId ? 'loading' : 'idle');
  const [reloadToken, setReloadToken] = useState(0);
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [ownerFilter, setOwnerFilter] = useState(ALL);
  const [keyword, setKeyword] = useState('');
  const [copied, setCopied] = useState(false);
  const [today] = useState(todayKey);
  const [contacted, setContacted] = useState<Record<string, string>>(readContacted);
  const [hideContacted, setHideContacted] = useState(false);
  const [includeClassToday, setIncludeClassToday] = useState(false);
  // 今日聚焦：一天能跟的就那么多，默认只看今天该打的这几条，其余留在本周池
  const [focus, setFocus] = useState<ActionFocusPlan | null>(null);
  const [focusMode, setFocusMode] = useState(true);
  const [quota, setQuota] = useState(5);
  const [exporting, setExporting] = useState(false);
  // server = 已从服务端拉到今天的记录；local = 只在本机（没批次号或请求失败）；pending = 正在拉
  const [logState, setLogState] = useState<'pending' | 'server' | 'local'>(reportId ? 'pending' : 'local');
  const [ledger, setLedger] = useState<ActionLedgerPayload | null>(null);
  const [ledgerState, setLedgerState] = useState<'pending' | 'server' | 'error'>(reportId ? 'pending' : 'error');
  const [ledgerReload, setLedgerReload] = useState(0);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [draftStatus, setDraftStatus] = useState<ActionLedgerStatus>('pending');
  const [draftAssignee, setDraftAssignee] = useState('');
  const [draftChannel, setDraftChannel] = useState('');
  const [draftNext, setDraftNext] = useState('');
  const [draftNote, setDraftNote] = useState('');
  const [savingLedger, setSavingLedger] = useState(false);
  const [ledgerError, setLedgerError] = useState<string | null>(null);
  const [dossierStudent, setDossierStudent] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    if (!reportId) {
      setItems([]);
      setListState('idle');
      return;
    }
    let cancelled = false;
    setListState('loading');
    setItems([]);
    fetchActionList(reportId, today, quota)
      .then((payload) => {
        if (cancelled) return;
        setItems(payload.items);
        setFocus(payload.focus ?? null);
        setListState('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setItems([]);
        setListState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [reportId, today, reloadToken, quota]);

  // 打开页面先把今天服务端记录的「已催」并进本地状态：换台电脑、换个人接手都能看到同样的进度。
  useEffect(() => {
    if (!reportId) {
      setLogState('local');
      return;
    }
    let cancelled = false;
    fetchActionLog(reportId, today)
      .then((records) => {
        if (cancelled) return;
        if (records.length > 0) {
          setContacted((prev) => {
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

  // 行动闭环台账：服务端持久化状态、指派人、备注与下次跟进日；下一期数据由服务端自动验证。
  useEffect(() => {
    if (!reportId) {
      setLedger(null);
      setLedgerState('error');
      return;
    }
    let cancelled = false;
    setLedgerState('pending');
    fetchActionLedger(reportId, today)
      .then((payload) => {
        if (cancelled) return;
        setLedger(payload);
        setLedgerState('server');
      })
      .catch(() => {
        if (!cancelled) setLedgerState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [reportId, today, ledgerReload]);

  const ledgerByKey = useMemo(
    () => new Map((ledger?.records ?? []).map((record) => [record.actionKey, record])),
    [ledger],
  );
  const editingItem = editingKey ? (items.find((item) => item.key === editingKey) ?? null) : null;

  const openLedgerEditor = (item: ActionListItem) => {
    const existing = ledgerByKey.get(item.key);
    setEditingKey(item.key);
    setDraftStatus(existing?.status ?? 'pending');
    setDraftAssignee(existing?.assignee ?? item.owner);
    setDraftChannel(existing?.channel ?? '');
    setDraftNext(existing?.nextFollowDate ?? '');
    setDraftNote(existing?.note ?? '');
    setLedgerError(null);
  };

  const submitLedger = async (item: ActionListItem) => {
    if (!reportId) {
      setLedgerError('当前没有可用的统计批次');
      return;
    }
    setSavingLedger(true);
    setLedgerError(null);
    try {
      await saveActionLedger({
        reportId,
        date: today,
        actionKey: item.key,
        status: draftStatus,
        assignee: draftAssignee.trim() || null,
        channel: draftChannel || null,
        note: draftNote.trim() || null,
        nextFollowDate: draftStatus === 'closed' ? null : draftNext || null,
      });
      setEditingKey(null);
      setLedgerReload((value) => value + 1);
    } catch (error) {
      setLedgerError(error instanceof Error ? error.message : '保存跟进失败，请稍后重试');
    } finally {
      setSavingLedger(false);
    }
  };

  // 今天上课只是排课提醒，默认不混进需要催办的名单；老师一键可把只上课的学生加回同一张表。
  const allItems = useMemo(
    () => (includeClassToday ? items : items.filter((item) => item.kind !== 'classToday')),
    [items, includeClassToday],
  );
  // 名单只放今天该打的；统计卡仍按全量算，免得「续生未续 92 人」被聚焦悄悄改小
  const baseItems = useMemo(() => {
    if (!focusMode || !focus) return allItems;
    return includeClassToday ? focus.items : focus.items.filter((item) => item.kind !== 'classToday');
  }, [allItems, focus, focusMode, includeClassToday]);
  const kindsByStudent = useMemo(() => {
    const map = new Map<string, ActionKind[]>();
    for (const item of allItems) {
      const kinds = map.get(item.studentKey) ?? [];
      if (!kinds.includes(item.kind)) kinds.push(item.kind);
      map.set(item.studentKey, kinds);
    }
    return map;
  }, [allItems]);
  const stats = useMemo(() => {
    const base = computeStats(allItems);
    const multiStudents = Array.from(kindsByStudent.values()).filter((kinds) => kinds.length > 1);
    return {
      ...base,
      // 今日上课虽默认收起，仍要报出可展开的条数；其余统计都按全量算，聚焦只影响下面的名单。
      classToday: items.filter((item) => item.kind === 'classToday').length,
      multiStudents: multiStudents.length,
      multiItems: allItems.filter((item) => (kindsByStudent.get(item.studentKey)?.length ?? 0) > 1).length,
    };
  }, [items, allItems, kindsByStudent]);
  const baseStudents = useMemo(() => new Set(baseItems.map((item) => item.studentKey)).size, [baseItems]);
  const contactedCount = useMemo(
    () => baseItems.filter((item) => contacted[item.key] === today).length,
    [baseItems, contacted, today],
  );
  const ledgerSummary = ledger?.summary ?? null;

  const ownerOptions = useMemo(
    () => Array.from(new Set(baseItems.map((item) => item.owner))).sort((a, b) => a.localeCompare(b, 'zh-CN')),
    [baseItems],
  );

  const visible = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return baseItems.filter((item) => {
      if (kindFilter === 'multi') {
        if ((kindsByStudent.get(item.studentKey)?.length ?? 0) < 2) return false;
      } else if (kindFilter !== 'all' && item.kind !== kindFilter) {
        return false;
      }
      if (hideContacted && contacted[item.key] === today) return false;
      if (ownerFilter !== ALL && item.owner !== ownerFilter) return false;
      if (kw) {
        const hay = [
          item.studentName,
          item.owner,
          item.grade,
          item.subject,
          item.riskReason,
          item.advice,
          ACTION_KIND_LABEL[item.kind],
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [baseItems, kindsByStudent, kindFilter, ownerFilter, keyword, hideContacted, contacted, today]);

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
  const toggleContacted = (item: ActionListItem) => {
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
    const doneItems = items.filter((item) => contacted[item.key] === today);
    persistContacted({});
    if (!reportId) return;
    for (const item of doneItems) {
      pushLog({ reportId, actionDate: today, actionKey: item.key, done: false });
    }
  };
  const toggleKind = (next: KindFilter) => setKindFilter(kindFilter === next ? 'all' : next);

  const summary = useMemo(() => {
    const map = new Map<
      string,
      {
        owner: string;
        students: Set<string>;
        urgent: number;
        classToday: number;
        hours: number;
        unrenewed: number;
        noPlan: number;
        churn: number;
      }
    >();
    const entry = (owner: string) => {
      let item = map.get(owner);
      if (!item) {
        item = { owner, students: new Set(), urgent: 0, classToday: 0, hours: 0, unrenewed: 0, noPlan: 0, churn: 0 };
        map.set(owner, item);
      }
      return item;
    };
    for (const item of baseItems) {
      const target = entry(item.owner);
      target.students.add(item.studentKey);
      if (item.rank === 0) target.urgent += 1;
      if (item.kind === 'classToday') target.classToday += 1;
      else if (item.kind === 'hours') target.hours += 1;
      else if (item.kind === 'unrenewed') target.unrenewed += 1;
      else if (item.kind === 'churn') target.churn += 1;
      else target.noPlan += 1;
    }
    return Array.from(map.values()).sort(
      (a, b) =>
        b.urgent - a.urgent ||
        b.hours - a.hours ||
        b.churn - a.churn ||
        b.noPlan - a.noPlan ||
        b.unrenewed - a.unrenewed ||
        b.classToday - a.classToday ||
        a.owner.localeCompare(b.owner, 'zh-CN'),
    );
  }, [baseItems]);

  const otherKindsOf = (item: ActionListItem): ActionKind[] =>
    (kindsByStudent.get(item.studentKey) ?? []).filter((kind) => kind !== item.kind);

  const exportColumns = [
    { label: '优先级', value: (item: ActionListItem) => ACTION_RANK_LABEL[item.rank] ?? '跟进' },
    { label: '学生', value: (item: ActionListItem) => item.studentName },
    { label: '学生ID', value: (item: ActionListItem) => item.studentId },
    { label: '年级', value: (item: ActionListItem) => item.grade },
    { label: '学管', value: (item: ActionListItem) => item.owner },
    { label: '类型', value: (item: ActionListItem) => ACTION_KIND_LABEL[item.kind] },
    { label: '科目/产品', value: (item: ActionListItem) => item.subject },
    { label: '剩余课时', value: (item: ActionListItem) => item.remainingHours },
    { label: '今日/本周/上周排课课时', value: (item: ActionListItem) => item.planHours },
    { label: '本周排完后剩余', value: (item: ActionListItem) => item.afterHours },
    { label: '风险原因', value: (item: ActionListItem) => item.riskReason },
    { label: '建议动作', value: (item: ActionListItem) => item.advice },
    {
      label: '同时涉及的行动',
      value: (item: ActionListItem) =>
        otherKindsOf(item)
          .map((kind) => ACTION_KIND_LABEL[kind])
          .join('、'),
    },
  ];

  const clueOf = (item: ActionListItem): string => {
    if (item.kind === 'classToday') {
      return (item.subject || '科目未填') + ' · 今天排 ' + fmtHours(item.planHours) + 'h';
    }
    if (item.kind === 'hours') {
      return (
        (item.subject || '科目未填') +
        ' · 剩余 ' +
        fmtHours(item.remainingHours) +
        'h（本周排 ' +
        fmtHours(item.planHours) +
        'h，排后剩 ' +
        fmtHours(item.afterHours) +
        'h）'
      );
    }
    if (item.kind === 'noPlan') {
      return (item.subject || '科目未填') + ' · 上周排 ' + fmtHours(item.planHours) + 'h，本周未排';
    }
    if (item.kind === 'churn') {
      return (item.subject || '科目未填') + ' · 剩余 ' + fmtHours(item.remainingHours) + 'h · ' + item.riskReason;
    }
    return (item.subject || '产品未填') + ' · 续生率未续';
  };

  /** 图片版：一位学管一块，直接发群；沿用当前筛选，块内顺序与页面一致。 */
  const exportPng = () => {
    if (visible.length === 0 || exporting) return;
    setExporting(true);
    try {
      const scope = [
        ownerFilter !== ALL ? '学管 ' + ownerFilter : '',
        kindFilter === 'multi' ? '多类行动' : kindFilter !== 'all' ? ACTION_KIND_LABEL[kindFilter] : '',
        keyword.trim() ? '搜「' + keyword.trim() + '」' : '',
        hideContacted ? '只看未催' : '',
      ]
        .filter(Boolean)
        .join(' · ');
      const focusText =
        focusMode && focus
          ? '今日聚焦：每位学管 ' + focus.quotaPerOwner + ' 条，其余 ' + focus.deferred + ' 条留在本周池'
          : '全量名单 · 共 ' + allItems.length + ' 条';
      const sheet = buildActionSheet({
        date: today,
        items: visible,
        // 聚焦模式下第一块是总表：8 位学管谁还没排满，一页就能看完，不用翻 8 块明细
        focus: focusMode && focus ? focus : undefined,
        filterText: scope,
        focusText,
        generatedAt: localStamp(),
      });
      downloadPendingSheetPng(sheet, actionSheetFilename(today, scope ? '筛选后' : undefined));
    } finally {
      setExporting(false);
    }
  };

  const copyList = async () => {
    if (visible.length === 0) return;
    const head =
      '今日行动名单 · ' +
      today +
      ' · 共 ' +
      visible.length +
      ' 条 / ' +
      new Set(visible.map((item) => item.studentKey)).size +
      ' 名学生';
    const groups = new Map<string, ActionListItem[]>();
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
        body.push(
          '- ' +
            who +
            ' · ' +
            ACTION_KIND_LABEL[item.kind] +
            ' · ' +
            clueOf(item) +
            (otherKindsOf(item).length > 0
              ? ' · 同时涉及：' +
                otherKindsOf(item)
                  .map((kind) => ACTION_KIND_LABEL[kind])
                  .join('、')
              : '') +
            ' · 风险：' +
            item.riskReason +
            ' → 建议：' +
            item.advice,
        );
      }
    }
    const text = [head, ...body].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // 剪贴板不给权限时退化成导出，不弹失败提示打断跟进
      downloadCsv('今日行动名单-' + visible.length + '条.csv', exportColumns, visible);
    }
  };

  if (!reportId) {
    return (
      <Card>
        <EmptyState
          icon={<PhoneCall className="h-7 w-7" />}
          title="选择统计月后查看今日行动"
          description="今日行动按当前批次的续生率与排课数据生成。"
        />
      </Card>
    );
  }

  if (listState === 'loading') {
    return (
      <Card>
        <div role="status" className="py-16 text-center text-sm text-slate-500 dark:text-slate-400">
          正在生成今日行动…
        </div>
      </Card>
    );
  }

  if (listState === 'error') {
    return (
      <Card>
        <EmptyState
          icon={<PhoneCall className="h-7 w-7" />}
          title="今日行动加载失败"
          description="没有拿到当前批次的续生率与排课数据，未展示任何推测名单。"
          action={
            <button
              type="button"
              onClick={() => setReloadToken((token) => token + 1)}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              重新加载
            </button>
          }
        />
      </Card>
    );
  }

  if (items.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={<PhoneCall className="h-7 w-7" />}
          title="今天没有需要跟进的经营事项"
          description="当前已同步数据里没有今日排课、未续学生、即将结课或未排课线索；有新数据同步后这里会自动更新。"
        />
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardBody className="flex flex-wrap items-center justify-between gap-2 py-2.5">
          <p className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <ClipboardCheck className="h-4 w-4 flex-shrink-0 text-brand-600 dark:text-brand-300" />
            这一页只有续费动作。上周的课堂反馈、阶段测试、个辅方案、课前备课还欠多少，去教学服务待办看。
          </p>
          <Link
            to="/data-governance?view=service3s&scope=lastweek"
            className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline dark:text-brand-300"
          >
            看教学服务待办
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </CardBody>
      </Card>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-6">
        <KpiCard
          label="今日待跟进"
          value={String(baseItems.length)}
          unit="条"
          tone="brand"
          freshness={freshness}
          icon={<PhoneCall className="h-4 w-4" />}
          hint={stats.students + ' 名学生 · 今天已催 ' + contactedCount + ' 条'}
          onClick={() => setKindFilter('all')}
          pressed={kindFilter === 'all'}
        />
        <KpiCard
          label="本周即将结课"
          value={String(stats.hours)}
          unit="人"
          tone="red"
          freshness={freshness}
          icon={<AlarmClock className="h-4 w-4" />}
          hint={'本周排完归零 ' + stats.hoursRunout + ' 人 · 点开只看结课'}
          onClick={() => toggleKind('hours')}
          pressed={kindFilter === 'hours'}
        />
        <KpiCard
          label="科次流失"
          value={String(stats.churn ?? 0)}
          unit="科次"
          tone="red"
          freshness={freshness}
          icon={<ShieldAlert className="h-4 w-4" />}
          hint="沉默风险 + 低效预警 · 点开只看科次流失"
          onClick={() => toggleKind('churn')}
          pressed={kindFilter === 'churn'}
        />
        <KpiCard
          label="续生未续"
          value={String(stats.unrenewed)}
          unit="人"
          tone="amber"
          freshness={freshness}
          icon={<UserX className="h-4 w-4" />}
          hint="续生率学生明细中未续的名单"
          onClick={() => toggleKind('unrenewed')}
          pressed={kindFilter === 'unrenewed'}
        />
        <KpiCard
          label="未排课"
          value={String(stats.noPlan)}
          unit="人"
          tone="sky"
          freshness={freshness}
          icon={<CalendarX className="h-4 w-4" />}
          hint="上周有课、本周未排 · 仍有余额或余额未知"
          onClick={() => toggleKind('noPlan')}
          pressed={kindFilter === 'noPlan'}
        />
        <KpiCard
          label="多类行动"
          value={String(stats.multiItems)}
          unit="条"
          tone="violet"
          freshness={freshness}
          icon={<Users className="h-4 w-4" />}
          hint={stats.multiStudents + ' 名学生 · 跨类型线索今天先打'}
          onClick={() => toggleKind('multi')}
          pressed={kindFilter === 'multi'}
        />
      </div>

      <Card>
        <CardHeader
          title="行动闭环台账"
          description="服务端保存状态、负责人、备注与下次跟进日；下一期数据确认风险点已消失时自动闭环"
          icon={<ClipboardCheck className="h-5 w-5" />}
        />
        <CardBody className="p-4">
          <div data-testid="action-ledger-summary" className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900/50">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">台账条目</p>
              <p
                className="mt-1 text-lg font-semibold tabular-nums text-slate-800 dark:text-slate-100"
                data-testid="ledger-total"
              >
                {ledgerSummary?.total ?? '—'}
              </p>
              <p className="text-[11px] text-slate-500">
                本期 {ledgerSummary?.trackedCurrent ?? 0} / {ledgerSummary?.currentItems ?? 0} 条已建档
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900/50">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">进行中</p>
              <p
                className="mt-1 text-lg font-semibold tabular-nums text-sky-600 dark:text-sky-400"
                data-testid="ledger-open"
              >
                {ledgerSummary?.open ?? '—'}
              </p>
              <p className="text-[11px] text-slate-500">
                待跟进 {ledgerSummary?.pending ?? 0} · 已联系 {ledgerSummary?.contacted ?? 0} · 已约定{' '}
                {ledgerSummary?.scheduled ?? 0}
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900/50">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">逾期未跟进</p>
              <p
                className={cn(
                  'mt-1 text-lg font-semibold tabular-nums',
                  (ledgerSummary?.overdue ?? 0) > 0
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-slate-800 dark:text-slate-100',
                )}
                data-testid="ledger-overdue"
              >
                {ledgerSummary?.overdue ?? '—'}
              </p>
              <p className="text-[11px] text-slate-500">今天到期 {ledgerSummary?.dueToday ?? 0} 条</p>
            </div>
            <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900/50">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">已闭环</p>
              <p
                className="mt-1 text-lg font-semibold tabular-nums text-emerald-600 dark:text-emerald-400"
                data-testid="ledger-closed"
              >
                {ledgerSummary?.closed ?? '—'}
              </p>
              <p className="text-[11px] text-slate-500">下一期自动验证 {ledgerSummary?.autoClosed ?? 0} 条</p>
            </div>
            <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900/50">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">累计闭环率</p>
              <p
                className="mt-1 text-lg font-semibold tabular-nums text-slate-800 dark:text-slate-100"
                data-testid="ledger-rate"
              >
                {ledgerSummary ? ledgerSummary.closureRate + '%' : '—'}
              </p>
              <p className="text-[11px] text-slate-500">已闭环 ÷ 台账条目</p>
            </div>
          </div>
          {editingItem && (
            <div
              data-testid="action-ledger-editor"
              className="mt-4 rounded-xl border border-brand-200 bg-brand-50/40 p-3 dark:border-brand-900/60 dark:bg-brand-900/10"
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                  跟进台账：{editingItem.studentName} · {ACTION_KIND_LABEL[editingItem.kind]}
                </p>
                <button
                  type="button"
                  onClick={() => setEditingKey(null)}
                  className="rounded-lg px-2 py-1 text-xs text-slate-500 hover:bg-white dark:text-slate-400 dark:hover:bg-slate-900"
                >
                  收起
                </button>
              </div>
              <div className="grid gap-3 md:grid-cols-4">
                <label className="text-xs text-slate-600 dark:text-slate-300">
                  跟进状态
                  <select
                    aria-label="跟进状态"
                    value={draftStatus}
                    onChange={(event) => setDraftStatus(event.target.value as ActionLedgerStatus)}
                    className={cn(SELECT_CLASS, 'mt-1 block w-full')}
                  >
                    {(Object.keys(ACTION_LEDGER_STATUS_LABEL) as ActionLedgerStatus[]).map((status) => (
                      <option key={status} value={status}>
                        {ACTION_LEDGER_STATUS_LABEL[status]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-slate-600 dark:text-slate-300">
                  负责人
                  <input
                    aria-label="跟进负责人"
                    value={draftAssignee}
                    onChange={(event) => setDraftAssignee(event.target.value)}
                    placeholder="学管姓名"
                    className={cn(SELECT_CLASS, 'mt-1 block w-full')}
                  />
                </label>
                <label className="text-xs text-slate-600 dark:text-slate-300">
                  下次跟进日期
                  <input
                    aria-label="下次跟进日期"
                    type="date"
                    value={draftNext}
                    disabled={draftStatus === 'closed'}
                    onChange={(event) => setDraftNext(event.target.value)}
                    className={cn(SELECT_CLASS, 'mt-1 block w-full disabled:opacity-50')}
                  />
                </label>
                <label className="text-xs text-slate-600 dark:text-slate-300">
                  沟通渠道
                  <select
                    aria-label="跟进渠道"
                    value={draftChannel}
                    onChange={(event) => setDraftChannel(event.target.value)}
                    className={cn(SELECT_CLASS, 'mt-1 block w-full')}
                  >
                    <option value="">未填</option>
                    {Object.entries(ACTION_LEDGER_CHANNEL_LABEL).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="mt-3 block text-xs text-slate-600 dark:text-slate-300">
                跟进备注
                <textarea
                  aria-label="跟进备注"
                  value={draftNote}
                  maxLength={1000}
                  rows={2}
                  onChange={(event) => setDraftNote(event.target.value)}
                  placeholder="家长反馈、约定时间、下一步动作"
                  className="mt-1 block w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                />
              </label>
              {ledgerError && (
                <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">
                  {ledgerError}
                </p>
              )}
              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  disabled={savingLedger || ledgerState !== 'server'}
                  onClick={() => void submitLedger(editingItem)}
                  className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-50"
                >
                  {savingLedger ? '保存中…' : '保存跟进'}
                </button>
                <span className="text-[11px] text-slate-500">保存到当前账号；未勾闭环时会继续进入逾期提醒</span>
              </div>
            </div>
          )}
          {ledgerState === 'error' && (
            <p className="mt-3 text-xs text-amber-600 dark:text-amber-400">
              台账服务暂未连接，当前仅能查看行动清单；恢复后会自动读取已有跟进。
            </p>
          )}
          {ledgerState === 'pending' && !ledger && <p className="mt-3 text-xs text-slate-500">正在读取行动台账…</p>}
        </CardBody>
      </Card>

      {summary.length > 0 && (
        <Card>
          <CardHeader
            title="按负责人看今天要跟进什么"
            description="排课类按学管师归属，续生未续按续生率名单学管归属；点名字把下面明细筛到这个人"
            icon={<Users className="h-5 w-5" />}
          />
          <CardBody className="p-4">
            <div className="overflow-x-auto">
              <table data-testid="action-summary-table" className="w-full text-left text-sm">
                <thead className="text-xs text-slate-500 dark:text-slate-400">
                  <tr className="border-b border-slate-100 dark:border-slate-800">
                    <th className="py-2 pr-4 font-medium">学管</th>
                    <th className="py-2 pr-4 text-right font-medium">待跟进学生</th>
                    <th className="py-2 pr-4 text-right font-medium">紧急</th>
                    {includeClassToday && <th className="py-2 pr-4 text-right font-medium">今天上课</th>}
                    <th className="py-2 pr-4 text-right font-medium">本周即将结课</th>
                    <th
                      className="py-2 pr-4 text-right font-medium"
                      title="沉默风险 + 低效预警的已确认科次；待核实不进行动"
                    >
                      科次流失
                    </th>
                    <th className="py-2 pr-4 text-right font-medium">续生未续</th>
                    <th className="py-2 text-right font-medium">未排课</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {summary.map((row) => (
                    <tr key={row.owner} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/50">
                      <td className="py-2 pr-4">
                        <button
                          type="button"
                          onClick={() => setOwnerFilter(ownerFilter === row.owner ? ALL : row.owner)}
                          aria-pressed={ownerFilter === row.owner}
                          aria-label={'只看' + row.owner}
                          className={cn(
                            'rounded px-1.5 py-0.5 text-sm font-medium underline-offset-2 hover:underline',
                            ownerFilter === row.owner
                              ? 'bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-300'
                              : 'text-slate-700 dark:text-slate-200',
                          )}
                        >
                          {row.owner}
                        </button>
                      </td>
                      <td className="py-2 pr-4 text-right tabular-nums text-slate-600 dark:text-slate-300">
                        {row.students.size}
                      </td>
                      <td
                        className={cn(
                          'py-2 pr-4 text-right tabular-nums',
                          row.urgent > 0
                            ? 'font-semibold text-red-600 dark:text-red-400'
                            : 'text-slate-500 dark:text-slate-400',
                        )}
                      >
                        {row.urgent}
                      </td>
                      {includeClassToday && (
                        <td className="py-2 pr-4 text-right tabular-nums text-slate-600 dark:text-slate-300">
                          {row.classToday}
                        </td>
                      )}
                      <td className="py-2 pr-4 text-right tabular-nums text-slate-600 dark:text-slate-300">
                        {row.hours}
                      </td>
                      <td className="py-2 pr-4 text-right tabular-nums text-slate-600 dark:text-slate-300">
                        {row.churn}
                      </td>
                      <td className="py-2 pr-4 text-right tabular-nums text-slate-600 dark:text-slate-300">
                        {row.unrenewed}
                      </td>
                      <td className="py-2 text-right tabular-nums text-slate-600 dark:text-slate-300">{row.noPlan}</td>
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
          title="今日行动"
          description="按紧急程度排序：本周排完归零、有余额未排课优先；默认只看今天该打的几条，其余留在本周池，随时可切全量"
          icon={<PhoneCall className="h-5 w-5" />}
        />
        <CardBody className="p-4">
          {focus && (
            <div
              className="mb-4 rounded-xl border border-brand-200 bg-brand-50/60 px-3 py-2.5 dark:border-brand-800 dark:bg-brand-900/20"
              data-testid="focus-strip"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    {focusMode
                      ? '今天先打这 ' + focus.items.length + ' 个'
                      : '全部 ' + allItems.length + ' 条 · 已按紧急度排好'}
                  </p>
                  <p className="mt-0.5 text-[11px] leading-5 text-slate-500 dark:text-slate-400">
                    {focusMode
                      ? '按紧急度挑，一个学生只推一条，每位学管每天 ' +
                        focus.quotaPerOwner +
                        ' 条；其余 ' +
                        focus.deferred +
                        ' 条留在本周池，不是丢掉了。'
                      : '全量名单不设配额；一天跟不完时切回今日聚焦，别把本周池当成今天的活。'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">每人每天</span>
                  {[3, 5, 8].map((count) => (
                    <button
                      key={count}
                      type="button"
                      aria-pressed={quota === count}
                      title={'每位学管今天只排 ' + count + ' 条'}
                      onClick={() => setQuota(count)}
                      className={cn(
                        'rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors',
                        quota === count
                          ? 'bg-brand-600 text-white'
                          : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700',
                      )}
                    >
                      {count} 条
                    </button>
                  ))}
                  <button
                    type="button"
                    aria-pressed={!focusMode}
                    onClick={() => setFocusMode((value) => !value)}
                    className={cn(
                      'rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors',
                      !focusMode
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700',
                    )}
                  >
                    {focusMode ? '看全部 ' + allItems.length + ' 条' : '回到今日聚焦'}
                  </button>
                </div>
              </div>
              {focusMode && focus.byOwner.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="今日配额完成情况">
                  {focus.byOwner.map((row) => (
                    <button
                      key={row.owner}
                      type="button"
                      aria-pressed={ownerFilter === row.owner}
                      title={
                        '只看 ' + row.owner + '：今天排了 ' + row.picked + ' 条，本周池还有 ' + row.pending + ' 条'
                      }
                      onClick={() => setOwnerFilter(ownerFilter === row.owner ? ALL : row.owner)}
                      className={cn(
                        'rounded-full px-2 py-0.5 text-[11px] ring-1 transition-colors',
                        ownerFilter === row.owner
                          ? 'bg-brand-100 text-brand-700 ring-brand-300 dark:bg-brand-900/40 dark:text-brand-300 dark:ring-brand-700'
                          : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700',
                      )}
                    >
                      {row.owner} {row.picked}/{row.total}
                      {row.pending > 0 ? ' · 池 ' + row.pending : ''}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="mb-4 flex flex-wrap items-center gap-1.5" role="group" aria-label="行动类型筛选">
            {(
              [
                { key: 'all', label: '全部 ' + baseItems.length },
                { key: 'hours', label: '本周即将结课 ' + stats.hours },
                { key: 'churn', label: '科次流失 ' + (stats.churn ?? 0) },
                { key: 'unrenewed', label: '续生未续 ' + stats.unrenewed },
                { key: 'noPlan', label: '未排课 ' + stats.noPlan },
                { key: 'multi', label: '多类行动 ' + stats.multiItems },
              ] as { key: KindFilter; label: string }[]
            ).map((item) => (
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
            <label className="sr-only" htmlFor="action-keyword">
              搜索学生 / 学管 / 科目 / 风险原因
            </label>
            <input
              id="action-keyword"
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="搜学生 / 学管 / 科目 / 风险"
              className="h-9 w-52 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 placeholder:text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            />
            <label className="sr-only" htmlFor="action-owner">
              按负责人筛选
            </label>
            <select
              id="action-owner"
              value={ownerFilter}
              onChange={(event) => setOwnerFilter(event.target.value)}
              className={SELECT_CLASS}
            >
              <option value={ALL}>全部负责人</option>
              {ownerOptions.map((owner) => (
                <option key={owner} value={owner}>
                  {owner}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setHideContacted((value) => !value)}
              aria-pressed={hideContacted}
              className={cn(
                'rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors',
                hideContacted
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
              )}
              title="把今天已催过的行藏起来，只留还没打的电话"
            >
              只看未催{contactedCount > 0 ? '（剩 ' + (baseItems.length - contactedCount) + '）' : ''}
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
            {stats.classToday > 0 && (
              <button
                type="button"
                onClick={() => setIncludeClassToday((value) => !value)}
                aria-pressed={includeClassToday}
                className={cn(
                  'rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors',
                  includeClassToday
                    ? 'bg-sky-600 text-white hover:bg-sky-700'
                    : 'text-sky-700 hover:bg-sky-50 dark:text-sky-300 dark:hover:bg-sky-500/10',
                )}
                title="今天只上课、没有其他待跟进事项的学生默认不列出；需要看课时提醒时再展开"
              >
                {includeClassToday
                  ? '隐藏今天上课（' + stats.classToday + '）'
                  : '显示今天上课（' + stats.classToday + '）'}
              </button>
            )}
            <span
              className="text-[11px] text-slate-500 dark:text-slate-400"
              title={
                logState === 'server'
                  ? '已催记录存在服务端，换台电脑或换人接手都能看到'
                  : logState === 'pending'
                    ? '正在读取今天的已催记录'
                    : '还没连上服务端，勾选只记在这台电脑上'
              }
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
              {filtering
                ? '筛出 ' + visible.length + ' / 共 ' + baseItems.length + ' 条'
                : '共 ' + baseItems.length + ' 条 · ' + baseStudents + ' 名学生'}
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
                onClick={exportPng}
                disabled={visible.length === 0 || exporting}
                aria-label="导出行动图片"
                title="按学管分块画成一张图，直接发到学管群"
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <ImageDown className="h-3.5 w-3.5" aria-hidden />
                导出图片
              </button>
              <button
                type="button"
                onClick={() => downloadCsv('今日行动名单-' + visible.length + '条.csv', exportColumns, visible)}
                disabled={visible.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" aria-hidden />
                导出名单
              </button>
            </span>
          </div>

          {visible.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              {!includeClassToday && stats.classToday > 0 && !filtering
                ? '今天只有上课提醒，已默认收起；需要看课时安排时点「显示今天上课」'
                : '当前筛选下没有待跟进事项'}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table data-testid="action-table" className="w-full text-left text-sm">
                <thead className="text-xs text-slate-500 dark:text-slate-400">
                  <tr className="border-b border-slate-100 dark:border-slate-800">
                    <th className="py-2 pr-3 font-medium">优先级</th>
                    <th className="py-2 pr-3 font-medium">学生</th>
                    <th className="py-2 pr-3 font-medium">年级</th>
                    <th className="py-2 pr-3 font-medium">学管</th>
                    <th className="py-2 pr-3 font-medium">类型</th>
                    <th className="py-2 pr-3 font-medium">科目 / 产品</th>
                    <th className="py-2 pr-3 text-right font-medium">剩余课时</th>
                    <th className="py-2 pr-3 font-medium">风险原因</th>
                    <th className="py-2 pr-3 font-medium">建议动作</th>
                    <th className="py-2 pl-3 font-medium">催办</th>
                    <th className="py-2 pl-3 font-medium">闭环台账</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {visible.map((item) => {
                    const done = contacted[item.key] === today;
                    return (
                      <tr
                        key={item.key}
                        className={cn('hover:bg-slate-50/60 dark:hover:bg-slate-900/50', done && 'opacity-60')}
                      >
                        <td className="py-2.5 pr-3">
                          <Badge variant={rankVariant(item.rank)}>{ACTION_RANK_LABEL[item.rank] ?? '跟进'}</Badge>
                        </td>
                        <td className="py-2.5 pr-3 font-medium text-slate-800 dark:text-slate-100">
                          <span>{item.studentName}</span>
                          {reportId && item.studentId && (
                            <button
                              type="button"
                              onClick={() => setDossierStudent({ id: item.studentId!, name: item.studentName })}
                              aria-label={'查看 ' + item.studentName + ' 的续费档案'}
                              className="ml-1.5 whitespace-nowrap text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-300"
                            >
                              查看档案
                            </button>
                          )}
                          {otherKindsOf(item).length > 0 && (
                            <span
                              className="ml-1.5 inline-flex items-center rounded-full bg-violet-100 px-1.5 py-0.5 text-[11px] font-medium text-violet-700 dark:bg-violet-900/40 dark:text-violet-300"
                              title="这个学生同时还在其他行动名单里，一通电话一起谈"
                            >
                              还涉及：
                              {otherKindsOf(item)
                                .map((kind) => ACTION_KIND_LABEL[kind])
                                .join('、')}
                            </span>
                          )}
                          {done && (
                            <span className="ml-1.5 inline-flex items-center gap-0.5 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
                              已催
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-500 dark:text-slate-400">{item.grade || '—'}</td>
                        <td className="py-2.5 pr-3 text-slate-600 dark:text-slate-300">{item.owner}</td>
                        <td className="py-2.5 pr-3">
                          <span className="inline-flex flex-wrap items-center gap-1.5">
                            {(kindsByStudent.get(item.studentKey) ?? [item.kind]).map((kind) => (
                              <Badge key={kind} variant={kindVariant(kind)} size="sm">
                                {ACTION_KIND_LABEL[kind]}
                              </Badge>
                            ))}
                            {item.studentStatus && item.studentStatus !== '在读' && (
                              <Badge variant="warning" size="sm">
                                {item.studentStatus}
                              </Badge>
                            )}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-slate-600 dark:text-slate-300">{item.subject || '—'}</td>
                        <td
                          className={cn(
                            'py-2.5 pr-3 text-right tabular-nums font-semibold',
                            item.remainingHours === null
                              ? 'text-slate-500 dark:text-slate-400'
                              : item.rank === 0
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-amber-600 dark:text-amber-400',
                          )}
                        >
                          {item.remainingHours === null ? '—' : fmtHours(item.remainingHours) + 'h'}
                        </td>
                        <td className="min-w-[220px] py-2.5 pr-3 text-slate-600 dark:text-slate-300">
                          {item.riskReason}
                        </td>
                        <td className="min-w-[200px] py-2.5 pr-3 text-slate-600 dark:text-slate-300">{item.advice}</td>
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
                        <td className="py-2.5 pl-3">
                          {(() => {
                            const record = ledgerByKey.get(item.key);
                            const label = record ? ACTION_LEDGER_STATUS_LABEL[record.status] : '记录跟进';
                            const overdue =
                              record &&
                              record.status !== 'closed' &&
                              record.nextFollowDate !== null &&
                              record.nextFollowDate < today;
                            return (
                              <div className="flex flex-col items-start gap-1">
                                <button
                                  type="button"
                                  onClick={() => openLedgerEditor(item)}
                                  aria-label={'跟进记录 ' + item.studentName}
                                  className={cn(
                                    'whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium transition-colors',
                                    record?.status === 'closed'
                                      ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-300'
                                      : record
                                        ? 'bg-sky-100 text-sky-700 hover:bg-sky-200 dark:bg-sky-900/40 dark:text-sky-300'
                                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300',
                                  )}
                                >
                                  {label}
                                </button>
                                {record && record.status !== 'closed' && record.nextFollowDate && (
                                  <span
                                    className={cn(
                                      'whitespace-nowrap text-[11px]',
                                      overdue ? 'font-medium text-red-600 dark:text-red-400' : 'text-slate-500',
                                    )}
                                    title={record.assignee ? '负责人：' + record.assignee : undefined}
                                  >
                                    {overdue ? '已逾期 ' : '下次 '}
                                    {record.nextFollowDate}
                                  </span>
                                )}
                                {record?.autoClosed && (
                                  <span
                                    className="whitespace-nowrap text-[11px] text-emerald-600 dark:text-emerald-400"
                                    title={
                                      record.closeReason
                                        ? (ACTION_LEDGER_CLOSE_REASON_LABEL[record.closeReason] ?? record.closeReason)
                                        : undefined
                                    }
                                  >
                                    下一期自动验证
                                    {record.closeReason
                                      ? ' · ' +
                                        (ACTION_LEDGER_CLOSE_REASON_LABEL[record.closeReason] ?? record.closeReason)
                                      : ''}
                                  </span>
                                )}
                              </div>
                            );
                          })()}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
            口径：今天上课＝BI 按日排课快照中指定日期有排课的学生（零行已同步快照不生成名单，未同步也不生成）；
            本周即将结课＝本周（周一至周日）有排课且剩余课时不超过本周排课的两倍（含本周排完归零）；
            未排课＝上周有排课、本周无排课且仍有剩余课时（余额未知也列出，余额已耗尽不列）； 科次流失＝学生 ×
            科目沉默风险（连续两周实际已扣费 0h，且本周、下周都无有效排课）与低效预警（两周实际单科已扣费均低于
            2h）；缺快照、多科合并无法归属的仅留作待核实，不进入行动。续生未续＝续生率学生明细中未续学生；定金券不进入行动清单。
          </p>
        </CardBody>
      </Card>
      <StudentDossierDrawer
        reportId={reportId ?? null}
        studentId={dossierStudent?.id ?? null}
        studentName={dossierStudent?.name}
        onClose={() => setDossierStudent(null)}
      />
    </div>
  );
}
