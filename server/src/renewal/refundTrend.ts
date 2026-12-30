import { renewalDb } from './db.js';
import { getBiDepartmentContext, perfProductLabel } from './analytics.js';
import { departmentOf } from './personDepartment.js';

/** 退费趋势的一个月：金额都是正数；退费率 = 当月退费 / 当月现金流入 */
export interface RefundTrendPoint {
  month: string;
  gross: number;
  refund: number;
  refundRate: number | null;
  contracts: number;
}

/** 一个学管 / 产品在近几个月的退费走势；没有退费的月份补 0，折线不会断 */
export interface RefundTrendSeries {
  key: string;
  totalRefund: number;
  points: RefundTrendPoint[];
}

export interface RefundTrendOverview {
  months: string[];
  totals: RefundTrendPoint[];
  byManager: RefundTrendSeries[];
  byProduct: RefundTrendSeries[];
  centerName: string | null;
}

/** 退费合同明细里的一行：refundAmount 统一取绝对值（正数），totalAmount 是扣退费后的合同净额 */
export interface RefundMonthContractRow {
  person: string;
  personNo: string | null;
  student: string;
  grade: string | null;
  contractType: string | null;
  productType: string;
  newAmount: number;
  renewAmount: number;
  refundAmount: number;
  totalAmount: number;
  signStaff: string | null;
}

/** 某个月的退费合同：summary 与趋势图同一个月份点的算法一致，改口径两边必须一起改 */
export interface RefundMonthContracts {
  month: string;
  centerName: string | null;
  rows: RefundMonthContractRow[];
  summary: {
    /** 列表里的合同数 = 当月退过费的合同份数 */
    refundContracts: number;
    /** 当月全部业绩合同份数（含没退费的），与趋势点的 contracts 相同 */
    monthContracts: number;
    refundTotal: number;
    grossTotal: number;
    refundRate: number | null;
  };
}

function monthKeyOf(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return date.getFullYear() + '-' + pad(date.getMonth() + 1);
}

function refundRateOf(refund: number, gross: number): number | null {
  return gross > 0 ? (refund / gross) * 100 : null;
}

/**
 * 退费时间趋势：同一账号、同一学习中心，最近 N 个月按学管 / 产品拆开。
 * 只读实时业绩快照；Excel 业绩表没有退费列，不能拿来凑趋势。
 * 退费金额取绝对值（Boss 有正有负，口径都按正数展示）。
 */
