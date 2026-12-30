import { useState } from 'react';
import { ChevronDown, Info } from 'lucide-react';
import { cn } from '../../lib/utils';
import { TAB_LABELS, type TeacherStatRow } from '../../lib/renewal';

/**
 * 口径说明卡 —— 「这个率是拿谁除谁」只说一次，说完能收。
 *
 * 为什么要它：总预存率与学段预存率并排摆着，不知道分母来源的人第一反应是「哪个错了」。
 * 差距不是错，是分母不同：总口径把非毕业班的大基数一起算进分母，学段口径各算各的。
 * 这类问题没法靠调颜色解决，只能把算法写出来。
 *
 * 两处刻意：
 *   1. 默认展开 —— 藏在折叠里的说明等于没写；但允许收起，看得懂的人不被打扰。
 *   2. 数字全部由当前批次明细现算 —— 早先这里写死了「70.5%」「242 人」，
 *      换一个月的批次就成了错误说明，比没有说明更糟。
 */
const TABS_WITH_NOTES = ['stage', 'hours', 'manager', 'group'];

interface Row {
  label: string;
  formula: string;
  source: string;
}

interface LiveStats {
  base: number | null;
  prepaid: number | null;
  renewed: number | null;
  nongradEnroll: number | null;
  nongradPrepaid: number | null;
  g9Enroll: number | null;
  g9Prepaid: number | null;
  g12Enroll: number | null;
  g12Prepaid: number | null;
}

function sumKnown(values: (number | null | undefined)[]): number | null {
  let total = 0;
  let seen = false;
  for (const value of values) {
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    total += value;
    seen = true;
  }
  return seen ? total : null;
}

function num(value: number | null): string {
  return value === null ? '—' : value.toLocaleString('zh-CN');
}

function pct(numerator: number | null, denominator: number | null): string {
  if (numerator === null || denominator === null || denominator <= 0) return '—';
  return `${((numerator / denominator) * 100).toFixed(1)}%`;
}

function fraction(numerator: number | null, denominator: number | null): string {
  if (numerator === null || denominator === null) return '—';
  return `${numerator}/${denominator}`;
}

function liveStats(rows: TeacherStatRow[] | undefined): LiveStats | null {
  if (!rows || rows.length === 0) return null;
  const pick = (key: keyof TeacherStatRow) => rows.map((row) => row[key] as number | null | undefined);
  const extra = (key: string) => rows.map((row) => row.extra?.[key]);
  return {
    base: sumKnown(pick('baseCount')),
    prepaid: sumKnown(pick('prepaidCount')),
    renewed: sumKnown(pick('renewedCount')),
    nongradEnroll: sumKnown(extra('enroll_nongrad')),
    nongradPrepaid: sumKnown(extra('prepaid_nongrad')),
    g9Enroll: sumKnown(extra('enroll_g9')),
    g9Prepaid: sumKnown(extra('prepaid_g9')),
    g12Enroll: sumKnown(extra('enroll_g12')),
    g12Prepaid: sumKnown(extra('prepaid_g12')),
  };
}

