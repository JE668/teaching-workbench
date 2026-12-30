import { api } from '../api/client';
import type { ActionListItem } from './renewalActionList';
import type { ActionLedgerRecord } from './renewalActionLedger';

export type DossierBlockStatus = 'ok' | 'missing' | 'no_record' | 'unlinked';
export interface DossierBlockMeta {
  status: DossierBlockStatus;
  source: string;
  cutoff: string | null;
  reason: string | null;
}
export interface DossierSubjectRate {
  subject: string;
  subjectGroup: string | null;
  teacher: string | null;
  remainingHours: number | null;
  lastMonthStatus: string | null;
  courseProduct: string | null;
  renewed: boolean | null;
  renewProduct: string | null;
  renewHours: number | null;
}
export interface DossierRates extends DossierBlockMeta {
  subjectRows: DossierSubjectRate[];
  student: {
    renewed: boolean | null;
    renewTime: string | null;
    firstEnrollDate: string | null;
    courseProduct: string | null;
    type: string | null;
    classLast1: string | null;
    classLast2: string | null;
  } | null;
}
export interface DossierCoupon {
  id: number;
  employee: string | null;
  amount: number;
  createdAt: string | null;
  useStatus: string | null;
  useRefundAt: string | null;
  contractNo: string | null;
  payStatus: string | null;
  grade: string | null;
  intendedGrade: string | null;
  remark: string | null;
}
export interface DossierDeposit extends DossierBlockMeta {
  rows: DossierCoupon[];
  fallbackFromReportId: number | null;
  reportCouponCount: number;
}
export interface DossierPerformance extends DossierBlockMeta {
  idLinked: false;
  rows: Array<{
    person: string | null;
    statMonth: string | null;
    contractType: string | null;
    productType: string | null;
    student: string | null;
    grade: string | null;
    newAmount: number;
    renewAmount: number;
    totalAmount: number;
    fetchedAt: string | null;
  }>;
}
export interface DossierBalance extends DossierBlockMeta {
  snapshotDate: string | null;
  registerSnapshotDate: string | null;
  register: {
    school: string | null;
    studentStatus: string | null;
    oooStatus: string | null;
    otmStatus: string | null;
    restQuantity: number | null;
  } | null;
  subjectRows: Array<{
    subject: string;
    subjectStatus: string | null;
    courseProduct: string | null;
    remainingHours: number;
    changeDate: string | null;
  }>;
  totals: {
    subjectHours: number;
    registerHours: number | null;
    studentHours: number | null;
    studentSource: 'register' | 'subject-sum' | 'none';
    unallocatedHours: number | null;
    pendingContractHours: number;
    hasUnallocatedContract: boolean;
  };
}
export interface DossierPlanSubject {
  subject: string;
  teacher: string | null;
  productType: string | null;
  studentStatus: string | null;
  chargeStatus: string | null;
  courseNum: number;
  planHours: number;
}
export interface DossierPlanWeek {
  weekStart: string;
  weekEnd: string | null;
  plannedHours: number;
  courseNum: number;
  fetchedAt: string | null;
  rows: DossierPlanSubject[];
}
export interface DossierPlans extends DossierBlockMeta {
  weeks: DossierPlanWeek[];
  idLinked: true;
}
export interface DossierAttendanceRow {
  courseId: string | null;
  courseDate: string | null;
  courseTime: string | null;
  durationHours: number | null;
  subject: string | null;
  teacherName: string | null;
  managerName: string | null;
  attendStatus: string | null;
  exceptionName: string | null;
  attended: boolean | null;
  charged: boolean | null;
  paidAt: string | null;
  campus: string | null;
}
export interface DossierAttendance extends DossierBlockMeta {
  snapshotDate: string | null;
  statMonth: string | null;
  rows: DossierAttendanceRow[];
  chargedHours: number;
}
export interface DossierActions extends DossierBlockMeta {
  items: ActionListItem[];
  records: ActionLedgerRecord[];
}
export interface StudentDossier {
  reportId: number;
  studentId: string;
  date: string;
  generatedAt: string;
  report: { statMonth: string | null; centerName: string | null; uploadedAt: string | null };
  identity: { name: string; grade: string | null; manager: string | null; sources: string[] };
  blocks: {
    rates: DossierRates;
    deposit: DossierDeposit;
    performance: DossierPerformance;
    balance: DossierBalance;
    plans: DossierPlans;
    attendance: DossierAttendance;
    actions: DossierActions;
  };
}

export async function fetchStudentDossier(reportId: number, studentId: string, date?: string): Promise<StudentDossier> {
  const query =
    'reportId=' +
    reportId +
    '&studentId=' +
    encodeURIComponent(studentId) +
    (date ? '&date=' + encodeURIComponent(date) : '');
  return api.get<StudentDossier>('/renewal/student-dossier?' + query);
}