export function getRefundTrend(
  reportId: number,
  userId: number,
  options: { months?: number; department?: string } = {},
): RefundTrendOverview {
  const report = renewalDb
    .prepare('SELECT stat_month, center_name FROM renewal_report WHERE id = ? AND uploaded_by = ?')
    .get(reportId, userId) as { stat_month: string | null; center_name: string | null } | undefined;
  if (!report) return { months: [], totals: [], byManager: [], byProduct: [], centerName: null };
  const center = (report.center_name ?? '').trim();
  const currentMonth = (report.stat_month ?? '').trim() || monthKeyOf(new Date());
  const limit = Math.max(2, Math.min(12, Math.floor(options.months ?? 6)));
  const centerSql = center === '' ? '' : " AND COALESCE(r.center_name, '') = ?";
  const deptFilter = (options.department ?? '').trim();
  const scopedDept = deptFilter !== '' && deptFilter !== '全部';
  // 部门归属与 BI 大板同源：人工设定优先，其次岗位/组织；只筛行不改趋势口径。
  const deptCtx = scopedDept ? getBiDepartmentContext(reportId, userId) : null;

  const monthRows = renewalDb
    .prepare(
      'SELECT DISTINCT COALESCE(p.stat_month, r.stat_month) AS month' +
        ' FROM renewal_live_perf p JOIN renewal_report r ON r.id = p.report_id' +
        ' WHERE r.uploaded_by = ? AND COALESCE(p.stat_month, r.stat_month) IS NOT NULL' +
        ' AND COALESCE(p.stat_month, r.stat_month) <= ?' +
        centerSql +
        ' ORDER BY month DESC LIMIT ?',
    )
    .all(...(center === '' ? [userId, currentMonth, limit] : [userId, currentMonth, center, limit])) as Array<{
    month: string;
  }>;
  const months = monthRows.map((row) => row.month).reverse();
  if (months.length === 0) {
    return { months: [], totals: [], byManager: [], byProduct: [], centerName: report.center_name ?? null };
  }

  const placeholders = months.map(() => '?').join(',');
  const rows = renewalDb
    .prepare(
      "SELECT COALESCE(p.stat_month, r.stat_month) AS month, COALESCE(p.person, '') AS person," +
        " COALESCE(p.product_type, '') AS productType, COALESCE(p.contract_type, '') AS contractType," +
        ' COALESCE(p.refund_amount, 0) AS refundAmount,' +
        ' COALESCE(p.total_amount, 0) AS totalAmount' +
        ' FROM renewal_live_perf p JOIN renewal_report r ON r.id = p.report_id' +
        ' WHERE r.uploaded_by = ? AND COALESCE(p.stat_month, r.stat_month) IN (' +
        placeholders +
        ')' +
        centerSql,
    )
    .all(...(center === '' ? [userId, ...months] : [userId, ...months, center])) as Array<{
    month: string;
    person: string;
    productType: string;
    contractType: string;
    refundAmount: number;
    totalAmount: number;
  }>;

  type PointMap = Map<string, RefundTrendPoint>;
  const emptyPoint = (month: string): RefundTrendPoint => ({
    month,
    gross: 0,
    refund: 0,
    refundRate: null,
    contracts: 0,
  });
  const monthMap = new Map<string, RefundTrendPoint>();
  for (const month of months) monthMap.set(month, emptyPoint(month));
  const managerMap = new Map<string, PointMap>();
  const productMap = new Map<string, PointMap>();
  const pointOf = (bucket: PointMap, month: string) => {
    let point = bucket.get(month);
    if (!point) {
      point = emptyPoint(month);
      bucket.set(month, point);
    }
    return point;
  };

  for (const row of rows) {
    const monthTotal = monthMap.get(row.month);
    if (!monthTotal) continue;
    if (deptCtx && departmentOf(row.person.trim(), deptCtx, row.contractType).department !== deptFilter) continue;
    const refund = Math.abs(Number(row.refundAmount) || 0);
    const gross = Math.round(((Number(row.totalAmount) || 0) + refund) * 100) / 100;
    const manager = row.person.trim() || '未标注学管';
    const product = perfProductLabel(row.productType);
    monthTotal.refund += refund;
    monthTotal.gross += gross;
    monthTotal.contracts += 1;
    const managerPoints = managerMap.get(manager) ?? new Map<string, RefundTrendPoint>();
    const managerPoint = pointOf(managerPoints, row.month);
    managerPoint.refund += refund;
    managerPoint.gross += gross;
    managerPoint.contracts += 1;
    managerMap.set(manager, managerPoints);
    const productPoints = productMap.get(product) ?? new Map<string, RefundTrendPoint>();
    const productPoint = pointOf(productPoints, row.month);
    productPoint.refund += refund;
    productPoint.gross += gross;
    productPoint.contracts += 1;
    productMap.set(product, productPoints);
  }

  const roundPoint = (point: RefundTrendPoint): RefundTrendPoint => {
    const refund = Math.round(point.refund * 100) / 100;
    const gross = Math.round(point.gross * 100) / 100;
    return { ...point, refund, gross, refundRate: refundRateOf(refund, gross) };
  };
  const toSeries = (map: Map<string, PointMap>, keepAll = false): RefundTrendSeries[] =>
    [...map.entries()]
      .map(([key, points]) => {
        const ordered = months.map((month) => roundPoint(points.get(month) ?? emptyPoint(month)));
        return {
          key,
          totalRefund: Math.round(ordered.reduce((sum, point) => sum + point.refund, 0) * 100) / 100,
          points: ordered,
        };
      })
      // 人员档保留全期零退费的人，才能说清「全部业绩人员」里谁没退；产品档只留有退费的。
      .filter((series) => keepAll || series.totalRefund > 0.001)
      .sort((a, b) => b.totalRefund - a.totalRefund || a.key.localeCompare(b.key, 'zh-Hans-CN'));

  return {
    months,
    totals: months.map((month) => roundPoint(monthMap.get(month)!)),
    byManager: toSeries(managerMap, true),
    byProduct: toSeries(productMap),
    centerName: report.center_name ?? null,
  };
}

/**
 * 某个月的退费合同明细：与 getRefundTrend 同一把尺（同账号、同学习中心、live 快照），
 * 保证抽屉里的退费合计 / 现金流入 / 退费率能对上趋势图那个月的点。
 * 只列当月退过费的合同，按退费金额从大到小；person / product 可选，对应点某条序列的圆点。
 */
