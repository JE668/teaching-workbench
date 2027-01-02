import { renewalDb } from '../renewal/db.js';
import { ALL_METRIC_REPORTS } from './metricCatalog.js';

export interface MetricDataStatus {
  code: string;
  title: string;
  source: 'bi' | 'teaching';
  syncStatus: 'succeeded' | 'empty' | 'failed' | 'auth_expired' | 'never';
  lastSyncRows: number;
  factRows: number;
  metricCount: number;
  coveredMonths: string[];
  missing: string[];
  message: string | null;
  fetchedAt: string | null;
}

export type ReadinessState = 'ready' | 'partial' | 'missing' | 'failed';
export interface ReadinessAsset {
  key: string;
  label: string;
  source: string;
  status: 'ok' | 'missing' | 'failed';
  rows: number;
  message: string | null;
  /** 快照型数据（如逐节考勤）的实际取数日期；批次表与汇总指标不返回。 */
  snapshotDate?: string | null;
  /** 逐节考勤当前快照中已确认考勤并已扣费的课次行数。 */
  chargedRows?: number;
}
export interface BoardReadiness {
  id: string;
  label: string;
  state: ReadinessState;
  required: ReadinessAsset[];
  missing: string[];
}
export interface DataReadiness {
  month: string;
  metrics: MetricDataStatus[];
  boards: BoardReadiness[];
  generatedAt: string;
}

function numberValue(sql: string, params: unknown[] = []): number {
  try {
    const row = renewalDb.prepare(sql).get(...params) as Record<string, unknown> | undefined;
    return Number((row ? Object.values(row)[0] : 0) ?? 0) || 0;
  } catch {
    return 0;
  }
}

const DETAIL_SOURCES: Record<string, { table: string; label: string; source: string }> = {
  subject_detail: { table: 'renewal_subject_detail', label: '续科率科次明细', source: 'BI' },
  student_detail: { table: 'renewal_student_detail', label: '续生率学生明细', source: 'BI' },
  live_perf: { table: 'renewal_live_perf', label: 'BOSS 合同业绩', source: 'BOSS' },
  deposit_coupon: { table: 'renewal_deposit_coupon', label: 'BOSS 预存券', source: 'BOSS' },
  month_consume: { table: 'renewal_month_consume', label: '月度课时消耗', source: 'BI' },
};

function detailRows(key: string, month: string, userId: number): number {
  const def = DETAIL_SOURCES[key];
  if (!def) return 0;
  return numberValue(
    `SELECT COUNT(*) FROM ${def.table} d JOIN renewal_report r ON r.id = d.report_id WHERE r.uploaded_by = ? AND r.stat_month = ?`,
    [userId, month],
  );
}

