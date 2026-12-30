import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Download } from 'lucide-react';
import { api } from '../../api/client';
import { Button } from '../../components/ui/Button';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { useToast } from '../../components/ui/Toast';
import { DataTable, type Column } from './DataTable';
import { YEARS, dash, downloadCsv, selectCls, signed } from './constants';

export interface IndicatorRow {
  /** 接口这版没有下发主键，同校多行时只能用下标兜底做 key。 */
  indicator_id?: number | null;
  school_id?: string | null;
  school_name: string;
  attr?: string | null;
  junior_school?: string | null;
  quota?: number | null;
  indicator_score?: number | null;
  a_score?: number | null;
}

function rowsOf<T>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[];
  const rows = (res as { rows?: T[] } | null)?.rows;
  return Array.isArray(rows) ? rows : [];
}

function diffOf(r: IndicatorRow): number | null {
  if (typeof r.indicator_score !== 'number' || typeof r.a_score !== 'number') return null;
  return Math.round((r.indicator_score - r.a_score) * 10) / 10;
}

/**
 * 指标分配：1133 行，原先只有一个「初中学校名称」输入框 + 查询按钮，找一所初中要精确打字。
 * 现在改成整表搜索（学校、初中、属性都能搜）+ 排序 + 分页，另给「名额最多的初中」条形图。
 */
export function IndicatorsPanel() {
  const { error } = useToast();
  const [year, setYear] = useState('2026');
  const [rows, setRows] = useState<IndicatorRow[]>([]);
  const [loading, setLoading] = useState(false);

  const errorRef = useRef(error);
  useEffect(() => {
    errorRef.current = error;
  }, [error]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api
      .get('/volunteer/indicators?year=' + year)
      .then((res) => {
        if (alive) setRows(rowsOf<IndicatorRow>(res));
      })
      .catch(() => {
        if (alive) {
          setRows([]);
          errorRef.current('加载指标分配失败');
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [year]);

  const quotaTotal = useMemo(() => rows.reduce((sum, r) => sum + (Number(r.quota) || 0), 0), [rows]);
  const juniorCount = useMemo(() => new Set(rows.map((r) => r.junior_school).filter(Boolean)).size, [rows]);
  const maxQuota = useMemo(() => rows.reduce((m, r) => (Number(r.quota) > m ? Number(r.quota) : m), 0), [rows]);

  const columns: Column<IndicatorRow>[] = [
    {
      key: 'school',
      label: '高中',
      sortValue: (r) => r.school_name,
      render: (r) => <span className="font-medium text-slate-700 dark:text-slate-200">{r.school_name}</span>,
    },
    { key: 'attr', label: '属性', sortValue: (r) => r.attr ?? '', render: (r) => dash(r.attr) },
    { key: 'junior', label: '初中学校', sortValue: (r) => r.junior_school ?? '', render: (r) => dash(r.junior_school) },
    {
      key: 'quota',
      label: '名额',
      align: 'right',
      sortValue: (r) => Number(r.quota) || 0,
      render: (r) => {
        const v = Number(r.quota) || 0;
        return (
          <div className="flex items-center justify-end gap-2">
            <div className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-amber-500"
                style={{ width: v === 0 ? '0%' : Math.max(4, Math.round((v / (maxQuota || 1)) * 100)) + '%' }}
              />
            </div>
            <span className="w-8 font-semibold tabular-nums text-slate-800 dark:text-slate-100">{dash(r.quota)}</span>
          </div>
        );
      },
    },
    {
      key: 'indicator',
      label: '指标生分',
      align: 'right',
      sortValue: (r) => (typeof r.indicator_score === 'number' ? r.indicator_score : -1),
      render: (r) => dash(r.indicator_score),
    },
    {
      key: 'a',
      label: 'A 类最低分',
      align: 'right',
      sortValue: (r) => (typeof r.a_score === 'number' ? r.a_score : -1),
      render: (r) => dash(r.a_score),
    },
    {
      key: 'diff',
      label: '指标生分差',
      align: 'right',
      sortValue: (r) => diffOf(r) ?? -999,
      render: (r) => {
        const d = diffOf(r);
        if (d === null) return <span className="text-slate-500">-</span>;
        return (
          <span
            className={
              d >= 0
                ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                : 'font-semibold text-rose-600 dark:text-rose-400'
            }
          >
            {signed(d)}
          </span>
        );
      },
    },
  ];

  const csv = () => {
    downloadCsv(
      '指标分配_' + year + '.csv',
      ['高中', '属性', '初中学校', '名额', '指标生分', 'A 类最低分', '指标生分差'],
      rows.map((r) => [
        r.school_name,
        r.attr || '',
        r.junior_school || '',
        r.quota ?? '',
        r.indicator_score ?? '',
        r.a_score ?? '',
        diffOf(r) ?? '',
      ]),
    );
  };

  const toolbar = (
    <>
      <select value={year} onChange={(e) => setYear(e.target.value)} className={selectCls} aria-label="指标分配年份">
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
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="指标分配"
          description="搜索框可以搜高中、初中或属性；默认按名额从多到少排"
          icon={<AlertTriangle className="h-5 w-5" />}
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
              rowKey={(r, i) => [r.indicator_id ?? 'row', r.school_name, r.junior_school ?? '', i].join('-')}
              searchText={(r) => [r.school_name, r.junior_school, r.attr].filter(Boolean).join(' ')}
              searchPlaceholder="搜索高中 / 初中"
              toolbar={toolbar}
              summary={
                <span className="tabular-nums">
                  共 <span className="font-semibold">{rows.length}</span> 条 ·{' '}
                  <span className="font-semibold">{juniorCount}</span> 所初中 · 名额合计{' '}
                  <span className="font-semibold">{quotaTotal}</span>
                </span>
              }
              initialSort={{ key: 'quota', dir: 'desc' }}
              emptyText="这一年还没有指标分配数据"
            />
          )}
        </CardBody>
      </Card>
    </div>
  );
}
