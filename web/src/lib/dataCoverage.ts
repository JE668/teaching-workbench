import { api } from '../api/client';

export type CoverageCadence = 'month' | 'week' | 'day';
export type CoverageState = 'covered' | 'missing';
export type CoverageScope = 'account' | 'shared';
export interface CoveragePeriod {
  period: string;
  label: string;
  start: string;
  end: string;
  current: boolean;
}
export interface CoverageCell {
  period: string;
  state: CoverageState;
  rows: number;
  latestAt: string | null;
}
export interface CoverageRow {
  key: string;
  label: string;
  domain: string;
  source: string;
  scope: CoverageScope;
  description: string;
  cadence: CoverageCadence;
  cells: CoverageCell[];
  covered: number;
  missing: number;
  latestAt: string | null;
}
export interface CoverageSection {
  cadence: CoverageCadence;
  label: string;
  hint: string;
  periods: CoveragePeriod[];
  items: CoverageRow[];
}
export interface CoverageSnapshot {
  key: string;
  label: string;
  domain: string;
  source: string;
  scope: CoverageScope;
  description: string;
  status: CoverageState;
  snapshotDate: string | null;
  fetchedAt: string | null;
  rows: number;
  range: { from: string; to: string } | null;
}
export interface DataCoverageMap {
  asOf: string;
  sections: CoverageSection[];
  snapshots: CoverageSnapshot[];
  summary: {
    calendarDatasets: number;
    snapshotDatasets: number;
    cellsCovered: number;
    cellsMissing: number;
    datasetsWithGaps: number;
  };
  notes: string[];
}
export function fetchDataCoverageMap(): Promise<DataCoverageMap> {
  return api.get<DataCoverageMap>('/operations/coverage-map');
}