/** 按当前账号、所选月份检查指标与看板依赖；全库物理表行数不用于判断本月是否就绪。 */
export function getDataReadiness(month: string, userId: number): DataReadiness {
  const metrics: MetricDataStatus[] = ALL_METRIC_REPORTS.map((def) => {
    let sync: Record<string, unknown> | undefined;
    try {
      sync = renewalDb
        .prepare('SELECT * FROM renewal_metric_sync WHERE owner_id = ? AND report_code = ?')
        .get(userId, def.code) as Record<string, unknown> | undefined;
    } catch {
      sync = undefined;
    }
    const syncStatus = (sync?.status as MetricDataStatus['syncStatus'] | undefined) ?? 'never';
    const missing = (() => {
      try {
        const v = JSON.parse(String(sync?.missing ?? '[]'));
        return Array.isArray(v) ? v.map(String) : [];
      } catch {
        return [];
      }
    })();
    return {
      code: def.code,
      title: def.title,
      source: def.source,
      syncStatus,
      lastSyncRows: Number(sync?.rows ?? 0) || 0,
      factRows: numberValue(
        'SELECT COUNT(*) FROM renewal_metric_fact WHERE owner_id = ? AND report_code = ? AND stat_month = ?',
        [userId, def.code, month],
      ),
      metricCount: numberValue(
        'SELECT COUNT(DISTINCT metric_key) FROM renewal_metric_fact WHERE owner_id = ? AND report_code = ? AND stat_month = ?',
        [userId, def.code, month],
      ),
      coveredMonths: (() => {
        try {
          const r = renewalDb
            .prepare(
              'SELECT DISTINCT stat_month FROM renewal_metric_fact WHERE owner_id = ? AND report_code = ? ORDER BY stat_month DESC',
            )
            .all(userId, def.code) as Array<{ stat_month: string }>;
          return r.map((x) => x.stat_month).slice(0, 6);
        } catch {
          return [];
        }
      })(),
      missing,
      message: sync?.message ? String(sync.message) : null,
      fetchedAt: sync?.fetched_at ? String(sync.fetched_at) : null,
    };
  });
  const metricAsset = (code: string): ReadinessAsset => {
    const m = metrics.find((item) => item.code === code);
    if (!m) return { key: code, label: code, source: 'BI', status: 'missing', rows: 0, message: '指标未定义' };
    const failed = m.syncStatus === 'failed' || m.syncStatus === 'auth_expired';
    const status = failed ? 'failed' : m.factRows > 0 ? 'ok' : 'missing';
    return {
      key: code,
      label: m.title,
      source: m.source === 'bi' ? 'BI' : '教学平台',
      status,
      rows: m.factRows,
      message: failed
        ? m.message
        : m.syncStatus === 'never'
          ? '从未同步'
          : m.syncStatus === 'empty'
            ? m.message || '该月无数据'
            : status === 'missing'
              ? '所选月份暂无事实数据'
              : m.missing.length > 0
                ? '有列未取到：' + m.missing.slice(0, 4).join('、')
                : null,
    };
  };
  const tableAsset = (key: string): ReadinessAsset => {
    if (key === 'lesson_session') {
      // Excel 退役后旧 renewal_lesson_session 不再由任何自动同步写入，不能把它当 BI 依赖。
      // 逐节原始事实改用当前账号、所选月的个性化考勤：快照按 snapshot_dt 取最新，
      // 同一快照内按 fetched_at 取最后一批，行数是学生 × 课程的考勤/计划行。
      const empty = (message: string): ReadinessAsset => ({
        key,
        label: '教学课次（逐节考勤）',
        source: 'BI',
        status: 'missing',
        rows: 0,
        message,
        snapshotDate: null,
        chargedRows: 0,
      });
      try {
        const head = renewalDb
          .prepare(
            `
          SELECT snapshot_dt, fetched_at FROM renewal_personal_attendance
          WHERE owner_id = ? AND stat_month = ?
          ORDER BY snapshot_dt DESC, fetched_at DESC LIMIT 1
        `,
          )
          .get(userId, month) as { snapshot_dt: string; fetched_at: string } | undefined;
        if (!head) return empty('所选月份没有逐节考勤快照；请在同步中心同步该月「个性化逐节考勤」');
        const counts = renewalDb
          .prepare(
            `
          SELECT COUNT(*) AS rows, COALESCE(SUM(CASE WHEN charged = 1 THEN 1 ELSE 0 END), 0) AS charged_rows
          FROM renewal_personal_attendance
          WHERE owner_id = ? AND stat_month = ? AND snapshot_dt = ? AND fetched_at = ?
        `,
          )
          .get(userId, month, head.snapshot_dt, head.fetched_at) as { rows: number; charged_rows: number } | undefined;
        const rows = Number(counts?.rows ?? 0) || 0;
        if (rows === 0) return empty('所选月份的最新逐节考勤快照为空');
        return {
          key,
          label: '教学课次（逐节考勤）',
          source: 'BI',
          status: 'ok',
          rows,
          message: null,
          snapshotDate: head.snapshot_dt,
          chargedRows: Number(counts?.charged_rows ?? 0) || 0,
        };
      } catch {
        return empty('逐节考勤快照暂不可读；请先初始化或同步该月个性化逐节考勤');
      }
    }
    if (key === 'teacher_income') {
      const rows = numberValue(
        "SELECT COUNT(*) FROM renewal_teacher_income WHERE owner_id = ? AND period_kind = 'month' AND stat_month = ?",
        [userId, month],
      );
      return {
        key,
        label: '教师营收（实时）',
        source: 'BI',
        status: rows > 0 ? 'ok' : 'missing',
        rows,
        message: rows > 0 ? null : '所选月份没有教师营收月汇总；自动同步会同时抓月汇总和逐日明细',
      };
    }
    const def = DETAIL_SOURCES[key];
    if (!def && key !== 'report')
      return { key, label: key, source: '未知', status: 'missing', rows: 0, message: '未定义的就绪数据源' };
    const rows =
      key === 'report'
        ? numberValue('SELECT COUNT(*) FROM renewal_report WHERE uploaded_by = ? AND stat_month = ?', [userId, month])
        : detailRows(key, month, userId);
    return {
      key,
      label: key === 'report' ? '续费统计批次' : def!.label,
      source: key === 'report' ? '批次' : def!.source,
      status: rows > 0 ? 'ok' : 'missing',
      rows,
      message: rows > 0 ? null : '所选账号与月份没有数据',
    };
  };
  const board = (id: string, label: string, keys: string[]): BoardReadiness => {
    const required = keys.map((key) => (key.startsWith('metric:') ? metricAsset(key.slice(7)) : tableAsset(key)));
    const failed = required.some((a) => a.status === 'failed');
    const ok = required.filter((a) => a.status === 'ok').length;
    return {
      id,
      label,
      state: failed ? 'failed' : ok === required.length ? 'ready' : ok > 0 ? 'partial' : 'missing',
      required,
      missing: required.filter((a) => a.status !== 'ok').map((a) => a.label),
    };
  };
  const boards: BoardReadiness[] = [
    board('student_rate', '续费分析 · 续生率', ['report', 'student_detail']),
    board('subject_rate', '续费分析 · 续科率', ['report', 'subject_detail']),
    board('cashflow', '续费分析 · 现金流 / 学管业绩', ['report', 'live_perf']),
    board('deposit', '续费分析 · 预存券', ['report', 'deposit_coupon']),
    board('operations', '经营看板 · 课时 / 排课 / 经营总览', [
      'report',
      'live_perf',
      'subject_detail',
      'lesson_session',
      'month_consume',
    ]),
    board('operating_income', '经营看板 · 营业收入（财务）', ['metric:rptXhIncomeCampusMon']),
    board('teacher_income', '经营看板 · 教师 / 科组营收', ['teacher_income']),
    board(
      'service3s',
      '教学服务 3S · 全部指标',
      metrics.map((m) => 'metric:' + m.code),
    ),
  ];
  return { month, metrics, boards, generatedAt: new Date().toISOString() };
}
