import { useState } from 'react';
import { AlertTriangle, BarChart3, GraduationCap, TrendingUp } from 'lucide-react';
import { cn } from '../lib/utils';
import { Card, CardBody } from '../components/ui/Card';
import { MatchPanel } from './volunteer/MatchPanel';
import { RecommendPanel } from './volunteer/RecommendPanel';
import { ScoresPanel } from './volunteer/ScoresPanel';
import { PlansPanel } from './volunteer/PlansPanel';
import { IndicatorsPanel } from './volunteer/IndicatorsPanel';

type TabKey = 'match' | 'recommend' | 'scores' | 'plans' | 'indicators';

const TABS: Array<{ key: TabKey; label: string; icon: typeof GraduationCap; hint: string }> = [
  { key: 'match', label: '模拟匹配', icon: GraduationCap, hint: '按分数与等级算冲 / 稳 / 保' },
  { key: 'recommend', label: '中职推荐', icon: TrendingUp, hint: '3+4 与中职按分差推荐' },
  { key: 'scores', label: '分数线', icon: BarChart3, hint: '历年最低分与等级要求' },
  { key: 'plans', label: '招生计划', icon: GraduationCap, hint: '各校各批次名额' },
  { key: 'indicators', label: '指标分配', icon: AlertTriangle, hint: '初中指标名额与分差' },
];

/**
 * 中考志愿填报模拟。
 *
 * 2026-12 改造：原来五块逻辑全挤在一个 717 行的组件里，三张查询表一次渲染上千行、
 * 筛选还因为「setState 后立刻读闭包」而失效。现在按 tab 拆成五个面板，
 * 每个面板自己管请求（筛选值走 useEffect），三张表统一用 DataTable（搜索 / 排序 / 分页）。
 */
export default function VolunteerInfo() {
  const [activeTab, setActiveTab] = useState<TabKey>('match');

  return (
    <div className="mx-auto max-w-[1500px] space-y-6 p-4 sm:p-6">
      <header className="overflow-hidden rounded-3xl border border-brand-100 bg-gradient-to-br from-brand-50 via-white to-violet-50 p-6 shadow-soft dark:border-brand-900/60 dark:from-brand-950/50 dark:via-slate-900 dark:to-violet-950/40 sm:p-8">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-3xl">
            <div className="mb-3 inline-flex items-center gap-2 rounded-full bg-white/80 px-3 py-1 text-xs font-semibold text-brand-700 ring-1 ring-brand-100 dark:bg-slate-900/80 dark:text-brand-300 dark:ring-brand-800/50">
              <GraduationCap className="h-3.5 w-3.5" /> 中考志愿填报模拟
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-3xl">
              中考志愿填报模拟系统
            </h1>
            <p className="mt-3 text-sm leading-6 text-slate-600 dark:text-slate-300 sm:text-base">
              输入分数与等级，自动模拟「冲 / 稳 / 保」匹配，智能推荐中职院校，查询历年分数线与招生计划。
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {TABS.map((tab) => (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                title={tab.hint}
                className={cn(
                  'rounded-xl px-4 py-2 text-sm font-medium transition-colors',
                  activeTab === tab.key
                    ? 'bg-brand-600 text-white shadow-soft'
                    : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700 dark:hover:bg-slate-900/50',
                )}
              >
                <tab.icon className="mr-1.5 inline h-4 w-4" />
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {activeTab === 'match' ? <MatchPanel /> : null}
      {activeTab === 'recommend' ? <RecommendPanel /> : null}
      {activeTab === 'scores' ? <ScoresPanel /> : null}
      {activeTab === 'plans' ? <PlansPanel /> : null}
      {activeTab === 'indicators' ? <IndicatorsPanel /> : null}

      <Card className="border-slate-200 bg-slate-50/50 dark:border-slate-700/60 dark:bg-slate-900/40">
        <CardBody className="space-y-2 p-4 text-sm text-slate-600 dark:text-slate-300">
          <p className="font-medium text-slate-700 dark:text-slate-200">数据说明</p>
          <ul className="list-inside list-disc space-y-1">
            <li>数据来源：中山市招生考试办官方发布的历年中考分数线、招生计划、指标分配数据</li>
            <li>「冲 / 稳 / 保」划分：冲（-10 ≤ 分差 ≤ 0）、稳（0 &lt; 分差 ≤ 15）、保（分差 &gt; 15）</li>
            <li>录取概率基于 Logistic 模型估算（diff=+5 时约 50%，diff=+20 时约 95%）</li>
            <li>C 等级限制：所有公办 + 民办参公的自主 / 指标 / A / B 类不可填报</li>
            <li>3+4 中本贯通按高分数线筛选，中职学校按低分数线筛选</li>
            <li>数据每年更新一次，建议以当年官方公布为准</li>
          </ul>
        </CardBody>
      </Card>
    </div>
  );
}
