import { api } from '../api/client';

/** 在读学校分布：BI 在册学生 + BI 科目状态 + BOSS 业绩，分母来自上传的在校生人数 Excel。 */

export const GRADE_NAMES = [
  '一年级',
  '二年级',
  '三年级',
  '四年级',
  '五年级',
  '六年级',
  '初一',
  '初二',
  '初三',
  '高一',
  '高二',
  '高三',
] as const;

export type Segment = '小学' | '初中' | '高中';

export interface GradeRow {
  grade: string;
  students: number;
  roster: number | null;
  rate: number | null;
}

export interface SegmentRow {
  segment: Segment;
  students: number;
  roster: number | null;
  rate: number | null;
}

export interface ProductRow {
  product: string;
  students: number;
  share: number;
}

export interface TierRow {
  tier: string;
  schools: number;
  students: number;
}

export interface ParetoPoint {
  school: string;
  students: number;
  cumulative: number;
  cumulativeShare: number;
}

export interface SchoolRow {
  school: string;
  students: number;
  enrolled: number;
  byGrade: number[];
  segment: Record<Segment, number>;
  product: { oneOnOne: number; oneToMany: number; both: number; classOnly: number; personalizedAndClass: number };
  managers: number;
  roster: number | null;
  rosterByGrade: number[] | null;
  penetration: number | null;
  share: number;
  tier: string;
  newAmount: number;
  renewAmount: number;
  refundAmount: number;
  netAmount: number;
}

export interface RosterInfo {
  importedAt: string | null;
  file: string | null;
  schools: number;
  missingSchools: string[];
}

export interface SchoolDistribution {
  month: string | null;
  snapshotDate: string | null;
  reportId: number | null;
  generatedAt: string;
  totals: {
    students: number;
    enrolled: number;
    schools: number;
    managers: number;
    peakGrade: { grade: string; students: number } | null;
    topShare: number;
    longTail: number;
    largest: { school: string; students: number } | null;
    rosterTotal: number | null;
    penetration: number | null;
    product: { oneOnOne: number; oneToMany: number; both: number; classOnly: number; personalizedAndClass: number };
    status: { active: number; paused: number; finished: number };
  };
  byGrade: GradeRow[];
  bySegment: SegmentRow[];
  byProduct: ProductRow[];
  byTier: TierRow[];
  pareto: ParetoPoint[];
  schools: SchoolRow[];
  roster: RosterInfo;
  boss: { matched: number; total: number; syncedAt: string | null };
  source: { register: boolean; status: boolean; boss: boolean; bossStudent: boolean; miniClass?: boolean };
}

export type ProductFilter = 'all' | 'personalized' | 'class' | 'both';

export function fetchSchoolDistribution(
  reportId?: number | null,
  product: ProductFilter = 'all',
): Promise<SchoolDistribution> {
  const params = new URLSearchParams();
  if (reportId) params.set('reportId', String(reportId));
  if (product !== 'all') params.set('product', product);
  const query = params.toString() ? '?' + params.toString() : '';
  return api.get<SchoolDistribution>('/operations/school-distribution' + query);
}

export function uploadSchoolRoster(
  file: File,
): Promise<{ ok: boolean; schools: number; file: string; info: RosterInfo }> {
  const fd = new FormData();
  fd.append('file', file);
  return api.upload('/operations/school-distribution/roster', fd);
}

export function clearSchoolRoster(): Promise<{ ok: boolean; info: RosterInfo }> {
  return api.delete('/operations/school-distribution/roster');
}

export function formatAmount(value: number): string {
  if (!Number.isFinite(value) || value === 0) return '0';
  if (Math.abs(value) >= 10000) return (value / 10000).toFixed(1) + ' 万';
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 0 });
}

export function formatPercent(value: number | null | undefined, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return (value * 100).toFixed(digits) + '%';
}

export function formatNumber(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return value.toLocaleString('zh-CN');
}
