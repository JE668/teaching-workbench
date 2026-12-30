import { useEffect, useMemo, useRef, useState } from 'react';
import { GraduationCap, Download } from 'lucide-react';
import { api } from '../../api/client';
import { Button } from '../../components/ui/Button';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { useToast } from '../../components/ui/Toast';
import { DataTable, type Column } from './DataTable';
import { YEARS, dash, downloadCsv, selectCls } from './constants';

export interface PlanRow {
  plan_id: number;
  school_name: string;
  attr?: string | null;
  batch?: string | null;
  plan_type?: string | null;
  quota?: number | null;
  campus?: string | null;
  fee_type?: string | null;
}

function rowsOf<T>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[];
  const rows = (res as { rows?: T[] } | null)?.rows;
  return Array.isArray(rows) ? rows : [];
}

/** 招生计划：199 行，重点是「每个学校 / 批次给多少名额」，所以默认按名额从大到小排。 */
export function PlansPanel() {
  const { error } = useToast();
  const [year, setYear] = useState('2026');
  const [rows, setRows] = useState<PlanRow[]>([]);
  const [loading, setLoading] = useState(false);

  const errorRef = useRef(error);
  useEffect(() => {
    errorRef.current = error;
  }, [error]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api
      .get('/volunteer/plans?year=' + year)
      .then((res) => {
        if (alive) setRows(rowsOf<PlanRow>(res));
      })
      .catch(() => {
        if (alive) {
          setRows([]);
          errorRef.current('加载招生计划失败');
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [year]);

  const schools = useMemo(() => new Set(rows.map((r) => r.school_name)).size, [rows]);
  const quotaTotal = useMemo(() => rows.reduce((sum, r) => sum + (Number(r.quota) || 0), 0), [rows]);

  const columns: Column<PlanRow>[] = [
    {
      key: 'school',
      label: '学校',
      sortValue: (r) => r.school_name,
      render: (r) => <span className="font-medium text-slate-700 dark:text-slate-200">{r.school_name}</span>,
    },
    { key: 'attr', label: '属性', sortValue: (r) => r.attr ?? '', render: (r) => dash(r.attr) },
    { key: 'batch', label: '批次', sortValue: (r) => r.batch ?? '', render: (r) => dash(r.batch) },
    { key: 'plan', label: '计划类型', sortValue: (r) => r.plan_type ?? '', render: (r) => dash(r.plan_type) },
    {
      key: 'quota',
      label: '名额',
      align: 'right',
      sortValue: (r) => Number(r.quota) || 0,
      render: (r) => <span className="font-semibold text-slate-800 dark:text-slate-100">{dash(r.quota)}</span>,
    },
    { key: 'fee', label: '收费类型', render: (r) => dash(r.fee_type) },
    { key: 'campus', label: '校区', render: (r) => dash(r.campus) },
  ];

  const csv = () => {
    downloadCsv(
      '招生计划_' + year + '.csv',
      ['学校', '属性', '批次', '计划类型', '名额', '收费类型', '校区'],
      rows.map((r) => [
        r.school_name,
        r.attr || '',
        r.batch || '',
        r.plan_type || '',
        r.quota ?? '',
        r.fee_type || '',
        r.campus || '',
      ]),
    );
  };

  const toolbar = (
    <>
      <select value={year} onChange={(e) => setYear(e.target.value)} className={selectCls} aria-label="招生计划年份">
        {YEARS.map((y) => (
          <option key={y} value={y}>
            {y} 年
          </option>
        ))}
      </select>
      <Button variant="outline" icon={<Download className="h-3.5 w-3.5" />} onClick={csv} disabled={rows.length === 0}>
        导出 CSV
      </Button>
    </>
  );

  return (
    <Card>
      <CardHeader
        title="招生计划"
        description="按学校 / 批次看名额分布；搜索框支持学校、批次、计划类型、校区"
        icon={<GraduationCap className="h-5 w-5" />}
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
            rowKey={(r, i) => (r.plan_id == null ? 'row-' + i : 'plan-' + r.plan_id)}
            searchText={(r) => [r.school_name, r.batch, r.plan_type, r.campus, r.attr].filter(Boolean).join(' ')}
            searchPlaceholder="搜索学校 / 批次 / 校区"
            toolbar={toolbar}
            summary={
              <span className="tabular-nums">
                共 <span className="font-semibold">{rows.length}</span> 条 ·{' '}
                <span className="font-semibold">{schools}</span> 所学校 · 名额合计{' '}
                <span className="font-semibold">{quotaTotal}</span>
              </span>
            }
            initialSort={{ key: 'quota', dir: 'desc' }}
            emptyText="这一年还没有招生计划数据"
          />
        )}
      </CardBody>
    </Card>
  );
}
