import { useState } from 'react';
import { Loader2, Target } from 'lucide-react';
import { cn } from '../../lib/utils';
import {
  KnowledgePointCategory,
  KNOWLEDGE_CATEGORY_COLORS,
  KNOWLEDGE_CATEGORY_LABELS,
  KNOWLEDGE_CATEGORY_ICONS,
  type KnowledgeRadarData,
  type WeakPoint,
  type RemedialExercise,
} from '../../types/reports';

export function KnowledgeRadarPanel({
  data,
  loading,
  weakPoints,
  remedialExercises,
}: {
  data: KnowledgeRadarData | null;
  loading: boolean;
  weakPoints: WeakPoint[];
  remedialExercises: RemedialExercise[];
}) {
  const [activeTab, setActiveTab] = useState<'radar' | 'weak' | 'remedial'>('radar');
  const knowledgeRadar = data;
  return (
    <div className="space-y-4">
      {loading ? (
        <div className="flex items-center justify-center py-8">
          <Loader2 className="h-6 w-6 animate-spin text-brand-500" />
          <span className="ml-2 text-sm text-slate-500 dark:text-slate-400">加载知识图谱中…</span>
        </div>
      ) : knowledgeRadar ? (
        <>
          {/* Tab 切换 */}
          <div className="flex gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1" role="tablist">
            <button
              role="tab"
              aria-selected={activeTab === 'radar'}
              onClick={() => setActiveTab('radar')}
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-medium transition',
                activeTab === 'radar'
                  ? 'bg-white dark:bg-slate-900 text-brand-700 dark:text-brand-300 shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200',
              )}
            >
              知识雷达
            </button>
            <button
              role="tab"
              aria-selected={activeTab === 'weak'}
              onClick={() => setActiveTab('weak')}
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-medium transition',
                activeTab === 'weak'
                  ? 'bg-white dark:bg-slate-900 text-brand-700 dark:text-brand-300 shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200',
              )}
            >
              薄弱点（{weakPoints.length}）
            </button>
            <button
              role="tab"
              aria-selected={activeTab === 'remedial'}
              onClick={() => setActiveTab('remedial')}
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-medium transition',
                activeTab === 'remedial'
                  ? 'bg-white dark:bg-slate-900 text-brand-700 dark:text-brand-300 shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200',
              )}
            >
              补缺推荐（{remedialExercises.length}）
            </button>
          </div>

          {/* 知识雷达图 */}
          {activeTab === 'radar' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {(['concept', 'skill', 'method', 'habit'] as KnowledgePointCategory[]).map((cat) => (
                  <div
                    key={cat}
                    className="rounded-xl p-4 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900"
                  >
                    <div className="flex items-center gap-2 mb-3">
                      <span
                        className="flex h-6 w-6 items-center justify-center rounded-lg text-xs font-medium"
                        style={{
                          backgroundColor: KNOWLEDGE_CATEGORY_COLORS[cat] + '20',
                          color: KNOWLEDGE_CATEGORY_COLORS[cat],
                        }}
                      >
                        {KNOWLEDGE_CATEGORY_ICONS[cat]}
                      </span>
                      <span className="font-medium text-slate-700 dark:text-slate-200">
                        {KNOWLEDGE_CATEGORY_LABELS[cat]}
                      </span>
                    </div>
                    <div className="space-y-2">
                      {knowledgeRadar[cat].map((point, idx) => (
                        <div key={idx} className="flex items-center gap-2 text-xs">
                          <div className="flex-1 min-w-0">
                            <div className="flex justify-between mb-0.5">
                              <span className="truncate text-slate-600 dark:text-slate-300">{point.name}</span>
                              <span className="text-slate-500 dark:text-slate-400 font-mono">
                                {Math.round(point.mastery)}%
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className="h-full rounded-full transition-all duration-500"
                                style={{
                                  width: point.mastery + '%',
                                  backgroundColor: KNOWLEDGE_CATEGORY_COLORS[cat],
                                }}
                              />
                            </div>
                          </div>
                        </div>
                      ))}
                      {knowledgeRadar[cat].length === 0 && (
                        <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-2">暂无知识点</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* 总览统计 */}
              <div className="grid grid-cols-4 gap-3 text-center">
                {(['concept', 'skill', 'method', 'habit'] as KnowledgePointCategory[]).map((cat) => {
                  const points = knowledgeRadar[cat];
                  const avg =
                    points.length > 0 ? Math.round(points.reduce((s, p) => s + p.mastery, 0) / points.length) : 0;
                  return (
                    <div
                      key={cat}
                      className="rounded-xl p-3 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900"
                    >
                      <div className="text-2xl font-bold" style={{ color: KNOWLEDGE_CATEGORY_COLORS[cat] }}>
                        {avg}%
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {KNOWLEDGE_CATEGORY_LABELS[cat]} 平均掌握度
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 薄弱点列表 */}
          {activeTab === 'weak' && (
            <div className="space-y-2">
              {weakPoints.length === 0 ? (
                <div className="flex flex-col items-center py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  <Target className="mb-2 h-8 w-8 text-slate-300 dark:text-slate-500" />
                  <p>暂无薄弱点，太棒了！</p>
                </div>
              ) : (
                weakPoints.map((wp, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl p-3 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900 hover:ring-brand-200 dark:hover:ring-brand-800/50 transition"
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-medium"
                        style={{
                          backgroundColor: KNOWLEDGE_CATEGORY_COLORS[wp.point_category] + '20',
                          color: KNOWLEDGE_CATEGORY_COLORS[wp.point_category],
                        }}
                      >
                        {KNOWLEDGE_CATEGORY_ICONS[wp.point_category]}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                            {wp.point_name}
                          </span>
                          <span
                            className="px-2 py-0.5 text-[11px] font-medium rounded-full ring-1 ring-inset"
                            style={{
                              backgroundColor: KNOWLEDGE_CATEGORY_COLORS[wp.point_category] + '20',
                              color: KNOWLEDGE_CATEGORY_COLORS[wp.point_category],
                              borderColor: KNOWLEDGE_CATEGORY_COLORS[wp.point_category] + '40',
                            }}
                          >
                            {KNOWLEDGE_CATEGORY_LABELS[wp.point_category]}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <span className="flex items-center gap-1">
                            <span className="font-mono" style={{ color: KNOWLEDGE_CATEGORY_COLORS[wp.point_category] }}>
                              {Math.round(wp.mastery_level)}%
                            </span>{' '}
                            掌握度
                          </span>
                          <span className="flex items-center gap-1 text-amber-600">
                            ⚠ {wp.evidence_count} 次薄弱记录
                          </span>
                        </div>
                        <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">{wp.evidence_count}</p>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* 补缺推荐 */}
          {activeTab === 'remedial' && (
            <div className="space-y-2">
              {remedialExercises.length === 0 ? (
                <div className="flex flex-col items-center py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  <Target className="mb-2 h-8 w-8 text-slate-300 dark:text-slate-500" />
                  <p>暂无补缺推荐</p>
                </div>
              ) : (
                remedialExercises.map((re, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl p-3 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900 hover:ring-brand-200 dark:hover:ring-brand-800/50 transition"
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-medium"
                        style={{
                          backgroundColor: KNOWLEDGE_CATEGORY_COLORS.skill + '20',
                          color: KNOWLEDGE_CATEGORY_COLORS.skill,
                        }}
                      >
                        {KNOWLEDGE_CATEGORY_ICONS.skill}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-slate-700 dark:text-slate-200 truncate">{re.content}</span>
                          <span
                            className="px-2 py-0.5 text-[11px] font-medium rounded-full ring-1 ring-inset"
                            style={{
                              backgroundColor: KNOWLEDGE_CATEGORY_COLORS.skill + '20',
                              color: KNOWLEDGE_CATEGORY_COLORS.skill,
                              borderColor: KNOWLEDGE_CATEGORY_COLORS.skill + '40',
                            }}
                          >
                            {KNOWLEDGE_CATEGORY_LABELS.skill}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">{re.content}</p>
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="flex items-center gap-1">关联：{re.track}</span>
                          <span className="flex items-center gap-1 text-emerald-600">{re.seq} 序号</span>
                          <span className="flex items-center gap-1 text-blue-600">{re.band}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-col items-center py-8 text-center text-sm text-slate-500 dark:text-slate-400">
          <Target className="mb-2 h-8 w-8 text-slate-300 dark:text-slate-500" />
          <p>暂无知识图谱数据</p>
        </div>
      )}
    </div>
  );
}
