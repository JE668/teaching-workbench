import { useEffect, useState } from 'react';
import { GraduationCap, Search, Download, AlertTriangle, TrendingUp, BarChart3 } from 'lucide-react';
import { api } from '../api/client';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { useToast } from '../components/ui/Toast';
import { cn } from '../lib/utils';

export default function VolunteerInfo() {
  const { success, error } = useToast();

  const [activeTab, setActiveTab] = useState<'match' | 'recommend' | 'scores' | 'plans' | 'indicators'>('match');

  // 模拟匹配状态
  const [matchForm, setMatchForm] = useState({
    year: '2026',
    planType: 'A',
    totalScore: '',
    grades: { bio: 'A', geo: 'A', his: 'A', pol: 'A' },
  });
  // 与微服务 engine.simulate_match 的返回契约保持一致（snake_case）
  const [matchResult, setMatchResult] = useState<{
    rush: any[];
    stable: any[];
    backup: any[];
    grade_failed: any[];
    has_c_grade: boolean;
    c_grade_note: string;
  } | null>(null);
  const [matching, setMatching] = useState(false);

  // 推荐中职状态
  const [recommendForm, setRecommendForm] = useState({
    year: '2026',
    score: '',
  });
  const [recommendResult, setRecommendResult] = useState<any[]>([]);
  const [recommending, setRecommending] = useState(false);

  // 分数线/招生计划/指标分配状态
  const [scores, setScores] = useState<any[]>([]);
  const [plans, setPlans] = useState<any[]>([]);
  const [indicators, setIndicators] = useState<any[]>([]);
  const [loadingData, setLoadingData] = useState<string | null>(null);
  const [scoreFilters, setScoreFilters] = useState({ year: '2026', type: 'A' });
  const [planFilters, setPlanFilters] = useState({ year: '2026' });
  const [indicatorFilters, setIndicatorFilters] = useState({ year: '2026', juniorSchool: '' });

  const tabs: Array<{ key: 'match' | 'recommend' | 'scores' | 'plans' | 'indicators'; label: string; icon: typeof GraduationCap }> = [
    { key: 'match', label: '模拟匹配', icon: GraduationCap },
    { key: 'recommend', label: '中职推荐', icon: TrendingUp },
    { key: 'scores', label: '分数线', icon: BarChart3 },
    { key: 'plans', label: '招生计划', icon: GraduationCap },
    { key: 'indicators', label: '指标分配', icon: AlertTriangle },
  ];

  // 微服务直接返回裸数组（历史包络 {rows: []} 兼容保留）
  const toRows = (r: unknown): any[] => (Array.isArray(r) ? r : (r as any)?.rows || []);

  async function loadScores() {
    setLoadingData('scores');
    try {
      const response = await api.get(`/volunteer/scores?year=${scoreFilters.year}&type=${scoreFilters.type}`);
      setScores(toRows(response));
    } catch (e) {
      error('加载分数线失败');
    } finally {
      setLoadingData(null);
    }
  }

  async function loadPlans() {
    setLoadingData('plans');
    try {
      const response = await api.get(`/volunteer/plans?year=${planFilters.year}`);
      setPlans(toRows(response));
    } catch (e) {
      error('加载招生计划失败');
    } finally {
      setLoadingData(null);
    }
  }

  async function loadIndicators() {
    setLoadingData('indicators');
    try {
      const params = new URLSearchParams({ year: indicatorFilters.year });
      if (indicatorFilters.juniorSchool) params.set('juniorSchool', indicatorFilters.juniorSchool);
      const response = await api.get(`/volunteer/indicators?${params.toString()}`);
      setIndicators(toRows(response));
    } catch (e) {
      error('加载指标分配失败');
    } finally {
      setLoadingData(null);
    }
  }

  // 切到这三个 tab 时自动拉数据（此前只有切下拉/点按钮才加载，进 tab 是空表，体验等同「加载失败」）
  useEffect(() => {
    if (activeTab === 'scores') loadScores();
    else if (activeTab === 'plans') loadPlans();
    else if (activeTab === 'indicators') loadIndicators();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  async function doMatch() {
    if (!matchForm.totalScore) {
      error('请输入中考总分');
      return;
    }
    setMatching(true);
    try {
      const response = await api.post('/volunteer/match', {
        year: matchForm.year,
        planType: matchForm.planType,
        totalScore: Number(matchForm.totalScore),
        grades: matchForm.grades,
      });
      setMatchResult(response);
      success('模拟匹配完成');
    } catch (e) {
      error(e instanceof Error ? e.message : '模拟匹配失败');
    } finally {
      setMatching(false);
    }
  }

  async function doRecommend() {
    if (!recommendForm.score) {
      error('请输入中考总分');
      return;
    }
    setRecommending(true);
    try {
      const response = await api.post('/volunteer/recommend', {
        year: recommendForm.year,
        score: Number(recommendForm.score),
      });
      // 微服务返回 { recommendations: [...] } 对象，取数组部分
      setRecommendResult(Array.isArray(response) ? response : response.recommendations || []);
      success('中职推荐完成');
    } catch (e) {
      error(e instanceof Error ? e.message : '推荐失败');
    } finally {
      setRecommending(false);
    }
  }

  async function downloadScores() {
    if (scores.length === 0) return;
    const headers = ['学校', '属性', '批次', '计划类型', '校区', '最低分', '单科等级要求', '总等级要求'];
    const rows = scores.map(s => [
      s.school_name || '',
      s.attr || '',
      s.batch || '',
      s.plan_type || '',
      s.campus || '',
      s.min_score || '',
      s.subject_grade_req || '/',
      s.total_grade_req || '/',
    ]);
    const csv = [headers, ...rows].map(r => r.map(v => `"${v}"`).join(',')).join('\n');
    const blob = new Blob([new TextEncoder().encode('﻿' + csv)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `分数线_${scoreFilters.year}_${scoreFilters.type}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function formatScoreRow(s: any) {
    return (
      <tr key={s.score_id} className="hover:bg-slate-50/50 dark:hover:bg-slate-900/40">
        <td className="px-4 py-3 text-slate-700 dark:text-slate-200">{s.school_name}</td>
        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{s.attr}</td>
        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{s.batch}</td>
        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{s.plan_type}</td>
        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{s.campus || '-'}</td>
        <td className="px-4 py-3 tabular-nums font-medium text-slate-700 dark:text-slate-200">{s.min_score}</td>
        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{s.subject_grade_req || '/'}</td>
        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{s.total_grade_req || '/'}</td>
      </tr>
    );
  }

  function formatPlanRow(p: any) {
    return (
      <tr key={p.plan_id} className="hover:bg-slate-50/50 dark:hover:bg-slate-900/40">
        <td className="px-4 py-3 text-slate-700 dark:text-slate-200">{p.school_name}</td>
        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{p.attr}</td>
        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{p.batch}</td>
        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{p.plan_type}</td>
        <td className="px-4 py-3 tabular-nums text-slate-700 dark:text-slate-200">{p.quota}</td>
        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{p.campus || '-'}</td>
      </tr>
    );
  }

  function formatIndicatorRow(i: any) {
    return (
      <tr key={i.indicator_id} className="hover:bg-slate-50/50 dark:hover:bg-slate-900/40">
        <td className="px-4 py-3 text-slate-700 dark:text-slate-200">{i.school_name}</td>
        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{i.attr}</td>
        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{i.junior_school}</td>
        <td className="px-4 py-3 tabular-nums text-slate-700 dark:text-slate-200">{i.quota}</td>
        <td className="px-4 py-3 tabular-nums text-slate-700 dark:text-slate-200">{i.indicator_score ?? '-'}</td>
        <td className="px-4 py-3 tabular-nums text-slate-700 dark:text-slate-200">{i.a_score ?? '-'}</td>
      </tr>
    );
  }

  const matchResultContent = matchResult ? (
    <>
      {matchResult.rush.length > 0 && (
        <div className="mb-6">
          <h4 className="mb-3 flex items-center gap-2 text-sm font-semibold text-red-700 dark:text-red-300">
            <span className="w-2 h-2 rounded-full bg-red-500"></span> 冲 ({matchResult.rush.length}) · -10 &le; 分差 &le; 0
          </h4>
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700/60">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-500 dark:text-slate-400">
                <tr><th className="px-4 py-3 text-left">学校</th><th className="px-4 py-3">批次</th><th className="px-4 py-3">计划类型</th><th className="px-4 py-3">住宿</th><th className="px-4 py-3">收费</th><th className="px-4 py-3">最低分</th><th className="px-4 py-3">分差</th><th className="px-4 py-3">概率</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {matchResult.rush.slice(0, 10).map(r => (
                  <tr key={r.school_id} className="hover:bg-red-50/50">
                    <td className="px-4 py-3 text-slate-700 dark:text-slate-200">{r.school_name}</td>
                    <td className="px-4 py-3">{r.batch}</td>
                    <td className="px-4 py-3">{r.plan_type}</td>
                    <td className="px-4 py-3">{r.boarding_type}</td>
                    <td className="px-4 py-3">{r.fee_type}</td>
                    <td className="px-4 py-3 tabular-nums font-medium">{r.min_score}</td>
                    <td className="px-4 py-3 tabular-nums text-red-600 font-semibold">{r.diff >= 0 ? '+' : ''}{r.diff}</td>
                    <td className="px-4 py-3 tabular-nums text-red-600">{r.prob}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {matchResult.stable.length > 0 && (
        <div className="mb-6">
          <h4 className="mb-3 flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
            <span className="w-2 h-2 rounded-full bg-emerald-500"></span> 稳 ({matchResult.stable.length}) · 0 &lt; 分差 &le; 15
          </h4>
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700/60">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-500 dark:text-slate-400">
                <tr><th className="px-4 py-3 text-left">学校</th><th className="px-4 py-3">批次</th><th className="px-4 py-3">计划类型</th><th className="px-4 py-3">住宿</th><th className="px-4 py-3">收费</th><th className="px-4 py-3">最低分</th><th className="px-4 py-3">分差</th><th className="px-4 py-3">概率</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {matchResult.stable.slice(0, 10).map(r => (
                  <tr key={r.school_id} className="hover:bg-emerald-50/50">
                    <td className="px-4 py-3 text-slate-700 dark:text-slate-200">{r.school_name}</td>
                    <td className="px-4 py-3">{r.batch}</td>
                    <td className="px-4 py-3">{r.plan_type}</td>
                    <td className="px-4 py-3">{r.boarding_type}</td>
                    <td className="px-4 py-3">{r.fee_type}</td>
                    <td className="px-4 py-3 tabular-nums font-medium">{r.min_score}</td>
                    <td className="px-4 py-3 tabular-nums text-emerald-600 font-semibold">+{r.diff}</td>
                    <td className="px-4 py-3 tabular-nums text-emerald-600">{r.prob}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {matchResult.backup.length > 0 && (
        <div className="mb-6">
          <h4 className="mb-3 flex items-center gap-2 text-sm font-semibold text-sky-700 dark:text-sky-300">
            <span className="w-2 h-2 rounded-full bg-sky-500"></span> 保 ({matchResult.backup.length}) · 分差 &gt; 15
          </h4>
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700/60">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-500 dark:text-slate-400">
                <tr><th className="px-4 py-3 text-left">学校</th><th className="px-4 py-3">批次</th><th className="px-4 py-3">计划类型</th><th className="px-4 py-3">住宿</th><th className="px-4 py-3">收费</th><th className="px-4 py-3">最低分</th><th className="px-4 py-3">分差</th><th className="px-4 py-3">概率</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {matchResult.backup.slice(0, 10).map(r => (
                  <tr key={r.school_id} className="hover:bg-sky-50/50">
                    <td className="px-4 py-3 text-slate-700 dark:text-slate-200">{r.school_name}</td>
                    <td className="px-4 py-3">{r.batch}</td>
                    <td className="px-4 py-3">{r.plan_type}</td>
                    <td className="px-4 py-3">{r.boarding_type}</td>
                    <td className="px-4 py-3">{r.fee_type}</td>
                    <td className="px-4 py-3 tabular-nums font-medium">{r.min_score}</td>
                    <td className="px-4 py-3 tabular-nums text-sky-600 font-semibold">+{r.diff}</td>
                    <td className="px-4 py-3 tabular-nums text-sky-600">{r.prob}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {matchResult.grade_failed.length > 0 && (
        <div className="mb-6 p-4 rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50 dark:bg-amber-900/30">
          <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold text-amber-800 dark:text-amber-300">
            <AlertTriangle className="h-4 w-4" /> 等级不达标 ({matchResult.grade_failed.length})
          </h4>
          <div className="space-y-1 text-sm text-amber-700 dark:text-amber-300">
            {matchResult.grade_failed.map(f => (
              <div key={`${f.school_name}-${f.plan_type}`} className="flex gap-2">
                <span className="font-medium">{f.school_name}</span>
                <span className="text-amber-600">{f.plan_type}</span>
                <span className="text-amber-500">{f.grade_reason}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {matchResult.has_c_grade && (
        <div className="mb-6 p-4 rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-900/30">
          <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold text-red-800 dark:text-red-300">
            <AlertTriangle className="h-4 w-4" /> C 等级限制
          </h4>
          <p className="text-sm text-red-700 dark:text-red-300">{matchResult.c_grade_note}</p>
        </div>
      )}
    </>
  ) : null;

  return (
    <div className="mx-auto max-w-[1500px] space-y-6 p-4 sm:p-6">
      <header className="overflow-hidden rounded-3xl border border-brand-100 dark:border-brand-900 bg-gradient-to-br from-brand-50 dark:from-brand-950/40 via-white to-violet-50 dark:to-violet-950/30 p-6 shadow-soft sm:p-8">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-3xl">
            <div className="mb-3 inline-flex items-center gap-2 rounded-full bg-white/80 dark:bg-slate-900/80 px-3 py-1 text-xs font-semibold text-brand-700 dark:text-brand-300 ring-1 ring-brand-100 dark:ring-brand-800/50">
              <GraduationCap className="h-3.5 w-3.5" /> 中考志愿填报模拟
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-3xl">中考志愿填报模拟系统</h1>
            <p className="mt-3 text-sm leading-6 text-slate-600 dark:text-slate-300 sm:text-base">输入分数与等级，自动模拟「冲/稳/保」匹配，智能推荐中职院校，查询历年分数线与招生计划。</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {tabs.map(tab => (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={cn(
                  'rounded-xl px-4 py-2 text-sm font-medium transition-colors',
                  activeTab === tab.key
                    ? 'bg-brand-600 text-white shadow-soft'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 ring-1 ring-slate-200 dark:ring-slate-700 hover:bg-slate-50 dark:hover:bg-slate-900/50'
                )}
              >
                <tab.icon className="h-4 w-4 mr-1.5" />
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {activeTab === 'match' && (
        <div className="space-y-6">
          {/* 匹配表单 */}
          <Card>
            <CardHeader title="模拟匹配" description="输入中考总分与考查科目等级，自动按「冲/稳/保」三档匹配" icon={<GraduationCap className="h-5 w-5" />} />
            <CardBody className="space-y-4 p-4">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">年份</label>
                  <select
                    value={matchForm.year}
                    onChange={e => setMatchForm({...matchForm, year: e.target.value})}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-700 dark:text-slate-200 focus:border-brand-400 focus:outline-none"
                  >
                    <option value="2026">2026</option>
                    <option value="2025">2025</option>
                    <option value="2024">2024</option>
                    <option value="2023">2023</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">计划类型</label>
                  <select
                    value={matchForm.planType}
                    onChange={e => setMatchForm({...matchForm, planType: e.target.value})}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-700 dark:text-slate-200 focus:border-brand-400 focus:outline-none"
                  >
                    <option value="A">A 类计划</option>
                    <option value="B">B 类计划</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">中考总分（不含体育素质分）</label>
                  <input
                    type="number"
                    min="0"
                    max="700"
                    step="0.5"
                    value={matchForm.totalScore}
                    onChange={e => setMatchForm({...matchForm, totalScore: e.target.value})}
                    placeholder="如 585.5"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-700 dark:text-slate-200 focus:border-brand-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">考查科目等级</label>
                  <div className="flex gap-2">
                    {Object.entries(matchForm.grades).map(([key, value]) => (
                      <div key={key} className="flex flex-col items-center gap-1 w-1/4">
                        <label className="text-xs text-slate-500 dark:text-slate-400">{key.toUpperCase()}</label>
                        <select
                          value={value}
                          onChange={e => setMatchForm({...matchForm, grades: {...matchForm.grades, [key]: e.target.value}})}
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 px-2 py-1.5 text-sm text-slate-700 dark:text-slate-200 focus:border-brand-400 focus:outline-none"
                        >
                          <option value="A+">A+</option>
                          <option value="A">A</option>
                          <option value="B+">B+</option>
                          <option value="B">B</option>
                          <option value="C">C</option>
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              <Button
                onClick={doMatch}
                disabled={matching}
                icon={matching ? undefined : <Search className="h-4 w-4" />}
                className="w-full sm:w-auto"
              >
                {matching ? '匹配中...' : '开始匹配'}
              </Button>
            </CardBody>
          </Card>

          {matchResultContent}

          {/* C等级提示 */}
          {matchForm.grades && Object.values(matchForm.grades).includes('C') && !matchResult && (
            <div className="rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-900/30 p-4">
              <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold text-red-800 dark:text-red-300">
                <AlertTriangle className="h-4 w-4" /> 检测到 C 等级
              </h4>
              <p className="text-sm text-red-700 dark:text-red-300">根据规定：有 C 等级的考生，所有公办学校（含自主招生/指标生/A类/B类/外语班/港澳台班/中职等）均不可填报；民办参公收费的自主招生/指标生/A类/B类计划不可填报。仅限填报民办普通高中自费生计划。</p>
            </div>
          )}
        </div>
      )}

      {activeTab === 'recommend' && (
        <div className="space-y-6">
          <Card>
            <CardHeader title="中职/3+4 推荐" description="输入中考总分，推荐适合的中职学校、3+4中本贯通专业" icon={<TrendingUp className="h-5 w-5" />} />
            <CardBody className="space-y-4 p-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">年份</label>
                  <select
                    value={recommendForm.year}
                    onChange={e => setRecommendForm({...recommendForm, year: e.target.value})}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-700 dark:text-slate-200 focus:border-brand-400 focus:outline-none"
                  >
                    <option value="2026">2026</option>
                    <option value="2025">2025</option>
                    <option value="2024">2024</option>
                    <option value="2023">2023</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">中考总分</label>
                  <input
                    type="number"
                    min="0"
                    max="700"
                    step="0.5"
                    value={recommendForm.score}
                    onChange={e => setRecommendForm({...recommendForm, score: e.target.value})}
                    placeholder="如 450"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-700 dark:text-slate-200 focus:border-brand-400 focus:outline-none"
                  />
                </div>
              </div>
              <Button
                onClick={doRecommend}
                disabled={recommending}
                icon={recommending ? undefined : <Search className="h-4 w-4" />}
                className="w-full sm:w-auto"
              >
                {recommending ? '推荐中...' : '获取推荐'}
              </Button>
            </CardBody>
          </Card>

          {recommendResult && recommendResult.length > 0 && (
            <Card>
              <CardHeader title="推荐结果" description={`共 ${recommendResult.length} 条推荐，按「3+4优先 > |分差| 升序」排序`} icon={<TrendingUp className="h-5 w-5" />} />
              <CardBody className="p-4">
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700/60">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="px-4 py-3 text-left">学校</th>
                        <th className="px-4 py-3">计划类型</th>
                        <th className="px-4 py-3">批次</th>
                        <th className="px-4 py-3">专业</th>
                        <th className="px-4 py-3">最低分</th>
                        <th className="px-4 py-3">分差</th>
                        <th className="px-4 py-3">学校均分</th>
                        <th className="px-4 py-3">备注</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {recommendResult.map(r => (
                        <tr key={`${r.school_id}-${r.major_name}`} className="hover:bg-slate-50/50 dark:hover:bg-slate-900/40">
                          <td className="px-4 py-3 font-medium text-slate-700 dark:text-slate-200">{r.school_name}</td>
                          <td className="px-4 py-3">{r.plan_type}</td>
                          <td className="px-4 py-3">{r.batch}</td>
                          <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{r.major_name || '-'}</td>
                          <td className="px-4 py-3 tabular-nums font-medium text-slate-700 dark:text-slate-200">{r.min_score}</td>
                          <td className="px-4 py-3 tabular-nums font-semibold text-brand-600">{r.diff >= 0 ? '+' : ''}{r.diff}</td>
                          <td className="px-4 py-3 tabular-nums text-slate-600 dark:text-slate-300">{r.school_avg ?? '-'}</td>
                          <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                            {r.fallback_year ? `回退到 ${r.fallback_year} 年数据` : '当年数据'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardBody>
            </Card>
          )}
        </div>
      )}

      {activeTab === 'scores' && (
        <div className="space-y-6">
          <Card>
            <CardHeader
              title="历年分数线"
              description="查询各校各批次最低录取分数线、等级要求"
              icon={<BarChart3 className="h-5 w-5" />}
              action={
                <div className="flex items-center gap-2">
                  <select
                    value={scoreFilters.year}
                    onChange={e => { setScoreFilters({...scoreFilters, year: e.target.value}); loadScores(); }}
                    className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm"
                  >
                    <option value="2026">2026</option>
                    <option value="2025">2025</option>
                    <option value="2024">2024</option>
                    <option value="2023">2023</option>
                  </select>
                  <select
                    value={scoreFilters.type}
                    onChange={e => { setScoreFilters({...scoreFilters, type: e.target.value}); loadScores(); }}
                    className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm"
                  >
                    <option value="A">A 类计划</option>
                    <option value="B">B 类计划</option>
                    <option value="all">全部</option>
                  </select>
                  <Button variant="outline" icon={<Download className="h-3.5 w-3.5" />} onClick={downloadScores}>导出 CSV</Button>
                </div>
            }
            />
            <CardBody className="p-4">
              {loadingData === 'scores' ? (
                <div className="flex items-center justify-center py-8 text-slate-500 dark:text-slate-400">加载中...</div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700/60">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="px-4 py-3 text-left">学校</th>
                        <th className="px-4 py-3">属性</th>
                        <th className="px-4 py-3">批次</th>
                        <th className="px-4 py-3">计划类型</th>
                        <th className="px-4 py-3">校区</th>
                        <th className="px-4 py-3">最低分</th>
                        <th className="px-4 py-3">单科等级要求</th>
                        <th className="px-4 py-3">总等级要求</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {scores.map(formatScoreRow)}
                    </tbody>
                  </table>
                </div>
              )}
            </CardBody>
          </Card>
        </div>
      )}

      {activeTab === 'plans' && (
        <div className="space-y-6">
          <Card>
            <CardHeader
              title="招生计划"
              description="查询各校各批次招生计划、名额、收费类型"
              icon={<GraduationCap className="h-5 w-5" />}
              action={
                <div className="flex items-center gap-2">
                  <select
                    value={planFilters.year}
                    onChange={e => { setPlanFilters({...planFilters, year: e.target.value}); loadPlans(); }}
                    className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm"
                  >
                    <option value="2026">2026</option>
                    <option value="2025">2025</option>
                    <option value="2024">2024</option>
                    <option value="2023">2023</option>
                  </select>
                </div>
              }
            />
            <CardBody className="p-4">
              {loadingData === 'plans' ? (
                <div className="flex items-center justify-center py-8 text-slate-500 dark:text-slate-400">加载中...</div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700/60">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="px-4 py-3 text-left">学校</th>
                        <th className="px-4 py-3">属性</th>
                        <th className="px-4 py-3">批次</th>
                        <th className="px-4 py-3">计划类型</th>
                        <th className="px-4 py-3">名额</th>
                        <th className="px-4 py-3">校区</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {plans.map(formatPlanRow)}
                    </tbody>
                  </table>
                </div>
              )}
            </CardBody>
          </Card>
        </div>
      )}

      {activeTab === 'indicators' && (
        <div className="space-y-6">
          <Card>
            <CardHeader
              title="指标分配"
              description="查询各初中学校的指标分配名额、指标生分数线、A类最低分、分差"
              icon={<AlertTriangle className="h-5 w-5" />}
              action={
                <div className="flex items-center gap-2">
                  <select
                    value={indicatorFilters.year}
                    onChange={e => { setIndicatorFilters({...indicatorFilters, year: e.target.value}); loadIndicators(); }}
                    className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm"
                  >
                    <option value="2026">2026</option>
                    <option value="2025">2025</option>
                    <option value="2024">2024</option>
                    <option value="2023">2023</option>
                  </select>
                  <input
                    type="text"
                    placeholder="初中学校名称"
                    value={indicatorFilters.juniorSchool}
                    onChange={e => setIndicatorFilters({...indicatorFilters, juniorSchool: e.target.value})}
                    className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm w-48"
                  />
                  <Button onClick={loadIndicators} icon={<Search className="h-3.5 w-3.5" />}>查询</Button>
                </div>
              }
            />
            <CardBody className="p-4">
              {loadingData === 'indicators' ? (
                <div className="flex items-center justify-center py-8 text-slate-500 dark:text-slate-400">加载中...</div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700/60">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="px-4 py-3 text-left">学校</th>
                        <th className="px-4 py-3">属性</th>
                        <th className="px-4 py-3">初中学校</th>
                        <th className="px-4 py-3">名额</th>
                        <th className="px-4 py-3">指标生分</th>
                        <th className="px-4 py-3">A类最低分</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {indicators.map(formatIndicatorRow)}
                    </tbody>
                  </table>
                </div>
              )}
            </CardBody>
          </Card>
        </div>
      )}

      {/* 数据说明 */}
      <Card className="border-slate-200 dark:border-slate-700/60 bg-slate-50/50 dark:bg-slate-900/40">
        <CardBody className="p-4 text-sm text-slate-600 dark:text-slate-300 space-y-2">
          <p className="font-medium text-slate-700 dark:text-slate-200">数据说明</p>
          <ul className="list-disc list-inside space-y-1">
            <li>数据来源：中山市招生考试办官方发布的历年中考分数线、招生计划、指标分配数据</li>
            <li>「冲/稳/保」划分：冲（-10 &le; 分差 &le; 0）、稳（0 &lt; 分差 &le; 15）、保（分差 &gt; 15）</li>
            <li>录取概率基于 Logistic 模型估算（diff=+5 时约 50%，diff=+20 时约 95%）</li>
            <li>C 等级限制：所有公办+民办参公的自主/指标/A/B 类不可填报</li>
            <li>3+4中本贯通按高分数线筛选，中职学校按低分数线筛选</li>
            <li>数据每年更新一次，建议以当年官方公布为准</li>
          </ul>
        </CardBody>
      </Card>
    </div>
  );
}