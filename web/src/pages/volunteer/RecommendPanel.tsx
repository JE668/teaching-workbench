import { useState } from 'react';
import { Search, TrendingUp } from 'lucide-react';
import { api } from '../../api/client';
import { Button } from '../../components/ui/Button';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { useToast } from '../../components/ui/Toast';
import { DataTable, type Column } from './DataTable';
import { YEARS, dash, selectCls, signed } from './constants';

export interface RecommendRow {
  school_id?: number | string;
  school_name: string;
  plan_type?: string | null;
  batch?: string | null;
  major_name?: string | null;
  major?: string | null;
  min_score?: number | null;
  diff?: number | null;
  school_avg?: number | null;
  fallback_year?: number | null;
  campus?: string | null;
}

function columns(): Column<RecommendRow>[] {
  return [
    {
      key: 'school',
      label: '学校',
      sortValue: (r) => r.school_name,
      render: (r) => <span className="font-medium text-slate-700 dark:text-slate-200">{r.school_name}</span>,
    },
    {
      key: 'plan',
      label: '计划类型',
      sortValue: (r) => r.plan_type ?? '',
      render: (r) => {
        const is34 = (r.plan_type || '').indexOf('3+4') >= 0;
        return (
          <span
            className={
              'inline-flex rounded-full px-2 py-0.5 text-xs font-medium ' +
              (is34
                ? 'bg-violet-50 text-violet-700 dark:bg-violet-950/40 dark:text-violet-300'
                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')
            }
          >
            {dash(r.plan_type)}
          </span>
        );
      },
    },
    { key: 'batch', label: '批次', sortValue: (r) => r.batch ?? '', render: (r) => dash(r.batch) },
    { key: 'major', label: '专业', render: (r) => dash(r.major_name || r.major) },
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
      sortValue: (r) => (typeof r.diff === 'number' ? r.diff : -999),
      render: (r) => (
        <span className="font-semibold tabular-nums text-brand-600 dark:text-brand-300">{signed(r.diff)}</span>
      ),
    },
    {
      key: 'avg',
      label: '学校均分',
      align: 'right',
      sortValue: (r) => (typeof r.school_avg === 'number' ? r.school_avg : -1),
      render: (r) => dash(r.school_avg),
    },
    {
      key: 'year',
      label: '数据年份',
      render: (r) => (
        <span className="text-xs text-slate-500 dark:text-slate-400">
          {r.fallback_year ? '回退到 ' + r.fallback_year + ' 年数据' : '当年数据'}
        </span>
      ),
    },
  ];
}

/**
 * 中职推荐：原来是一张平表，3+4 中本贯通和中职混在一起看。
 * 现在按「3+4 / 中职」分段，每段一个可搜索可排序表，分差用正负号标色。
 */
export function RecommendPanel() {
  const { success, error } = useToast();
  const [year, setYear] = useState('2026');
  const [score, setScore] = useState('');
  const [rows, setRows] = useState<RecommendRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);

  async function run() {
    if (!score) {
      error('请输入中考总分');
      return;
    }
    setLoading(true);
    try {
      const res = await api.post('/volunteer/recommend', { year, score: Number(score) });
      setRows(Array.isArray(res) ? res : res?.recommendations || []);
      setLoaded(true);
      success('中职推荐完成');
    } catch (e) {
      error(e instanceof Error ? e.message : '推荐失败');
    } finally {
      setLoading(false);
    }
  }

  const is34 = (r: RecommendRow) => (r.plan_type || '').indexOf('3+4') >= 0;
  const group34 = rows.filter(is34);
  const groupVoc = rows.filter((r) => !is34(r));
  const fallbackCount = rows.filter((r) => Boolean(r.fallback_year)).length;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="按分数找中职 / 3+4"
          description="规则：3+4 中本贯通优先，其次按学校最低分与你的分差绝对值升序；同一所学校最多给两条（3+4 与中职各一条）"
          icon={<TrendingUp className="h-5 w-5" />}
        />
        <CardBody className="space-y-4 p-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-xs text-slate-500 dark:text-slate-400">
              年份
              <select
                value={year}
                onChange={(e) => setYear(e.target.value)}
                className={selectCls + ' w-full'}
                aria-label="推荐年份"
              >
                {YEARS.map((y) => (
                  <option key={y} value={y}>
                    {y} 年
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs text-slate-500 dark:text-slate-400">
              中考总分
              <input
                type="number"
                value={score}
                onChange={(e) => setScore(e.target.value)}
                placeholder="如 450"
                className={selectCls + ' w-full'}
              />
            </label>
            <div className="flex items-end">
              <Button onClick={run} disabled={loading} icon={loading ? undefined : <Search className="h-4 w-4" />}>
                {loading ? '推荐中...' : '获取推荐'}
              </Button>
            </div>
          </div>
        </CardBody>
      </Card>

      {loaded ? (
        rows.length === 0 ? (
          <Card>
            <CardBody className="p-6 text-sm text-slate-500 dark:text-slate-400">
              这个分数下没有符合条件的中职 / 3+4 学校：分数太低时会过滤掉分差过大的学校，可以换个年份再试。
            </CardBody>
          </Card>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="font-semibold text-slate-700 dark:text-slate-200">共 {rows.length} 条推荐</span>
              <span className="text-xs text-slate-500 dark:text-slate-400">按「3+4 优先 &gt; |分差| 升序」排序</span>
              {fallbackCount > 0 ? (
                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
                  {fallbackCount} 条用了往年数据兜底
                </span>
              ) : null}
            </div>

            {group34.length > 0 ? (
              <Card>
                <CardHeader
                  title={'3+4 中本贯通（' + group34.length + ' 条）'}
                  description="读完中职直通本科，分数线通常高于普通中职"
                  icon={<TrendingUp className="h-5 w-5" />}
                />
                <CardBody className="p-4">
                  <DataTable
                    rows={group34}
                    columns={columns()}
                    rowKey={(r, i) => [r.school_id, '3+4', r.major_name || r.major || '', i].join('-')}
                    searchText={(r) => [r.school_name, r.major_name, r.major].filter(Boolean).join(' ')}
                    searchPlaceholder="搜学校 / 专业"
                    pageSize={20}
                    emptyText="这个分数没有匹配到 3+4 学校"
                  />
                </CardBody>
              </Card>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                这个分数段没有 3+4 中本贯通学校（3+4 分数线通常高于普通中职）。
              </p>
            )}

            {groupVoc.length > 0 ? (
              <Card>
                <CardHeader
                  title={'中职（' + groupVoc.length + ' 条）'}
                  description="按学校最低分与你的分差排序，分差越大越稳"
                  icon={<TrendingUp className="h-5 w-5" />}
                />
                <CardBody className="p-4">
                  <DataTable
                    rows={groupVoc}
                    columns={columns()}
                    rowKey={(r, i) => [r.school_id, 'voc', r.major_name || r.major || '', i].join('-')}
                    searchText={(r) => [r.school_name, r.major_name, r.major].filter(Boolean).join(' ')}
                    searchPlaceholder="搜学校 / 专业"
                    pageSize={20}
                    emptyText="这个分数没有匹配到中职学校"
                  />
                </CardBody>
              </Card>
            ) : null}
          </>
        )
      ) : null}
    </div>
  );
}
