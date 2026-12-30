import { useState } from 'react';
import { AlertTriangle, Search } from 'lucide-react';
import { api } from '../../api/client';
import { Button } from '../../components/ui/Button';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { useToast } from '../../components/ui/Toast';
import { DataTable, type Column } from './DataTable';
import { GRADE_OPTIONS, SUBJECTS_BY_PLAN, YEARS, dash, defaultGrades, selectCls, signed } from './constants';

export interface MatchRow {
  school_id: number | string;
  school_name: string;
  batch?: string | null;
  plan_type?: string | null;
  boarding_type?: string | null;
  fee_type?: string | null;
  campus?: string | null;
  min_score?: number | null;
  diff: number;
  prob: number;
}

interface GradeFail {
  school_name: string;
  plan_type: string;
  grade_reason: string;
}

export interface MatchResult {
  rush: MatchRow[];
  stable: MatchRow[];
  backup: MatchRow[];
  grade_failed: GradeFail[];
  has_c_grade?: boolean;
  c_grade_note?: string;
}

const BANDS = [
  {
    key: 'rush',
    label: '冲',
    range: '-10 ≤ 分差 ≤ 0',
    bar: 'bg-rose-500',
    text: 'text-rose-600 dark:text-rose-400',
    ring: 'ring-rose-100 dark:ring-rose-900/40',
    bg: 'bg-rose-50/60 dark:bg-rose-950/20',
  },
  {
    key: 'stable',
    label: '稳',
    range: '0 < 分差 ≤ 15',
    bar: 'bg-emerald-500',
    text: 'text-emerald-600 dark:text-emerald-400',
    ring: 'ring-emerald-100 dark:ring-emerald-900/40',
    bg: 'bg-emerald-50/60 dark:bg-emerald-950/20',
  },
  {
    key: 'backup',
    label: '保',
    range: '分差 > 15',
    bar: 'bg-sky-500',
    text: 'text-sky-600 dark:text-sky-400',
    ring: 'ring-sky-100 dark:ring-sky-900/40',
    bg: 'bg-sky-50/60 dark:bg-sky-950/20',
  },
] as const;

function matchColumns(): Column<MatchRow>[] {
  return [
    {
      key: 'school',
      label: '学校',
      sortValue: (r) => r.school_name,
      render: (r) => <span className="font-medium text-slate-700 dark:text-slate-200">{r.school_name}</span>,
    },
    { key: 'batch', label: '批次', sortValue: (r) => r.batch ?? '', render: (r) => dash(r.batch) },
    { key: 'plan', label: '计划类型', sortValue: (r) => r.plan_type ?? '', render: (r) => dash(r.plan_type) },
    { key: 'boarding', label: '住宿', render: (r) => dash(r.boarding_type) },
    { key: 'fee', label: '收费', render: (r) => dash(r.fee_type) },
    {
      key: 'min',
      label: '最低分',
      align: 'right',
      sortValue: (r) => (typeof r.min_score === 'number' ? r.min_score : -1),
      render: (r) => (
        <span className="font-semibold tabular-nums text-slate-800 dark:text-slate-100">{dash(r.min_score)}</span>
      ),
    },
    {
      key: 'diff',
      label: '分差',
      align: 'right',
      sortValue: (r) => r.diff,
      render: (r) => <span className="font-semibold tabular-nums">{signed(r.diff)}</span>,
    },
    {
      key: 'prob',
      label: '录取概率',
      align: 'right',
      sortValue: (r) => r.prob,
      render: (r) => (
        <div className="flex items-center justify-end gap-2">
          <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              className="h-full rounded-full bg-brand-500"
              style={{ width: Math.max(2, Math.min(100, Math.round(r.prob))) + '%' }}
            />
          </div>
          <span className="w-10 tabular-nums text-slate-600 dark:text-slate-300">{Math.round(r.prob)}%</span>
        </div>
      ),
    },
  ];
}

