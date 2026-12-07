import { api } from '../api/client';

/**
 * 经营看板（课时消耗 / 营业收入）的前端类型，与 server/src/operations/analytics.ts 一一对应。
 * 改字段时两边一起改，接口没有版本号可依赖。
 */

export interface OpsMonthly {
  month: string;
  sessions: number;
  scheduledHours: number;
  actualHours: number;
  unsettledHours: number;
  execution: number | null;
  avgSessionHours: number | null;
  partial: boolean;
}

export interface OpsTeacherRow {
  teacher: string;
  sessions: number;
  scheduledHours: number;
  actualHours: number;
  unsettledHours: number;
  execution: number | null;
  students: number;
  hoursPerStudent: number | null;
  share: number | null;
}

export interface OpsSegment { segment: string; hours: number; students: number }
export interface OpsSubjectHours { subject: string; hours: number; students: number }

export interface OpsConsumption {
  months: OpsMonthly[];
  total: {
    sessions: number;
    scheduledHours: number;
    actualHours: number;
    unsettledHours: number;
    settledHours: number;
    execution: number | null;
    avgSessionHours: number | null;
    students: number;
    hoursPerStudent: number | null;
    lastMonthActual: number | null;
    prevMonthActual: number | null;
    prevMonthSessions: number | null;
    mom: number | null;
    /** 上月节数 < 20 时环比不可比，后端不再给数字 */
    momReliable: boolean;
  };
  byTeacher: OpsTeacherRow[];
  inventory: {
    remainingHours: number;
    students: number;
    avgPerStudent: number | null;
    monthsCover: number | null;
    segments: OpsSegment[];
  };
  bySubjectHours: OpsSubjectHours[];
}

export interface OpsRevenueBucket {
  label: string;
  amount: number;
  contracts: number;
  students?: number;
}

export interface OpsRevenuePerson {
  person: string;
  amount: number;
  contracts: number;
  refund: number;
  isManager: boolean;
}

export interface OpsRevenueStudent {
  student: string;
  grade: string;
  product: string;
  manager: string;
  amount: number;
}

export interface OpsRevenue {
  source: 'live' | 'excel';
  syncedAt: string | null;
  total: number;
  newAmount: number;
  renewAmount: number;
  refundAmount: number;
  contracts: number;
  students: number;
  avgOrder: number | null;
  refundRate: number | null;
  byProduct: OpsRevenueBucket[];
  byGrade: OpsRevenueBucket[];
  byManager: OpsRevenueBucket[];
  byContractType: OpsRevenueBucket[];
  byPerson: OpsRevenuePerson[];
  topStudents: OpsRevenueStudent[];
}

export interface OpsTrendPoint {
  reportId: number;
  month: string;
  centerName: string | null;
  sessions: number;
  actualHours: number;
  unsettledHours: number;
  execution: number | null;
  remainingHours: number;
  revenue: number;
  contracts: number;
  students: number;
  revenueSource: 'live' | 'excel';
}

export interface OperationsTrend {
  points: OpsTrendPoint[];
  note: string;
}

export interface OperationsOverview {
  meta: { centerName: string | null; statMonth: string | null };
  consumption: OpsConsumption;
  revenue: OpsRevenue;
}

export async function fetchOperationsOverview(reportId: number): Promise<OperationsOverview> {
  const res = await api.get<{ overview: OperationsOverview }>('/operations/overview?reportId=' + reportId);
  return res.overview;
}

export async function fetchOperationsTrend(): Promise<OperationsTrend> {
  return api.get<OperationsTrend>('/operations/trend');
}

/** 合同级明细的字段（与 /renewal/analytics/perf-detail 一致），下钻抽屉直接吃这个结构 */
export interface PerfDealRow {
  person: string;
  personNo?: string | null;
  student: string;
  grade: string | null;
  contractType: string | null;
  productType: string;
  newAmount: number;
  renewAmount: number;
  refundAmount: number;
  totalAmount: number;
  signStaff?: string | null;
}

/**
 * 拉合同级明细。经营看板的下钻只关心「这笔钱是谁交的」，
 * 所以复用续费看板的 perf-detail，不再另开一套接口。
 */
export async function fetchPerfDeals(
  reportId: number,
  opts: { person?: string; keyword?: string } = {},
): Promise<PerfDealRow[]> {
  const query = new URLSearchParams({ reportId: String(reportId) });
  if (opts.person) query.set('person', opts.person);
  if (opts.keyword) query.set('keyword', opts.keyword);
  const res = await api.get<{ rows?: PerfDealRow[] }>('/renewal/analytics/perf-detail?' + query.toString());
  return Array.isArray(res.rows) ? res.rows : [];
}