export function getRefundMonthContracts(
  reportId: number,
  userId: number,
  month: string,
  options: { person?: string | null; product?: string | null; department?: string | null } = {},
): RefundMonthContracts {
  const empty = (centerName: string | null): RefundMonthContracts => ({
    month,
    centerName,
    rows: [],
    summary: { refundContracts: 0, monthContracts: 0, refundTotal: 0, grossTotal: 0, refundRate: null },
  });
  const report = renewalDb
    .prepare('SELECT stat_month, center_name FROM renewal_report WHERE id = ? AND uploaded_by = ?')
    .get(reportId, userId) as { stat_month: string | null; center_name: string | null } | undefined;
  if (!report) return empty(null);
  const center = (report.center_name ?? '').trim();
  const centerSql = center === '' ? '' : " AND COALESCE(r.center_name, '') = ?";
  const deptFilter = (options.department ?? '').trim();
  const scopedDept = deptFilter !== '' && deptFilter !== '全部';
  const deptCtx = scopedDept ? getBiDepartmentContext(reportId, userId) : null;
  const raw = renewalDb
    .prepare(
      "SELECT COALESCE(p.person, '') AS person, p.person_no AS personNo, COALESCE(p.student, '') AS student," +
        " p.grade AS grade, COALESCE(p.contract_type, '') AS contractType, COALESCE(p.product_type, '') AS productType," +
        ' COALESCE(p.new_amount, 0) AS newAmount, COALESCE(p.renew_amount, 0) AS renewAmount,' +
        ' COALESCE(p.refund_amount, 0) AS refundAmount, COALESCE(p.total_amount, 0) AS totalAmount,' +
        ' p.sign_staff AS signStaff' +
        ' FROM renewal_live_perf p JOIN renewal_report r ON r.id = p.report_id' +
        ' WHERE r.uploaded_by = ? AND COALESCE(p.stat_month, r.stat_month) = ?' +
        centerSql,
    )
    .all(...(center === '' ? [userId, month] : [userId, month, center])) as Array<{
    person: string;
    personNo: string | null;
    student: string;
    grade: string | null;
    contractType: string | null;
    productType: string;
    newAmount: number;
    renewAmount: number;
    refundAmount: number;
    totalAmount: number;
    signStaff: string | null;
  }>;

  const personFilter = (options.person ?? '').trim();
  const productFilter = (options.product ?? '').trim();
  let refundRaw = 0;
  let grossTotal = 0;
  let monthContracts = 0;
  const entries: Array<{ row: RefundMonthContractRow; refundSort: number }> = [];
  for (const item of raw) {
    const rawPerson = String(item.person ?? '').trim();
    if (deptCtx && departmentOf(rawPerson, deptCtx, item.contractType ?? '').department !== deptFilter) continue;
    const person = rawPerson || '未标注学管';
    const product = perfProductLabel(item.productType ?? '');
    if (personFilter !== '' && person !== personFilter) continue;
    if (productFilter !== '' && product !== productFilter) continue;
    const refund = Math.abs(Number(item.refundAmount) || 0);
    const gross = Math.round(((Number(item.totalAmount) || 0) + refund) * 100) / 100;
    refundRaw += refund;
    grossTotal += gross;
    monthContracts += 1;
    entries.push({
      refundSort: refund,
      row: {
        person,
        personNo: item.personNo ?? null,
        student: String(item.student ?? '').trim() || '未标注学生',
        grade: item.grade ?? null,
        contractType: item.contractType ?? null,
        productType: product,
        newAmount: Number(item.newAmount) || 0,
        renewAmount: Number(item.renewAmount) || 0,
        refundAmount: refund,
        totalAmount: Number(item.totalAmount) || 0,
        signStaff: item.signStaff ?? null,
      },
    });
  }
  const rows = entries
    .filter((entry) => entry.refundSort > 0)
    .sort(
      (a, b) =>
        b.refundSort - a.refundSort ||
        b.row.totalAmount - a.row.totalAmount ||
        a.row.person.localeCompare(b.row.person, 'zh-Hans-CN') ||
        a.row.student.localeCompare(b.row.student, 'zh-Hans-CN'),
    )
    .map((entry) => entry.row);
  const refundTotal = Math.round(refundRaw * 100) / 100;
  const grossRounded = Math.round(grossTotal * 100) / 100;
  return {
    month,
    centerName: report.center_name ?? null,
    rows,
    summary: {
      refundContracts: rows.length,
      monthContracts,
      refundTotal,
      grossTotal: grossRounded,
      refundRate: refundRateOf(refundTotal, grossRounded),
    },
  };
}
