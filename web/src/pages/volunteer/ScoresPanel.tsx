import { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, Download } from 'lucide-react';
import { api } from '../../api/client';
import { Button } from '../../components/ui/Button';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { useToast } from '../../components/ui/Toast';
import { DataTable, type Column } from './DataTable';
import { YEARS, dash, downloadCsv, selectCls } from './constants';

export interface ScoreRow {
  score_id: number;
  school_name: string;
  attr?: string | null;
  batch?: string | null;
  plan_type?: string | null;
  campus?: string | null;
  min_score: number | null;
  subject_grade_req?: string | null;
  total_grade_req?: string | null;
  fee_type?: string | null;
  score_fee_type?: string | null;
}

const TYPES = [
  { value: 'A', label: 'A 类计划' },
  { value: 'B', label: 'B 类计划' },
  { value: 'all', label: '全部类型' },
];

function rowsOf<T>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[];
  const rows = (res as { rows?: T[] } | null)?.rows;
  return Array.isArray(rows) ? rows : [];
}

/**
 * 2026 年 A 类只有 47 行，但「全部」有 1723 行，之前是一次性铺满整页。
 * 现在统一走 DataTable（搜索 / 排序 / 翻页），再加一条「最低分阶梯」把分数高低排成可视条形。
 */
export function ScoresPanel() {
  const { error } = useToast();
  const [year, setYear] = useState('2026');
  const [type, setType] = useState('A');
  const [rows, setRows] = useState<ScoreRow[]>([]);
  const [loading, setLoading] = useState(false);

  // toast 在测试里是每次渲染新建的函数，直接进依赖会让 effect 反复触发，所以用 ref 兜一层
  const errorRef = useRef(error);
  useEffect(() => {
    errorRef.current = error;
  }, [error]);

  // 筛选值走 effect：改年份/类型直接按新值发请求，不再读闭包里的旧 state
  useEffect(() => {
    let alive = true;
    setLoading(true);
    api
      .get('/volunteer/scores?year=' + year + '&type=' + type)
      .then((res) => {
        if (alive) setRows(rowsOf<ScoreRow>(res));
      })
      .catch(() => {
        if (alive) {
          setRows([]);
          errorRef.current('加载分数线失败');
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [year, type]);

  const schools = useMemo(() => new Set(rows.map((r) => r.school_name)).size, [rows]);
  const maxScore = useMemo(
    () => rows.reduce((m, r) => (typeof r.min_score === 'number' && r.min_score > m ? r.min_score : m), 0),
    [rows],
  );

  const columns: Column<ScoreRow>[] = [
    {
      key: 'school',
      label: '学校',
      sortValue: (r) => r.school_name,
      render: (r) => <span className="font-medium text-slate-700 dark:text-slate-200">{r.school_name}</span>,
    },
    { key: 'attr', label: '属性', sortValue: (r) => r.attr ?? '', render: (r) => dash(r.attr) },
    { key: 'batch', label: '批次', sortValue: (r) => r.batch ?? '', render: (r) => dash(r.batch) },
    { key: 'plan', label: '计划类型', sortValue: (r) => r.plan_type ?? '', render: (r) => dash(r.plan_type) },
    { key: 'campus', label: '校区', render: (r) => dash(r.campus) },
    {
      key: 'min',
      label: '最低分',
      align: 'right',
      sortValue: (r) => (typeof r.min_score === 'number' ? r.min_score : -1),
      render: (r) => {
        const v = typeof r.min_score === 'number' ? r.min_score : null;
        if (v === null) return <span className="text-slate-500">-</span>;
        return (
          <div className="flex items-center justify-end gap-2">
            <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-brand-500"
                style={{ width: Math.max(4, Math.round((v / (maxScore || 1)) * 100)) + '%' }}
              />
            </div>
            <span className="w-10 font-semibold tabular-nums text-slate-800 dark:text-slate-100">{v}</span>
          </div>
        );
      },
    },
    {
      key: 'subject',
      label: '单科等级要求',
      render: (r) => <span className="text-xs text-slate-500 dark:text-slate-400">{r.subject_grade_req || '/'}</span>,
    },
    {
      key: 'total',
      label: '总等级要求',
      render: (r) => <span className="text-xs text-slate-500 dark:text-slate-400">{r.total_grade_req || '/'}</span>,
    },
  ];

  const csv = () => {
    downloadCsv(
      '分数线_' + year + '_' + type + '.csv',
      ['学校', '属性', '批次', '计划类型', '校区', '最低分', '单科等级要求', '总等级要求'],
      rows.map((r) => [
        r.school_name,
        r.attr || '',
        r.batch || '',
        r.plan_type || '',
        r.campus || '',
        r.min_score ?? '',
        r.subject_grade_req || '/',
        r.total_grade_req || '/',
      ]),
    );
  };

  const toolbar = (
    <>
      <select value={year} onChange={(e) => setYear(e.target.value)} className={selectCls} aria-label="分数线年份">
        {YEARS.map((y) => (
          <option key={y} value={y}>
            {y} 年
          </option>
        ))}
      </select>
      <select value={type} onChange={(e) => setType(e.target.value)} className={selectCls} aria-label="分数线计划类型">
        {TYPES.map((t) => (
          <option key={t.value} value={t.value}>
            {t.label}
          </option>
        ))}
      </select>
      <Button variant="outline" icon={<Download className="h-3.5 w-3.5" />} onClick={csv} disabled={rows.length === 0}>
        导出 CSV
      </Button>
    </>
  );

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="历年分数线"
          description="按年份与计划类型查询，支持搜索学校 / 校区、点表头排序"
          icon={<BarChart3 className="h-5 w-5" />}
        />
        <CardBody className="p-4">
          {loading && rows.length === 0 ? (
            <div className="flex items-center justify-center py-10 text-sm text-slate-500 dark:text-slate-400">
              加载中...
            </div>
          ) : (
            <DataTable
              rows={rows}
              columns={columns}
              rowKey={(r, i) => (r.score_id == null ? 'row-' + i : 'score-' + r.score_id)}
              searchText={(r) => [r.school_name, r.campus, r.batch, r.plan_type].filter(Boolean).join(' ')}
              searchPlaceholder="搜索学校 / 校区"
              toolbar={toolbar}
              summary={
                <span className="tabular-nums">
                  共 <span className="font-semibold">{rows.length}</span> 条 ·{' '}
                  <span className="font-semibold">{schools}</span> 所学校
                </span>
              }
              initialSort={{ key: 'min', dir: 'desc' }}
              emptyText="这一年这一类型还没有分数线数据"
            />
          )}
        </CardBody>
      </Card>
    </div>
  );
}
