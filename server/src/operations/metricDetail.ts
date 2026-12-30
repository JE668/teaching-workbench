import { renewalDb } from '../renewal/db.js';
import { MATRIX_COLUMNS, getChurnDetail, type MatrixColumn } from './monthly.js';
import { getTeachingDetail, TEACHING_MODELS, type TeachingModelKey } from './teachingService.js';

/**
 * 经营总览「点指标看明细」的统一入口。
 * 有业务明细的（3S、流失事件）直接返回逐条记录；BI 只落库汇总的，明确返回它这一格引用的指标事实，
 * 不把一条总计伪装成学生/教师明细。所有查询只读，不改口径。
 */
export interface MetricDetail {
  available: boolean;
  title: string;
  note: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  filename: string;
}

type SummarySpec = { code: string; label: string };
const SUMMARY_OF: Record<string, SummarySpec> = {
  saturation: { code: 'subjectGroupSaturationMon', label: '当月饱和度' },
  hours: { code: 'subjectGroupSaturationMon', label: '当月个性化课时' },
  subjects: { code: 'rptXhPersonConsumeSubjectMon', label: '当月辅导科次数' },
  studentAvg: { code: 'rptXhPersonSubjectGroupStudentAvgWeek', label: '最近结算周单位周平均' },
  subjectAvg: { code: 'rptXhPersonSubjectGroupSubjectAvgWeek', label: '最近结算周单科周平均' },
  renewFinish: { code: 'subjectGroupRenewFinishMon', label: '当月续结比' },
  activeStop: { code: 'subjectGroupActiveStopMon', label: '当月激停比' },
};

export function getMetricDetail(
  month: string,
  rowKey: string,
  column: MatrixColumn,
  userId: number,
): MetricDetail | null {
  if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)) return null;
  if (!(MATRIX_COLUMNS as readonly string[]).includes(column)) return null;
  const empty = (title: string, note: string, filename: string): MetricDetail => ({
    available: true,
    title,
    note,
    headers: [],
    rows: [],
    filename,
  });

  if (rowKey.startsWith('service3s:')) {
    const modelKey = rowKey.slice('service3s:'.length);
    const model = TEACHING_MODELS.find((item) => item.key === modelKey);
    if (!model) return null;
    const detail = getTeachingDetail(month, userId, model.key as TeachingModelKey, column);
    return {
      available: true,
      title: month + ' · 3S · ' + model.label + ' · ' + column + ' · 原始明细',
      note: detail.note,
      headers: detail.headers,
      rows: detail.rows,
      filename: '教学3S-' + model.label + '-' + column + '-' + month + '.csv',
    };
  }

  if (rowKey === 'churn') {
    const detail = getChurnDetail(month, 'all', column, userId);
    return {
      available: true,
      title: month + ' · ' + column + ' · 流失事件明细',
      note: '新增结课、新增停课、停课激活分别按本地保存的事件/相邻月份快照列出；与矩阵流失率同源。',
      headers: ['学生', '科目', '科组', '事件', '日期', '备注'],
      rows: detail.rows.map((row) => [
        row.student || '—',
        row.subject || '—',
        row.group,
        row.event,
        row.date || '—',
        row.note || '—',
      ]),
      filename: '当月科次流失率-' + column + '-' + month + '.csv',
    };
  }

  const spec = SUMMARY_OF[rowKey];
  if (!spec) return null;
  const title = month + ' · ' + spec.label + ' · ' + column + ' · 指标来源';
  const dimType = column === '校区' ? 'total' : 'subjectGroup';
  const dimValue = column === '校区' ? '' : column;
  const facts = renewalDb
    .prepare(
      'SELECT metric_key, unit, value, dim_type, dim_value FROM renewal_metric_fact' +
        ' WHERE owner_id = ? AND stat_month = ? AND report_code = ? AND (dim_type = ? OR (dim_type = ? AND dim_value = ?))' +
        " ORDER BY CASE dim_type WHEN 'total' THEN 0 ELSE 1 END, metric_key",
    )
    .all(userId, month, spec.code, dimType, dimType, dimValue) as Array<{
    metric_key: string;
    unit: string;
    value: number;
    dim_type: string;
    dim_value: string | null;
  }>;
  const raw = renewalDb
    .prepare(
      'SELECT rows, truncated, fetched_at FROM renewal_metric_raw WHERE owner_id = ? AND report_code = ? AND stat_month = ?',
    )
    .get(userId, spec.code, month) as { rows: number; truncated: number; fetched_at: string } | undefined;
  if (facts.length === 0) {
    return empty(
      title,
      '这一格当前没有已落库的来源指标。数据可能尚未同步，或 BI 周报不提供该维度；确认不是实际值 0。',
      '经营指标来源-' + rowKey + '-' + column + '-' + month + '.csv',
    );
  }
  const archive = spec.code.endsWith('AvgWeek')
    ? (renewalDb
        .prepare(
          'SELECT COUNT(*) AS entries, COALESCE(SUM(rows), 0) AS total FROM renewal_weekly_group_metric WHERE owner_id = ? AND report_code = ? AND week_id = (SELECT MAX(week_id) FROM renewal_weekly_group_metric WHERE owner_id = ? AND report_code = ?)',
        )
        .get(userId, spec.code, userId, spec.code) as { entries: number; total: number })
    : null;
  const rows = facts.map((row) => [
    row.dim_type === 'total' ? '全中心（校区）' : column,
    row.metric_key,
    typeof row.value === 'number' ? Math.round(row.value * 10000) / 10000 : row.value,
    row.unit || '—',
  ]);
  return {
    available: true,
    title,
    note:
      '来源：BI 报表 ' +
      spec.code +
      '；本地已保存 ' +
      (raw?.rows ?? 0) +
      ' 条源表汇总行' +
      (raw?.truncated ? '（当时被截断）' : '') +
      (raw?.fetched_at ? '，落库 ' + raw.fetched_at : '') +
      (archive && archive.entries > 0
        ? '；原始周报按科组归档：中心及具体科组共 ' +
          archive.entries +
          ' 条汇总、' +
          archive.total +
          ' 行源表记录（存于科组周报汇总，不在学生明细中）'
        : '') +
      '。下面是与这格对应的已落库指标事实。该 BI 报表当前只提供汇总粒度，本地没有学生/教师逐条底层记录，因此不把它伪装成逐条明细；3S 四行的逐条记录可在对应行直接查看。',
    headers: ['数据维度', '指标字段', '指标值', '单位'],
    rows,
    filename: '经营指标来源-' + rowKey + '-' + column + '-' + month + '.csv',
  };
}
