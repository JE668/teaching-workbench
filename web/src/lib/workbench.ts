import { api } from '../api/client';

/**
 * 今日工作台的数据类型，与 server/src/workbench/workbench.ts 一一对应。
 * 首页只发一条请求：四块里哪块没数就只缺哪块，不连累整页。
 */

export type WorkbenchTone = 'danger' | 'warning' | 'info';

export interface WorkbenchTodo {
  key: string;
  title: string;
  detail: string;
  count: number;
  href: string;
  tone: WorkbenchTone;
}

export interface WorkbenchAlert {
  key: string;
  text: string;
  tone: WorkbenchTone;
  href?: string;
}

export interface WorkbenchTeacher {
  teacher: string;
  teacherNo: string | null;
  students: number;
  renewed: number;
  rate: number | null;
}

export interface WorkbenchTable {
  table: string;
  label: string;
  rows: number;
  months: string[];
  note: string;
}

export interface WorkbenchDigest {
  today: string;
  report: {
    reportId: number;
    statMonth: string | null;
    centerName: string | null;
    uploadedAt: string;
    biSyncedAt: string | null;
  } | null;
  freshness: {
    latestSyncAt: string | null;
    tables: WorkbenchTable[];
    emptyTables: string[];
  };
  renew: { base: number; renewed: number; rate: number | null; purpleStudents: number; greenStudents: number } | null;
  cash: {
    total: number;
    task: number;
    completion: number | null;
    renewedStudents: number;
    perfSource: 'live' | 'none';
  } | null;
  consume: { sessions: number; students: number; hours: number } | null;
  teaching: {
    ready: number;
    total: number;
    blocks: { modelType: string; rows: number; status: string; completion: number | null }[];
  } | null;
  teacherWatch: WorkbenchTeacher[];
  managerWatch: WorkbenchTeacher[];
  todos: WorkbenchTodo[];
  alerts: WorkbenchAlert[];
}

export async function fetchWorkbench(reportId?: number | null): Promise<WorkbenchDigest> {
  const query = reportId == null ? '' : '?reportId=' + String(reportId);
  const res = await api.get<{ workbench?: WorkbenchDigest } | null>('/workbench' + query);
  // 后端没拼出东西（老服务、代理 404 回空对象）时当失败处理：组件会整块不渲染，
  // 而不是把 undefined 交给下游、让首页永远停在「正在汇总…」。
  if (!res || !res.workbench) throw new Error('workbench unavailable');
  return res.workbench;
}