function rowsFor(tab: string, stats: LiveStats | null): { title: string; note: string; rows: Row[] } {
  const totalRate = stats ? pct(stats.prepaid, stats.base) : '—';
  const nongradRate = stats ? pct(stats.nongradPrepaid, stats.nongradEnroll) : '—';
  const g9Rate = stats ? pct(stats.g9Prepaid, stats.g9Enroll) : '—';
  const g12Rate = stats ? pct(stats.g12Prepaid, stats.g12Enroll) : '—';

  if (tab === 'hours') {
    return {
      title: '课时口径',
      note: '课时表按学生剩余课时分档，看的是「课时快用完的人在哪一档」，和学段表不是同一批分母。',
      rows: [
        {
          label: '在读 / 预存',
          formula: '按 0-12 / 12-24 / 24-40 / 40-60 / 60-80 / 80+ 小时六档分别计数',
          source: '同一学生可落入不同科目的档位，跨档不重复计人数',
        },
        {
          label: '预存率',
          formula: '预存人数 ÷ 在读人数',
          source: stats
            ? `本批次 ${fraction(stats.prepaid, stats.base)} = ${totalRate}（全档合计口径）`
            : '分母取同档在读，不跨档相加',
        },
        {
          label: '空值',
          formula: '缺网格的教师不计 0',
          source: '报表没提供该教师的课时学生网格，按缺失处理，图下会角标提示',
        },
      ],
    };
  }
  if (tab === 'manager') {
    return {
      title: '学管业绩口径',
      note: '业绩是「钱」，续费是「人」，两张表单位不同，达成率只看同一学管师名下的对应关系。',
      rows: [
        { label: '目标', formula: '学管师计划目标（人数 / 金额）', source: '取自计划分配表，按学管师聚合' },
        {
          label: '实签',
          formula: '个人业绩统计中该学管师名下续费合同业绩合计',
          source: '业绩表无学生 ID，按「姓名 + 合同年级」对齐',
        },
        { label: '达成率', formula: '实签 ÷ 目标', source: '目标为 0 或缺失时不计算，显示 —' },
        {
          label: '预存转化',
          formula: '单独统计，不并入续生率',
          source: '上月预存转续费订单走白名单：业绩照算，但不进续生率；面额默认 500 元，可在「业绩对账」里按月修改',
        },
      ],
    };
  }
  if (tab === 'group') {
    return {
      title: '科组口径',
      note: '把老师并到科组后，人数和率都重算一次，所以科组合计与「各科目相加」可能差几人 —— 差的是跨科组兼课的学生。',
      rows: [
        { label: '汇总', formula: '同一科组老师的明细相加', source: '科组小计不重复计入学习中心总计' },
        {
          label: '预存率',
          formula: '科组预存人数 ÷ 科组在读人数',
          source: stats ? `本批次 ${fraction(stats.prepaid, stats.base)} = ${totalRate}` : '分子分母同源，不用全校分母',
        },
        { label: '缺失', formula: '某老师某科组无数据时不计 0', source: '按缺失跳过，科组合计只加有值的行' },
      ],
    };
  }
  return {
    title: '学段口径',
    note: stats
      ? `总预存率 ${totalRate} 与初三 ${g9Rate}、高三 ${g12Rate} 的差距来自分母而不是数据错：非毕业班 ${num(stats.nongradEnroll)} 人次基数最大，预存率 ${nongradRate}，把整体拉下来了。看学段要横向比，别拿总口径跟单学段比。`
      : '总预存率与学段预存率的分母不同：总口径把非毕业班的大基数一起算进分母，学段口径各算各的。看学段要横向比，别拿总口径跟单学段比。',
    rows: [
      {
        label: '学生在读',
        formula: '学段表「在读人数」合计',
        source: stats
          ? `本批次 ${num(stats.base)} 人次（教师×科次口径，同一学生多科重复计）`
          : '教师明细相加，不含科组小计与学习中心总计',
      },
      {
        label: '已预存',
        formula: '学段表「预存人数」合计',
        source: stats ? `本批次 ${num(stats.prepaid)} 人次` : '同一学生在多科目被预存会各算一次',
      },
      {
        label: '总预存率',
        formula: '总预存 ÷ 总在读',
        source: stats ? `${fraction(stats.prepaid, stats.base)} = ${totalRate}，全校统一分母` : '全校统一分母',
      },
      {
        label: '学段预存率',
        formula: '该学段预存 ÷ 该学段在读',
        source: stats
          ? `非毕业班 ${fraction(stats.nongradPrepaid, stats.nongradEnroll)} = ${nongradRate}，初三 ${fraction(stats.g9Prepaid, stats.g9Enroll)} = ${g9Rate}，高三 ${fraction(stats.g12Prepaid, stats.g12Enroll)} = ${g12Rate}`
          : '各学段自算，不跨学段相加',
      },
      {
        label: '非毕业班预存',
        formula: '不含初三、高三的在读学生中的预存人数',
        source: '高一、高二为主，含部分初中非毕业年级',
      },
    ],
  };
}

export default function MetricNotes({ tab, rows }: { tab: string; rows?: TeacherStatRow[] }) {
  const [open, setOpen] = useState(true);
  if (!TABS_WITH_NOTES.includes(tab)) return null;
  const { title, note, rows: notes } = rowsFor(tab, liveStats(rows));

  return (
    <section
      className="rounded-2xl border border-slate-200/80 bg-slate-50/60 p-4 dark:border-slate-700/60 dark:bg-slate-900/50"
      aria-labelledby="metric-notes-title"
    >
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 text-left"
      >
        <Info className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden />
        <span id="metric-notes-title" className="text-sm font-semibold text-slate-700 dark:text-slate-200">
          {title}说明
        </span>
        <span className="truncate text-xs text-slate-500 dark:text-slate-400">· {TAB_LABELS[tab] || tab}</span>
        <ChevronDown
          className={cn('ml-auto h-4 w-4 shrink-0 text-slate-500 transition-transform', open && 'rotate-180')}
          aria-hidden
        />
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">{note}</p>
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[88px_1fr]">
            {notes.map((row) => (
              <div key={row.label} className="contents">
                <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">{row.label}</dt>
                <dd className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  <span className="font-medium text-slate-800 dark:text-slate-100">{row.formula}</span>
                  <span className="text-slate-500 dark:text-slate-400"> · {row.source}</span>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </section>
  );
}
