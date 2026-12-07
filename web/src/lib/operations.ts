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
    mom: number | null;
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

export interface OperationsOverview {
  meta: { centerName: string | null; statMonth: string | null };
  consumption: OpsConsumption;
  revenue: OpsRevenue;
}

export async function fetchOperationsOverview(reportId: number): Promise<OperationsOverview> {
  const res = await api.get<{ overview: OperationsOverview }>('/operations/overview?reportId=' + reportId);
  return res.overview;
}
