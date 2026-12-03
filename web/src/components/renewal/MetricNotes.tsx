import { useState } from 'react';
import { ChevronDown, Info } from 'lucide-react';
import { cn } from '../../lib/utils';
import { TAB_LABELS } from '../../lib/renewal';

/**
 * 口径说明卡 —— 「这个率是拿谁除谁」只说一次，说完能收。
 *
 * 为什么要它：总预存率 70.5% 和学段预存率 68.6% / 75.0% / 75.0% 并排摆着，
 * 不知道分母来源的人第一反应是「哪个错了」。差距不是错，是分母不同：
 * 总口径把非毕业班 242 人的大基数一起算进分母，学段口径各算各的。
 * 这类问题没法靠调颜色解决，只能把算法写出来。
 *
 * 两处刻意：
 *   1. 默认展开 —— 藏在折叠里的说明等于没写；但允许收起，看得懂的人不被打扰。
 *   2. 每个 tab 给不同的表，不写「同上」这种要回翻的话。
 */
const TABS_WITH_NOTES = ['stage', 'hours', 'manager', 'group'];

interface Row {
  label: string;
  formula: string;
  source: string;
}

function rowsFor(tab: string): { title: string; note: string; rows: Row[] } {
  if (tab === 'hours') {
    return {
      title: '课时口径',
      note: '课时表按学生剩余课时分档，看的是「课时快用完的人在哪一档」，和学段表不是同一批分母。',
      rows: [
        { label: '在读 / 预存', formula: '按 0-12 / 12-24 / 24-40 / 40-60 / 60-80 / 80+ 小时六档分别计数', source: '同一学生可落入不同科目的档位，跨档不重复计人数' },
        { label: '预存率', formula: '预存人数 ÷ 在读人数', source: '分母取同档在读，不跨档相加' },
        { label: '空值', formula: '缺网格的教师不计 0', source: '报表没提供该教师的课时学生网格，按缺失处理，图下会角标提示' },
      ],
    };
  }
  if (tab === 'manager') {
    return {
      title: '学管业绩口径',
      note: '业绩是「钱」，续费是「人」，两张表单位不同，达成率只看同一学管师名下的对应关系。',
      rows: [
        { label: '目标', formula: '学管师计划目标（人数 / 金额）', source: '取自计划分配表，按学管师聚合' },
        { label: '实签', formula: '个人业绩统计中该学管师名下续费合同业绩合计', source: '业绩表无学生 ID，按「姓名 + 合同年级」对齐' },
        { label: '达成率', formula: '实签 ÷ 目标', source: '目标为 0 或缺失时不计算，显示 —' },
        { label: '预存转化', formula: '单独统计，不并入续生率', source: '上月预存转续费的 12 笔 500 元走白名单：业绩照算，但不进续生率' },
      ],
    };
  }
  if (tab === 'group') {
    return {
      title: '科组口径',
      note: '把老师并到科组后，人数和率都重算一次，所以科组合计与「各科目相加」可能差几人 —— 差的是跨科组兼课的学生。',
      rows: [
        { label: '汇总', formula: '同一科组老师的明细相加', source: '科组小计不重复计入学习中心总计' },
        { label: '预存率', formula: '科组预存人数 ÷ 科组在读人数', source: '分子分母同源，不用全校分母' },
        { label: '缺失', formula: '某老师某科组无数据时不计 0', source: '按缺失跳过，科组合计只加有值的行' },
      ],
    };
  }
  return {
    title: '学段口径',
    note: '总预存率 70.5% 低于初三/高三的 75.0%，不是数据错：非毕业班 242 人基数大、预存率 68.6%，把整体拉下来了。看学段要横向比，别拿总口径跟单学段比。',
    rows: [
      { label: '学生在读', formula: '学段表「在读人数」合计', source: '38 位教师明细相加，不含科组小计与学习中心总计' },
      { label: '已预存', formula: '学段表「预存人数」合计', source: '同一学生在多科目被预存只算一次' },
      { label: '总预存率', formula: '总预存 ÷ 总在读', source: '全校统一分母，当前批次为 342 人' },
      { label: '学段预存率', formula: '该学段预存 ÷ 该学段在读', source: '非毕业班 166/242 = 68.6%，初三 60/80 = 75.0%，高三 15/20 = 75.0%' },
      { label: '非毕业班预存', formula: '不含初三、高三的在读学生中的预存人数', source: '高一、高二为主，含部分初中非毕业年级' },
    ],
  };
}

export default function MetricNotes({ tab }: { tab: string }) {
  const [open, setOpen] = useState(true);
  if (!TABS_WITH_NOTES.includes(tab)) return null;
  const { title, note, rows } = rowsFor(tab);

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-slate-50/60 p-4 dark:border-slate-700/60 dark:bg-slate-900/50" aria-labelledby="metric-notes-title">
      <button type="button" onClick={() => setOpen(value => !value)} aria-expanded={open} className="flex w-full items-center gap-2 text-left">
        <Info className="h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" aria-hidden />
        <span id="metric-notes-title" className="text-sm font-semibold text-slate-700 dark:text-slate-200">{title}说明</span>
        <span className="truncate text-xs text-slate-400 dark:text-slate-500">· {TAB_LABELS[tab] || tab}</span>
        <ChevronDown className={cn('ml-auto h-4 w-4 shrink-0 text-slate-400 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">{note}</p>
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[88px_1fr]">
            {rows.map(row => (
              <div key={row.label} className="contents">
                <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">{row.label}</dt>
                <dd className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  <span className="font-medium text-slate-800 dark:text-slate-100">{row.formula}</span>
                  <span className="text-slate-400 dark:text-slate-500"> · {row.source}</span>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </section>
  );
}
