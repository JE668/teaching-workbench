import { api } from '../api/client';
import type { RenewalRecon } from './renewal';

export type ReconciliationStatus = 'matched' | 'different' | 'incomplete';
export interface ReconciliationMetric {
  key: string;
  label: string;
  unit: '元' | '人' | '科次' | '课时';
  left: number | null;
  right: number | null;
  delta: number | null;
  state: ReconciliationStatus;
}
export interface ReconciliationCheck {
  key: string;
  title: string;
  question: string;
  status: ReconciliationStatus;
  summary: string;
  left: { label: string; source: string; asOf: string | null };
  right: { label: string; source: string; asOf: string | null };
  metrics: ReconciliationMetric[];
  caveats: string[];
}
export interface HourConcept {
  key: string;
  label: string;
  value: number | null;
  unit: 'h';
  source: string;
  scope: string;
  definition: string;
  asOf: string | null;
  range: { from: string; to: string } | null;
  detail: string;
}
export interface ReconciliationCenter {
  month: string;
  months: string[];
  generatedAt: string;
  checks: ReconciliationCheck[];
  hours: {
    sources: HourConcept[];
    monthlyComparison: {
      left: number | null;
      right: number | null;
      delta: number | null;
      status: ReconciliationStatus;
      message: string;
    };
  };
  notes: string[];
}

export function fetchReconciliationCenter(month?: string | null): Promise<ReconciliationCenter> {
  const query = month ? '?month=' + encodeURIComponent(month) : '';
  return api.get<ReconciliationCenter>('/operations/reconciliation-center' + query);
}

/** 业绩差额核销已收回经营看板：按所选续费批次读取，写备注只经现有服务端接口。 */
export async function fetchPerformanceRecon(reportId: number): Promise<RenewalRecon | null> {
  const data = await api.get<{ recon?: RenewalRecon }>('/renewal/analytics/recon?reportId=' + reportId);
  return data.recon ?? null;
}