/** 模拟匹配：原来最多只显示 10 行、B 类计划还会错判等级，这里一并修掉。 */
export function MatchPanel() {
  const { success, error } = useToast();
  const [year, setYear] = useState('2026');
  const [planType, setPlanType] = useState<'A' | 'B'>('A');
  const [score, setScore] = useState('');
  const [grades, setGrades] = useState<Record<string, string>>(() => defaultGrades('A'));
  const [result, setResult] = useState<MatchResult | null>(null);
  const [matching, setMatching] = useState(false);

  // 切换 A/B 类时必须重置等级科目：B 类是「物理/化学」，沿用 A 类的生物/地理/历史/道法会被引擎当成缺考
  const changePlan = (next: 'A' | 'B') => {
    setPlanType(next);
    setGrades(defaultGrades(next));
    setResult(null);
  };

  const subjects = SUBJECTS_BY_PLAN[planType];

  async function run() {
    if (!score) {
      error('请输入中考总分');
      return;
    }
    setMatching(true);
    try {
      const res = await api.post('/volunteer/match', {
        year,
        planType,
        totalScore: Number(score),
        grades,
      });
      setResult({
        rush: Array.isArray(res?.rush) ? res.rush : [],
        stable: Array.isArray(res?.stable) ? res.stable : [],
        backup: Array.isArray(res?.backup) ? res.backup : [],
        grade_failed: Array.isArray(res?.grade_failed) ? res.grade_failed : [],
        has_c_grade: Boolean(res?.has_c_grade),
        c_grade_note: res?.c_grade_note || '',
      });
      success('模拟匹配完成');
    } catch (e) {
      error(e instanceof Error ? e.message : '匹配失败');
    } finally {
      setMatching(false);
    }
  }

  const totalHits = result ? result.rush.length + result.stable.length + result.backup.length : 0;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="输入成绩与等级"
          description="A 类计划看生物 / 地理 / 历史 / 道法，B 类计划看生物 / 地理 / 物理 / 化学，切换计划类型会自动换科目"
          icon={<Search className="h-5 w-5" />}
        />
        <CardBody className="space-y-4 p-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-xs text-slate-500 dark:text-slate-400">
              年份
              <select
                value={year}
                onChange={(e) => setYear(e.target.value)}
                className={selectCls + ' w-full'}
                aria-label="匹配年份"
              >
                {YEARS.map((y) => (
                  <option key={y} value={y}>
                    {y} 年
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs text-slate-500 dark:text-slate-400">
              计划类型
              <select
                value={planType}
                onChange={(e) => changePlan(e.target.value as 'A' | 'B')}
                className={selectCls + ' w-full'}
                aria-label="计划类型"
              >
                <option value="A">A 类计划（普高）</option>
                <option value="B">B 类计划（含物理 / 化学）</option>
              </select>
            </label>
            <label className="space-y-1 text-xs text-slate-500 dark:text-slate-400">
              中考总分
              <input
                type="number"
                value={score}
                onChange={(e) => setScore(e.target.value)}
                placeholder="如 585.5"
                className={selectCls + ' w-full'}
              />
            </label>
          </div>

          <div>
            <p className="mb-2 text-xs text-slate-500 dark:text-slate-400">
              各科等级（{planType} 类共 {subjects.length} 科，按实际成绩选择）
            </p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {subjects.map((s) => (
                <label key={s.key} className="space-y-1 text-xs text-slate-500 dark:text-slate-400">
                  {s.label}
                  <select
                    value={grades[s.key] ?? 'A'}
                    onChange={(e) => setGrades({ ...grades, [s.key]: e.target.value })}
                    className={selectCls + ' w-full'}
                    aria-label={s.label + '等级'}
                  >
                    {GRADE_OPTIONS.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Button onClick={run} disabled={matching} icon={matching ? undefined : <Search className="h-4 w-4" />}>
              {matching ? '匹配中...' : '开始匹配'}
            </Button>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              冲 / 稳 / 保按分差自动分档，结果全量列出，不再截断前 10 行
            </span>
          </div>
        </CardBody>
      </Card>

      {result ? (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            {BANDS.map((band) => {
              const n = result[band.key].length;
              return (
                <div key={band.key} className={'rounded-2xl p-4 ring-1 ' + band.ring + ' ' + band.bg}>
                  <div className="flex items-baseline justify-between">
                    <span className={'text-sm font-semibold ' + band.text}>{band.label}</span>
                    <span className="text-xs text-slate-500 dark:text-slate-400">{band.range}</span>
                  </div>
                  <p className="mt-1 text-2xl font-bold tabular-nums text-slate-800 dark:text-slate-100">
                    {n}
                    <span className="ml-1 text-xs font-normal text-slate-500 dark:text-slate-400">所</span>
                  </p>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/70 dark:bg-slate-900/60">
                    <div
                      className={'h-full rounded-full ' + band.bar}
                      style={{ width: totalHits === 0 ? '0%' : Math.round((n / totalHits) * 100) + '%' }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400">
            共匹配到 <span className="font-semibold text-slate-700 dark:text-slate-200">{totalHits}</span>{' '}
            所可填报学校（总分 {score}）， 另有{' '}
            <span className="font-semibold text-slate-700 dark:text-slate-200">{result.grade_failed.length}</span>{' '}
            所因等级不达标被排除。
          </p>

          {result.grade_failed.length > 0 ? (
            <Card className="border-amber-200 bg-amber-50/60 dark:border-amber-900/50 dark:bg-amber-950/20">
              <CardBody className="space-y-1 p-4 text-sm text-amber-800 dark:text-amber-300">
                <h4 className="mb-1 flex items-center gap-2 text-sm font-semibold">
                  <AlertTriangle className="h-4 w-4" /> 等级不达标 ({result.grade_failed.length})
                </h4>
                {result.grade_failed.map((f, i) => (
                  <div key={[f.school_name, f.plan_type, i].join('-')} className="flex flex-wrap gap-2">
                    <span className="font-medium">{f.school_name}</span>
                    <span className="text-amber-600 dark:text-amber-400">{f.plan_type}</span>
                    <span>{f.grade_reason}</span>
                  </div>
                ))}
              </CardBody>
            </Card>
          ) : null}

          {result.has_c_grade ? (
            <Card className="border-rose-200 bg-rose-50/60 dark:border-rose-900/50 dark:bg-rose-950/20">
              <CardBody className="p-4 text-sm text-rose-700 dark:text-rose-300">
                <h4 className="mb-1 flex items-center gap-2 text-sm font-semibold">
                  <AlertTriangle className="h-4 w-4" /> C 等级限制
                </h4>
                <p>{result.c_grade_note}</p>
              </CardBody>
            </Card>
          ) : null}

          {BANDS.map((band) => {
            const rows = result[band.key];
            return (
              <Card key={band.key}>
                <CardHeader
                  title={band.label + '（' + rows.length + ' 所）'}
                  description={band.range + '，按录取概率从高到低排'}
                  action={
                    <span className={'inline-flex items-center gap-1.5 text-xs font-medium ' + band.text}>
                      <span className={'h-2 w-2 rounded-full ' + band.bar} />
                      {band.label}档
                    </span>
                  }
                />
                <CardBody className="p-4">
                  {rows.length === 0 ? (
                    <p className="px-1 py-2 text-xs text-slate-500 dark:text-slate-400">
                      这一档没有学校：分数落在该区间之外时属于正常现象。
                    </p>
                  ) : (
                    <DataTable
                      rows={rows}
                      columns={matchColumns()}
                      rowKey={(r, i) => [r.school_id, r.plan_type, i].join('-')}
                      searchText={(r) => [r.school_name, r.batch, r.plan_type].filter(Boolean).join(' ')}
                      searchPlaceholder="在这一档里搜学校"
                      pageSize={20}
                      initialSort={{ key: 'prob', dir: 'desc' }}
                      emptyText="这一档没有学校：分数落在该区间之外时属于正常现象"
                    />
                  )}
                </CardBody>
              </Card>
            );
          })}
        </>
      ) : (
        <Card>
          <CardBody className="p-6 text-sm text-slate-500 dark:text-slate-400">
            还没有匹配结果。填好总分与各科等级后点「开始匹配」，会按冲（-10 ≤ 分差 ≤ 0）、稳（0 &lt; 分差 ≤
            15）、保（分差 &gt; 15）三档给出全部可填报学校。
          </CardBody>
        </Card>
      )}
    </div>
  );
}
