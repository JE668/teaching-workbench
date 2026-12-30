import { useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, Target } from 'lucide-react';
import { cn } from '../../lib/utils';
import {
  MISTAKE_TAG_TAXONOMY,
  MISTAKE_TAG_COLORS,
  MISTAKE_TAG_ICONS,
  type ExamAnalysisResult,
  type StudentMistakeTrendItem,
} from '../../types/reports';

export function ExamAnalysisPanel({
  analysis,
  loading,
  trend,
}: {
  analysis: ExamAnalysisResult | null;
  loading: boolean;
  trend: StudentMistakeTrendItem[];
}) {
  const [activeTab, setActiveTab] = useState<'distribution' | 'review' | 'class-focus'>('distribution');
  return (
    <div className="space-y-4">
      {loading ? (
        <div className="flex items-center justify-center py-8">
          <Loader2 className="h-6 w-6 animate-spin text-brand-500" />
          <span className="ml-2 text-sm text-slate-500 dark:text-slate-400">加载阶测分析中…</span>
        </div>
      ) : analysis ? (
        <>
          {/* Tab 切换 */}
          <div className="flex gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1" role="tablist">
            <button
              role="tab"
              aria-selected={activeTab === 'distribution'}
              onClick={() => setActiveTab('distribution')}
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-medium transition',
                activeTab === 'distribution'
                  ? 'bg-white dark:bg-slate-900 text-brand-700 dark:text-brand-300 shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200',
              )}
            >
              错因分布
            </button>
            <button
              role="tab"
              aria-selected={activeTab === 'review'}
              onClick={() => setActiveTab('review')}
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-medium transition',
                activeTab === 'review'
                  ? 'bg-white dark:bg-slate-900 text-brand-700 dark:text-brand-300 shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200',
              )}
            >
              复习微计划
            </button>
            <button
              role="tab"
              aria-selected={activeTab === 'class-focus'}
              onClick={() => setActiveTab('class-focus')}
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-medium transition',
                activeTab === 'class-focus'
                  ? 'bg-white dark:bg-slate-900 text-brand-700 dark:text-brand-300 shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200',
              )}
            >
              全班重点
            </button>
          </div>

          {/* 错因分布 */}
          {activeTab === 'distribution' && (
            <div className="space-y-4">
              {/* 一级标签分布 */}
              <div>
                <h4 className="mb-2 text-xs font-medium text-slate-500 dark:text-slate-400">一级错因分布</h4>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                  {Object.entries(MISTAKE_TAG_TAXONOMY).map(([primary, secondaries]) => {
                    const count = analysis.summary.tag_distribution[primary] || 0;
                    const total = analysis.summary.analyzed_questions || 1;
                    const pct = total > 0 ? Math.round((count / total) * 100) : 0;
                    const color = MISTAKE_TAG_COLORS[primary] || 'bg-slate-500';
                    const icon = MISTAKE_TAG_ICONS[primary] || '•';
                    return (
                      <div
                        key={primary}
                        className="rounded-xl p-3 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900"
                      >
                        <div className="flex items-center gap-2 mb-1">
                          <span className="text-lg">{icon}</span>
                          <span className="font-medium text-slate-700 dark:text-slate-200">{primary}</span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-500"
                            style={{
                              width: pct + '%',
                              backgroundColor: color.replace('bg-', '').replace('-500', '-500'),
                            }}
                          />
                        </div>
                        <div className="mt-1 flex items-center justify-between text-xs">
                          <span className="text-slate-500 dark:text-slate-400">
                            {count} / {total} 题
                          </span>
                          <span
                            className="font-mono font-medium"
                            style={{ color: color.replace('bg-', '').replace('-500', '-500') }}
                          >
                            {pct}%
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 二级标签分布 */}
              <div>
                <h4 className="mb-2 text-xs font-medium text-slate-500 dark:text-slate-400">二级错因明细</h4>
                <div className="space-y-2">
                  {Object.entries(analysis.summary.secondary_distribution || {}).map(([tag, count]) => {
                    let primaryCategory = '';
                    for (const [primary, secondaries] of Object.entries(MISTAKE_TAG_TAXONOMY)) {
                      if (secondaries.includes(tag)) {
                        primaryCategory = primary;
                        break;
                      }
                    }
                    const color = primaryCategory ? MISTAKE_TAG_COLORS[primaryCategory] : 'bg-slate-500';
                    const total = analysis.summary.analyzed_questions || 1;
                    const pct = total > 0 ? Math.round((count / total) * 100) : 0;
                    return (
                      <div
                        key={tag}
                        className="rounded-lg p-2 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900"
                      >
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-xs font-medium text-slate-700 dark:text-slate-200">{tag}</span>
                          <span
                            className="text-xs font-mono font-medium"
                            style={{ color: color.replace('bg-', '').replace('-500', '-500') }}
                          >
                            {count} 题 ({pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: pct + '%',
                              backgroundColor: color.replace('bg-', '').replace('-500', '-500'),
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 题目级错因详情 */}
              <div>
                <h4 className="mb-2 text-xs font-medium text-slate-500 dark:text-slate-400">题目级错因详情</h4>
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {analysis.analyses.map((a, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg p-2 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900"
                    >
                      <div className="flex items-start gap-2">
                        <span className="shrink-0 text-xs font-mono text-slate-500 dark:text-slate-400 w-6">
                          Q{a.question_index + 1}
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 mb-1">
                            <span className="px-1.5 py-0.5 rounded text-[11px] bg-violet-50 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300">
                              {a.question_type}
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              置信度 {Math.round(a.confidence * 100)}%
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1 mb-1">
                            {a.mistake_tags.map((tag, ti) => {
                              const parts = tag.split(':');
                              const primary = parts[0];
                              const secondary = parts[1] || tag;
                              const color = MISTAKE_TAG_COLORS[primary] || 'bg-slate-500';
                              return (
                                <span
                                  key={ti}
                                  className="px-1.5 py-0.5 rounded text-[11px] font-medium ring-1 ring-inset"
                                  style={{
                                    backgroundColor: color.replace('bg-', '').replace('-500', '-100'),
                                    color: color.replace('bg-', '').replace('-500', '-700'),
                                    borderColor: color.replace('bg-', '').replace('-500', '-300'),
                                  }}
                                >
                                  {secondary}
                                </span>
                              );
                            })}
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">{a.root_cause}</p>
                          <div className="mt-1 flex flex-wrap gap-1">
                            {a.review_actions.map((action, ai) => (
                              <span
                                key={ai}
                                className="px-1.5 py-0.5 rounded text-[11px] bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-200"
                              >
                                {action}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 复习微计划 */}
          {activeTab === 'review' && (
            <div className="space-y-4">
              <p className="text-sm text-slate-600 dark:text-slate-300">
                基于错因分析生成的个性化复习微计划，建议在下次阶测前完成：
              </p>
              <div className="space-y-2">
                {Object.entries(analysis.summary.tag_distribution || {})
                  .filter(([, count]) => count > 0)
                  .sort(([, a], [, b]) => b - a)
                  .map(([primary, count]) => {
                    const secondaries = MISTAKE_TAG_TAXONOMY[primary] || [];
                    const color = MISTAKE_TAG_COLORS[primary] || 'bg-slate-500';
                    const icon = MISTAKE_TAG_ICONS[primary] || '•';
                    const reviewTips: Record<string, string[]> = {
                      概念不清: [
                        '重读教材对应章节，梳理核心定义/公式/定理条件',
                        '制作概念卡片：定义、性质、易混淆点对比',
                        '做同类型基础题 5-8 道，巩固概念应用',
                      ],
                      技巧缺失: [
                        '复盘典型例题，提炼解题路径/辅助线/换元套路',
                        '专项练习对应技巧题 3-5 道，形成肌肉记忆',
                        '整理「必会技巧」清单，考前速览',
                      ],
                      审题失误: [
                        '养成「圈画关键条件/单位/问法」习惯，做题前 30 秒必圈画',
                        '练习「逆向验证」：算出答案后代入原题检查',
                        '错题标注「漏读条件/单位/隐含条件」具体类型',
                      ],
                      计算粗心: [
                        '草稿纸分区书写，竖式计算对齐，符号单独核对',
                        '设「1 分钟心算/笔算自检」环节，专查抄写/符号/进退位',
                        '高频易错计算类型（如二次函数顶点、向量模长）单独专练',
                      ],
                      表达不规范: [
                        '对照评分标准，补全步骤/格式/单位/结论四要素',
                        '模拟规范作答 2-3 道大题，计时+自评',
                        '建立「扣分清单」：跳步、缺单位、格式错、不写结论',
                      ],
                      时间管理: [
                        '按「易→中→难」分级，设分级时间上限（易 30%/中 50%/难 20%）',
                        '模拟限时实战，练习「遇难题 3 分钟无思路果断标记跳过」',
                        '预留 8-10 分钟检查时间，优先查高分值题/易错点',
                      ],
                    };
                    const tips = reviewTips[primary] || ['针对性练习相关题型', '复盘错题根因', '考前重点速览'];
                    return (
                      <div
                        key={primary}
                        className="rounded-xl p-3 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900"
                      >
                        <div className="flex items-start gap-2 mb-2">
                          <div
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm font-medium"
                            style={{
                              backgroundColor: color.replace('bg-', '').replace('-500', '-100'),
                              color: color.replace('bg-', '').replace('-500', '-700'),
                            }}
                          >
                            {icon}
                          </div>
                          <div className="flex-1">
                            <div className="flex items-center justify-between">
                              <span className="font-medium text-slate-700 dark:text-slate-200">{primary}</span>
                              <span
                                className="text-xs font-mono"
                                style={{ color: color.replace('bg-', '').replace('-500', '-700') }}
                              >
                                {count} 题
                              </span>
                            </div>
                            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                              涉及二级标签：{secondaries.join('、')}
                            </p>
                          </div>
                        </div>
                        <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300 pl-4">
                          {tips.map((tip, ti) => (
                            <li key={ti} className="flex items-start gap-1">
                              <span className="shrink-0 text-emerald-500">→</span>
                              <span>{tip}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
              </div>
              {Object.keys(analysis.summary.tag_distribution || {}).length === 0 && (
                <div className="flex flex-col items-center py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  <CheckCircle2 className="mb-2 h-8 w-8 text-emerald-400" />
                  <p>暂无明显错因，建议保持现有复习节奏</p>
                </div>
              )}
            </div>
          )}

          {/* 全班重点复习 */}
          {activeTab === 'class-focus' && (
            <div className="space-y-4">
              {trend.length > 0 ? (
                <>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    基于该生历史 {trend.length} 次阶测错因趋势，结合本次分析，建议全班重点关注：
                  </p>
                  <div>
                    <h4 className="mb-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                      个人历史高频错因 Top 3
                    </h4>
                    {(() => {
                      const trendAgg: Record<string, number> = {};
                      trend.forEach((t) => {
                        Object.entries(t.tag_distribution || {}).forEach(([tag, count]) => {
                          trendAgg[tag] = (trendAgg[tag] || 0) + count;
                        });
                      });
                      return Object.entries(trendAgg)
                        .sort(([, a], [, b]) => b - a)
                        .slice(0, 3);
                    })().map(([tag, count], idx) => {
                      let primaryCategory = '';
                      for (const [primary, secondaries] of Object.entries(MISTAKE_TAG_TAXONOMY)) {
                        if (secondaries.includes(tag)) {
                          primaryCategory = primary;
                          break;
                        }
                      }
                      const color = primaryCategory ? MISTAKE_TAG_COLORS[primaryCategory] : 'bg-slate-500';
                      return (
                        <div
                          key={tag}
                          className="flex items-center gap-2 rounded-lg p-2 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900"
                        >
                          <span className="w-6 text-center font-medium text-brand-600">#{idx + 1}</span>
                          <span className="flex-1 text-sm font-medium text-slate-700 dark:text-slate-200">{tag}</span>
                          <div className="flex items-center gap-2">
                            <div
                              className="flex-1 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"
                              style={{ maxWidth: '120px' }}
                            >
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: Math.min(100, (count / (trend.length * 3)) * 100) + '%',
                                  backgroundColor: color.replace('bg-', '').replace('-500', '-500'),
                                }}
                              />
                            </div>
                            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 w-16 text-right">
                              {count} 次
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div>
                    <h4 className="mb-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                      本次阶测需警惕的错因（对比历史）
                    </h4>
                    <div className="space-y-2">
                      {Object.entries(analysis.summary.tag_distribution || {})
                        .filter(([, count]) => count > 0)
                        .sort(([, a], [, b]) => b - a)
                        .map(([primary, count]) => {
                          const trendCount = trend.reduce((sum, t) => sum + (t.tag_distribution[primary] || 0), 0);
                          const avgTrend = trend.length > 0 ? trendCount / trend.length : 0;
                          const isRising = count > avgTrend * 1.2;
                          const color = MISTAKE_TAG_COLORS[primary] || 'bg-slate-500';
                          return (
                            <div
                              key={primary}
                              className="rounded-lg p-2 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900"
                            >
                              <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                  <span
                                    className="px-1.5 py-0.5 rounded text-xs font-medium ring-1 ring-inset"
                                    style={{
                                      backgroundColor: color.replace('bg-', '').replace('-500', '-100'),
                                      color: color.replace('bg-', '').replace('-500', '-700'),
                                      borderColor: color.replace('bg-', '').replace('-500', '-300'),
                                    }}
                                  >
                                    {primary}
                                  </span>
                                  {isRising && (
                                    <span className="px-1.5 py-0.5 rounded text-[11px] bg-red-50 dark:bg-red-900/30 text-red-600 ring-1 ring-red-200">
                                      上升趋势 ⚠
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                                  <span>
                                    本次：
                                    <span
                                      className="font-mono"
                                      style={{ color: color.replace('bg-', '').replace('-500', '-700') }}
                                    >
                                      {count}
                                    </span>
                                  </span>
                                  <span>
                                    历史均值：<span className="font-mono">{avgTrend.toFixed(1)}</span>
                                  </span>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  </div>

                  <div className="rounded-xl p-3 bg-brand-50 ring-1 ring-brand-200 dark:ring-brand-800/50">
                    <h4 className="mb-2 text-xs font-medium text-brand-700 dark:text-brand-300 flex items-center gap-1">
                      <span>💡</span> 建议全班同步行动
                    </h4>
                    <ul className="space-y-1 text-xs text-brand-600">
                      <li>• 针对上升趋势错因，安排 1 节专项复习课或早自习专练</li>
                      <li>• 发布对应类型的「避坑指南」到班级群/学习通，家长协同监督</li>
                      <li>• 下次阶测命题时，同类型题目适当降低难度或增加引导条件</li>
                      <li>• 该生个性化：建议错题本按「一级错因」分类整理，周末专项复盘</li>
                    </ul>
                  </div>
                </>
              ) : (
                <div className="flex flex-col items-center py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  <Target className="mb-2 h-8 w-8 text-slate-300 dark:text-slate-500" />
                  <p>暂无历史阶测数据，无法生成趋势对比</p>
                  <p className="text-xs mt-1">积累 2 次以上阶测后可查看趋势分析</p>
                </div>
              )}
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-col items-center py-8 text-center text-sm text-slate-500 dark:text-slate-400">
          <AlertCircle className="mb-2 h-8 w-8 text-slate-300 dark:text-slate-500" />
          <p>暂无阶测错因分析数据</p>
          <p className="text-xs mt-1">添加阶测明细后，系统将自动分析错因分布</p>
        </div>
      )}
    </div>
  );
}
