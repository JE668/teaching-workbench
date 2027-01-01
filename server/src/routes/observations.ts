import { Router, Response } from 'express';
import { db } from '../config/database.js';
import { AuthenticatedRequest, OverallGrade } from '../types/index.js';
import { validateBody } from '../utils/validation.js';
import { observationCreateSchema, observationUpdateSchema } from '../utils/schemas.js';
import {
  mapObservation,
  mapObservations,
  normalizeLessonType,
  normalizeOverallGrade,
  numOrNull,
  LESSON_TYPE_LABELS,
} from '../utils/mappers.js';
import {
  runObservationGeneration,
  runObservationStream,
  parseSuggestedGrade,
  describeAiError,
  type ObservationReportParams,
} from '../services/observation.js';
import { parseObservationReport, buildObservationDocx, buildDocxFilename } from '../utils/observationDocx.js';
import { buildObservationDocxV2 } from '../utils/observationDocxV2.js';
import { formatObservedAt } from '../utils/observationDocx.js';
import { normalizeObservationV2Items, parseObservationReportV2, totalScore } from '../shared/observationV2.js';
import { readPreferences } from '../services/preferences.js';
import { log } from '../utils/logger.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { recordChangeEvent } from '../services/content/references.js';
import { errMsg } from '../utils/error.js';

const router = Router();

/** 列表默认分页大小 */
const DEFAULT_PAGE_SIZE = 20;
/** 列表单页上限：一次返回太多既慢又费内存 */
const MAX_PAGE_SIZE = 100;

/** observations 表完整行结构（SELECT * 返回的形状） */
interface ObservationRow {
  id: number;
  user_id: number;
  teacher_id: number | null;
  topic: string;
  lesson_type: string | null;
  observed_at: string | null;
  grade: string | null;
  subject: string | null;
  level: string | null;
  student_name: string | null;
  class_notes: string | null;
  report: string | null;
  report_at: string | null;
  overall_grade: string | null;
  status: string;
  teacher_reply: string | null;
  created_at: string;
  updated_at: string;
  course_id: number | null;
  // v2 表字段（老库由 ensureColumn 补列，值可能为 null/undefined）
  form_version: string | null;
  campus: string | null;
  subject_group: string | null;
  score_json: string | null;
  total_score: number | null;
}

/** fetchWithTeacher 返回行：observations.* + teacher_name（LEFT JOIN 可能为 NULL） */
interface ObservationWithTeacherRow extends ObservationRow {
  teacher_name: string | null;
}

/** /teacher-stats 聚合行 */
interface TeacherStatsRow {
  teacher_id: number;
  teacher_name: string;
  subject: string | null;
  obs_count: number;
  last_observed: string | null;
  g_excellent: number;
  g_good: number;
  g_pass: number;
  g_needs: number;
  g_ungraded: number;
}

/** /reply-loop 聚合行 */
interface ReplyLoopRow {
  pending: number;
  awaiting: number;
  replied: number;
  total: number;
}

/** /coverage 聚合行 */
interface CoverageRow {
  teacher_id: number;
  teacher_name: string;
  subject: string | null;
  window_count: number;
  last_observed: string | null;
}

/** 把库里存的等级串安全收窄为 OverallGrade；非法值回落 null */
function toGrade(v: string | null | undefined): OverallGrade | null {
  return v === 'excellent' || v === 'good' || v === 'pass' || v === 'needs_work' ? v : null;
}

const STATUS_VALUES = new Set(['draft', 'sent', 'archived']);

/** 手工保存评课报告的长度上限（和生成时的 max_tokens 同量级，防误贴大段无关文本） */
const MAX_REPORT_LEN = 12000;

function fetchWithTeacher(userId: number, id: number): ObservationWithTeacherRow | undefined {
  return db
    .prepare(
      `SELECT o.*, t.name AS teacher_name
         FROM observations o
         LEFT JOIN teachers t ON t.id = o.teacher_id
         WHERE o.id = ? AND o.user_id = ?`,
    )
    .get(id, userId) as ObservationWithTeacherRow | undefined;
}

/** 校验 teacherId 归属当前用户（不传/传 null 视为"未关联老师"） */
function ownedTeacherId(userId: number, raw: any): number | null {
  if (raw == null) return null;
  const id = parseInt(raw, 10);
  if (!Number.isFinite(id)) return null;
  const row = db.prepare('SELECT id FROM teachers WHERE id = ? AND user_id = ?').get(id, userId);
  return row ? id : null;
}

/**
 * 北京日历日 → 'YYYY-MM-DD'。
 *
 * 库里存的是 datetime('now','+8 hours')，所以取「今天」也必须落在东八区。
 * 容器和 CI 的时区是 UTC，直接读本地日期会在北京 00:00–08:00 取到前一天，
 * 覆盖率时间窗就整体错开一天。先挪到东八区，再用 UTC 取值读，避免本地时区干扰。
 */
function toDateStr(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const b = new Date(d.getTime() + 8 * 3_600_000);
  return b.getUTCFullYear() + '-' + p(b.getUTCMonth() + 1) + '-' + p(b.getUTCDate());
}

/** 覆盖率时间窗天数：默认 90 天，上限 10 年，非法值回退默认 */
function clampCoverageDays(raw: unknown): number {
  const n = parseInt(String(raw ?? '90'), 10);
  if (!Number.isFinite(n) || n <= 0) return 90;
  return Math.min(3650, n);
}

function readFields(body: any, userId: number): Record<string, any> {
  const str = (v: any, max?: number) => {
    const s = v != null ? String(v).trim() : '';
    return s ? (max && s.length > max ? s.slice(0, max) : s) : s;
  };
  return {
    teacherId: ownedTeacherId(userId, body?.teacherId),
    topic: str(body?.topic, 60) || '',
    // 关联的目录课时。body 里没带这个键时返回 undefined（让 PUT 保留原值），
    // 带了但非法（0 / 负数 / 小数 / 非数字 / 空串）才落 null = 解绑
    courseId: body?.courseId === undefined ? undefined : numOrNull(body?.courseId),
    lessonType: normalizeLessonType(body?.lessonType),
    observedAt: body?.observedAt ? str(body.observedAt, 32) : null,
    grade: str(body?.grade, 30) || null,
    subject: str(body?.subject, 30) || null,
    level: str(body?.level, 30) || null,
    studentName: str(body?.studentName, 30) || null,
    classNotes: body?.classNotes != null ? String(body.classNotes) : '',
    overallGrade: normalizeOverallGrade(body?.overallGrade),
    status: STATUS_VALUES.has(body?.status) ? String(body.status) : 'draft',
    teacherReply: body?.teacherReply != null ? String(body.teacherReply) : '',
    // v2 表字段。formVersion 不传 → undefined（PUT 保留原值，POST 落默认 v1）
    formVersion: body?.formVersion === 'v2' ? 'v2' : body?.formVersion === 'v1' ? 'v1' : undefined,
    campus: body?.campus !== undefined ? str(body.campus, 60) || null : undefined,
    subjectGroup: body?.subjectGroup !== undefined ? str(body.subjectGroup, 60) || null : undefined,
    // 得分结构：优先 scoreItems，兼容旧名 scores。不传 → undefined（保留原值）
    scoreItems:
      body?.scoreItems !== undefined || body?.scores !== undefined
        ? normalizeObservationV2Items(body?.scoreItems !== undefined ? body.scoreItems : body.scores)
        : undefined,
  };
}

/**
 * 得分结构 → 库里那两列（score_json 存 JSON、total_score 存相加结果）。
 * 一个分都没打时 total_score 落 null 而不是 0：v1 记录和"还没打分"的 v2 记录
 * 都不该出现在"总分 0 分"这种看起来像"评了 0 分"的统计里。
 */
function scoreColumns(items: ReturnType<typeof normalizeObservationV2Items>) {
  const any = items.some((it) => typeof it.score === 'number');
  return { score_json: JSON.stringify(items), total_score: any ? totalScore(items) : null };
}

/** 列出（支持按 老师/课型/科目/状态/时间 过滤） */
router.get('/', (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const clauses: string[] = ['o.user_id = ?'];
    const params: any[] = [userId];

    const qTeacher = req.query.teacherId != null ? parseInt(String(req.query.teacherId), 10) : NaN;
    if (Number.isFinite(qTeacher)) {
      clauses.push('o.teacher_id = ?');
      params.push(qTeacher);
    }
    if (typeof req.query.lessonType === 'string' && req.query.lessonType) {
      clauses.push('o.lesson_type = ?');
      params.push(normalizeLessonType(req.query.lessonType));
    }
    if (typeof req.query.status === 'string' && STATUS_VALUES.has(req.query.status)) {
      clauses.push('o.status = ?');
      params.push(req.query.status);
    }
    if (typeof req.query.subject === 'string' && req.query.subject) {
      clauses.push('o.subject = ?');
      params.push(req.query.subject);
    }
    // 表版本过滤：v2 列表只看 v2，v1 列表不该混进新版记录（反之亦然）
    if (req.query.formVersion === 'v1' || req.query.formVersion === 'v2') {
      clauses.push("COALESCE(o.form_version, 'v1') = ?");
      params.push(req.query.formVersion);
    }
    if (typeof req.query.from === 'string' && req.query.from) {
      // 不套 date()：observed_at 存的是 YYYY-MM-DD 字面量（用户手填日期），
      // 直接比较字符串就能命中索引；套函数会让 (user_id, observed_at) 索引失效，
      // 变成每次列表请求都全表扫。
      clauses.push('o.observed_at >= ?');
      params.push(req.query.from);
    }
    if (typeof req.query.to === 'string' && req.query.to) {
      // 用「小于次日」表达 <= 当天，兼容历史上存成 datetime 的脏数据，且仍是范围条件
      clauses.push("o.observed_at < date(?, '+1 day')");
      params.push(req.query.to);
    }

    const where = clauses.join(' AND ');

    // 分页：不传 page/pageSize 时仍是第 1 页（默认 20 条），
    // 老调用方拿不到全量也不会崩 —— 但前端必须配合「加载更多」。
    // 上限 100：一次返回太多会让手机端首屏解析变慢，也让服务端内存峰值随行数线性涨。
    const p = Math.max(1, parseInt(String(req.query.page ?? ''), 10) || 1);
    const ps = Math.min(
      MAX_PAGE_SIZE,
      Math.max(1, parseInt(String(req.query.pageSize ?? ''), 10) || DEFAULT_PAGE_SIZE),
    );
    const offset = (p - 1) * ps;

    const total = (
      db.prepare(`SELECT COUNT(*) AS n FROM observations o WHERE ${where}`).get(...params) as { n: number }
    ).n;
    const totalPages = Math.max(1, Math.ceil(total / ps));

    const rows = db
      .prepare(
        `SELECT o.*, t.name AS teacher_name
           FROM observations o
           LEFT JOIN teachers t ON t.id = o.teacher_id
          WHERE ${where}
          ORDER BY o.observed_at DESC, o.id DESC
          LIMIT ? OFFSET ?`,
      )
      .all(...params, ps, offset) as ObservationWithTeacherRow[];

    res.json({
      observations: mapObservations(rows),
      pagination: { page: p, pageSize: ps, total, totalPages },
    });
  } catch (error: unknown) {
    res.status(500).json({ error: '获取听评课列表失败', message: errMsg(error) });
  }
});

/** 新建一条听评课记录 */
router.post('/', validateBody(observationCreateSchema), (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const f = readFields(req.body, userId);
    if (!f.topic) return res.status(400).json({ error: '请填写课题' });

    const sc = scoreColumns(f.scoreItems || normalizeObservationV2Items([]));

    const result = db
      .prepare(
        `INSERT INTO observations
         (user_id, teacher_id, topic, course_id, lesson_type, observed_at, grade, subject, level,
          student_name, class_notes, overall_grade, status, teacher_reply,
          form_version, campus, subject_group, score_json, total_score)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        userId,
        f.teacherId,
        f.topic,
        f.courseId,
        f.lessonType,
        f.observedAt,
        f.grade,
        f.subject,
        f.level,
        f.studentName,
        f.classNotes,
        f.overallGrade,
        f.status,
        f.teacherReply,
        f.formVersion || 'v1',
        f.campus ?? null,
        f.subjectGroup ?? null,
        sc.score_json,
        sc.total_score,
      );

    recordChangeEvent('observation', Number(result.lastInsertRowid), ['created'], 1, req.userId!);

    const row = fetchWithTeacher(userId, result.lastInsertRowid as number);
    res.json({ observation: mapObservation(row, row?.teacher_name ?? null) });
  } catch (error: unknown) {
    res.status(500).json({ error: '创建听评课记录失败', message: errMsg(error) });
  }
});

/** 按被听课老师做统计（听课次数 / 等级分布 / 最近听课）；支持 老师 / 时间窗 过滤；须在 /:id 之前注册 */
router.get('/teacher-stats', (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.userId!;

    // 听课记录维度的过滤（时间窗）必须写在 JOIN 的 ON 上：
    // 写在 WHERE 会连带把没有任何记录的老师一起过滤掉。
    const joinClauses: string[] = ['o.teacher_id = t.id', 'o.user_id = ?'];
    const joinParams: any[] = [userId];
    if (typeof req.query.from === 'string' && req.query.from) {
      joinClauses.push('date(o.observed_at) >= date(?)');
      joinParams.push(req.query.from);
    }
    if (typeof req.query.to === 'string' && req.query.to) {
      joinClauses.push('date(o.observed_at) <= date(?)');
      joinParams.push(req.query.to);
    }
    const hasTimeFilter = joinClauses.length > 2;

    // 老师维度的过滤（只看某一位老师）
    let whereClause = 't.user_id = ?';
    const whereParams: any[] = [userId];
    const qTeacher = req.query.teacherId != null ? parseInt(String(req.query.teacherId), 10) : NaN;
    if (Number.isFinite(qTeacher)) {
      whereClause += ' AND t.id = ?';
      whereParams.push(qTeacher);
    }

    // 有时间窗时只保留确实听过课的老师，避免满屏零行
    const having = hasTimeFilter ? 'HAVING COUNT(o.id) > 0' : '';

    const rows = db
      .prepare(
        `SELECT t.id AS teacher_id, t.name AS teacher_name, t.subject AS subject,
          COUNT(o.id) AS obs_count,
          MAX(o.observed_at) AS last_observed,
          COALESCE(SUM(CASE WHEN o.overall_grade = 'excellent' THEN 1 ELSE 0 END),0) AS g_excellent,
          COALESCE(SUM(CASE WHEN o.overall_grade = 'good' THEN 1 ELSE 0 END),0) AS g_good,
          COALESCE(SUM(CASE WHEN o.overall_grade = 'pass' THEN 1 ELSE 0 END),0) AS g_pass,
          COALESCE(SUM(CASE WHEN o.overall_grade = 'needs_work' THEN 1 ELSE 0 END),0) AS g_needs,
          COALESCE(SUM(CASE WHEN o.overall_grade IS NULL THEN 1 ELSE 0 END),0) AS g_ungraded
         FROM teachers t
         LEFT JOIN observations o ON ${joinClauses.join(' AND ')}
         WHERE ${whereClause}
         GROUP BY t.id
         ${having}
         ORDER BY last_observed IS NULL, last_observed DESC, obs_count DESC`,
      )
      .all(...joinParams, ...whereParams) as TeacherStatsRow[];

    const teachers = rows.map((r) => ({
      teacherId: r.teacher_id,
      teacherName: r.teacher_name,
      subject: r.subject ?? null,
      obsCount: Number(r.obs_count || 0),
      lastObservedAt: r.last_observed || null,
      grades: {
        excellent: Number(r.g_excellent || 0),
        good: Number(r.g_good || 0),
        pass: Number(r.g_pass || 0),
        needs_work: Number(r.g_needs || 0),
        ungraded: Number(r.g_ungraded || 0),
      },
    }));
    res.json({ teachers });
  } catch (error: unknown) {
    res.status(500).json({ error: '获取老师统计失败', message: errMsg(error) });
  }
});

/** 回复闭环待办汇总（列表页角标 / 看板概览用）；须在 /:id 之前注册 */
router.get('/reply-metrics', (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const row = db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN status = 'draft' AND (teacher_reply IS NULL OR teacher_reply = '') THEN 1 ELSE 0 END),0) AS pending,
           COALESCE(SUM(CASE WHEN status <> 'draft' AND (teacher_reply IS NULL OR teacher_reply = '') THEN 1 ELSE 0 END),0) AS awaiting,
           COALESCE(SUM(CASE WHEN teacher_reply IS NOT NULL AND teacher_reply <> '' THEN 1 ELSE 0 END),0) AS replied,
           COUNT(*) AS total
          FROM observations
         WHERE user_id = ?`,
      )
      .get(userId) as ReplyLoopRow | undefined;

    res.json({
      pending: Number(row?.pending || 0),
      awaiting: Number(row?.awaiting || 0),
      replied: Number(row?.replied || 0),
      total: Number(row?.total || 0),
    });
  } catch (error: unknown) {
    res.status(500).json({ error: '获取回复闭环统计失败', message: errMsg(error) });
  }
});

/**
 * 听课覆盖率：时间窗内有多少老师至少被听过 1 节课。
 *
 * 与 /teacher-stats 的区别：老师统计在有时间窗时会用 HAVING 剔除零行，
 * 而覆盖率恰恰要**看见**那些窗口内一次都没被听过的老师 —— 这才是管理者关心的信号。
 * 须在 /:id 之前注册，否则会被当成 id 吃掉。
 */
router.get('/coverage', (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const days = clampCoverageDays(req.query.days);

    const to = toDateStr(new Date());
    const from = toDateStr(new Date(Date.now() - (days - 1) * 86_400_000));

    const rows = db
      .prepare(
        `SELECT t.id AS teacher_id, t.name AS teacher_name, t.subject AS subject,
          COUNT(CASE WHEN date(o.observed_at) >= date(?) AND date(o.observed_at) <= date(?) THEN 1 END) AS window_count,
          MAX(o.observed_at) AS last_observed
         FROM teachers t
         LEFT JOIN observations o ON o.teacher_id = t.id AND o.user_id = ?
         WHERE t.user_id = ?
         GROUP BY t.id`,
      )
      .all(from, to, userId, userId) as CoverageRow[];

    // 「几天没听过课」按北京日历日算，不能拿 UTC 毫秒做差：
    // observed_at 是用户填的日期串，Date.now() 是 UTC 时刻，两者直接相减
    // 在 UTC 环境（CI）和东八区（本机）会差出整整 1 天。
    // 把今天也换算成北京时间再取日期，两边都是 UTC 零点，差值就是整天数。
    const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
    const all = rows.map((r) => {
      const windowCount = Number(r.window_count || 0);
      const last = r.last_observed || null;
      const lastDay = last ? String(last).slice(0, 10) : null;
      return {
        teacherId: r.teacher_id,
        teacherName: r.teacher_name,
        subject: r.subject ?? null,
        windowCount,
        lastObservedAt: last,
        daysSince: lastDay ? Math.max(0, Math.round((Date.parse(today) - Date.parse(lastDay)) / 86_400_000)) : null,
      };
    });

    // 听过课的按次数降序；没听过的把「最该被听的」排最前：
    // 从未听过课的最前，其次按「距离上次听课」从久到近
    const observed = all.filter((t) => t.windowCount > 0).sort((a, b) => b.windowCount - a.windowCount);
    const unobserved = all
      .filter((t) => t.windowCount === 0)
      .sort((a, b) => (b.daysSince ?? Infinity) - (a.daysSince ?? Infinity));

    res.json({
      window: { days, from, to },
      totalTeachers: all.length,
      observedCount: observed.length,
      unobservedCount: unobserved.length,
      coverage: all.length > 0 ? observed.length / all.length : 0,
      observed,
      unobserved,
    });
  } catch (error: unknown) {
    res.status(500).json({ error: '获取听课覆盖率失败', message: errMsg(error) });
  }
});

/** 单条详情 */
router.get('/:id', (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const id = parseInt(String(req.params.id), 10);
    const row = fetchWithTeacher(userId, id);
    if (!row) return res.status(404).json({ error: '听评课记录不存在' });
    res.json({ observation: mapObservation(row, row.teacher_name ?? null) });
  } catch (error: unknown) {
    res.status(500).json({ error: '获取听评课记录失败', message: errMsg(error) });
  }
});

/** 更新（编辑字段 / 状态 / 老师回应 / 总体等级） */
router.put('/:id', validateBody(observationUpdateSchema), (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const id = parseInt(String(req.params.id), 10);
    const existing = db.prepare('SELECT * FROM observations WHERE id = ? AND user_id = ?').get(id, userId) as
      ObservationRow | undefined;
    if (!existing) return res.status(404).json({ error: '听评课记录不存在' });

    const f = readFields(req.body, userId);
    const next = {
      teacher_id: f.teacherId ?? existing.teacher_id,
      topic: f.topic || existing.topic,
      // 显式传 courseId（哪怕是 null 表示解绑）才改；没传就保留原值
      course_id: f.courseId !== undefined ? f.courseId : existing.course_id,
      lesson_type: req.body?.lessonType != null ? f.lessonType : existing.lesson_type,
      observed_at: req.body?.observedAt !== undefined ? f.observedAt : existing.observed_at,
      grade: req.body?.grade !== undefined ? f.grade : existing.grade,
      subject: req.body?.subject !== undefined ? f.subject : existing.subject,
      level: req.body?.level !== undefined ? f.level : existing.level,
      student_name: req.body?.studentName !== undefined ? f.studentName : existing.student_name,
      class_notes: req.body?.classNotes !== undefined ? f.classNotes : existing.class_notes,
      overall_grade: req.body?.overallGrade !== undefined ? f.overallGrade : existing.overall_grade,
      status: req.body?.status !== undefined ? f.status : existing.status,
      teacher_reply: req.body?.teacherReply !== undefined ? f.teacherReply : existing.teacher_reply,
      // v2 字段：只有显式传了才改。得分重算 total，没传就整对保留。
      form_version: f.formVersion !== undefined ? f.formVersion : existing.form_version,
      campus: f.campus !== undefined ? f.campus : existing.campus,
      subject_group: f.subjectGroup !== undefined ? f.subjectGroup : existing.subject_group,
      score_json: f.scoreItems !== undefined ? scoreColumns(f.scoreItems).score_json : (existing.score_json ?? '[]'),
      total_score: f.scoreItems !== undefined ? scoreColumns(f.scoreItems).total_score : existing.total_score,
    };

    db.prepare(
      `UPDATE observations SET
        teacher_id = ?, topic = ?, course_id = ?, lesson_type = ?, observed_at = ?,
        grade = ?, subject = ?, level = ?, student_name = ?,
        class_notes = ?, overall_grade = ?, status = ?, teacher_reply = ?,
        form_version = ?, campus = ?, subject_group = ?, score_json = ?, total_score = ?,
        updated_at = datetime('now','+8 hours')
       WHERE id = ? AND user_id = ?`,
    ).run(
      next.teacher_id,
      next.topic,
      next.course_id,
      next.lesson_type,
      next.observed_at,
      next.grade,
      next.subject,
      next.level,
      next.student_name,
      next.class_notes,
      next.overall_grade,
      next.status,
      next.teacher_reply,
      next.form_version,
      next.campus,
      next.subject_group,
      next.score_json,
      next.total_score,
      id,
      userId,
    );

    recordChangeEvent('observation', id, ['updated'], 2, req.userId!);

    const row = fetchWithTeacher(userId, id);
    res.json({ observation: mapObservation(row, row?.teacher_name ?? null) });
  } catch (error: unknown) {
    res.status(500).json({ error: '更新听评课记录失败', message: errMsg(error) });
  }
});

/** 删除 */
router.delete('/:id', (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const id = parseInt(String(req.params.id), 10);
    const result = db.prepare('DELETE FROM observations WHERE id = ? AND user_id = ?').run(id, userId);
    if (result.changes === 0) return res.status(404).json({ error: '听评课记录不存在' });
    recordChangeEvent('observation', id, ['deleted'], 2, req.userId!);
    res.json({ success: true });
  } catch (error: unknown) {
    res.status(500).json({ error: '删除听评课记录失败', message: errMsg(error) });
  }
});

/** 生成（并落库）评课报告 */
router.post('/:id/report', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const id = parseInt(String(req.params.id), 10);
    const row = fetchWithTeacher(userId, id);
    if (!row) return res.status(404).json({ error: '听评课记录不存在' });

    // 生成前用户已选定的等级优先；其次保留库里已有值；都没有才用 AI 建议预填。
    const chosenGrade = normalizeOverallGrade(req.body?.overallGrade);
    const report = await runObservationGeneration(req.userId!, {
      teacherName: row.teacher_name || (row.teacher_id ? '老师' : '被听课老师'),
      topic: row.topic || '',
      lessonTypeLabel: LESSON_TYPE_LABELS[normalizeLessonType(row.lesson_type)] || '其他',
      observedAt: row.observed_at,
      grade: row.grade,
      subject: row.subject,
      level: row.level,
      studentName: row.student_name,
      classNotes: row.class_notes || '',
      overallGrade: chosenGrade ?? toGrade(row.overall_grade),
      formVersion: row.form_version === 'v2' ? 'v2' : 'v1',
      campus: row.campus,
      subjectGroup: row.subject_group,
    });

    const suggested = parseSuggestedGrade(report);
    const gradeToStore = chosenGrade ?? row.overall_grade ?? suggested;

    // v2：AI 生成的是「8 板块得分 + 两块长文本」，同时把结构化得分落进 score_json，
    // 页面才能直接显示分数格（只存正文的话，用户每次生成完都得手动把分数敲回表格）
    const v2 = row.form_version === 'v2' ? parseObservationReportV2(report) : null;
    if (v2) {
      const sc = scoreColumns(normalizeObservationV2Items(v2.items));
      db.prepare(
        `UPDATE observations SET report = ?, report_at = datetime('now','+8 hours'),
          overall_grade = COALESCE(overall_grade, ?),
          score_json = ?, total_score = ?,
          updated_at = datetime('now','+8 hours')
         WHERE id = ? AND user_id = ?`,
      ).run(report, suggested, sc.score_json, sc.total_score, id, userId);
    } else {
      db.prepare(
        `UPDATE observations SET report = ?, report_at = datetime('now','+8 hours'),
          overall_grade = COALESCE(overall_grade, ?),
          updated_at = datetime('now','+8 hours')
         WHERE id = ? AND user_id = ?`,
      ).run(report, suggested, id, userId);
    }

    res.json({ report, suggestedGrade: suggested, overallGrade: gradeToStore });
  } catch (error: unknown) {
    const { httpStatus, message } = describeAiError(error);
    log.error({ httpStatus, error: message }, '评课生成失败');
    res.status(httpStatus).json({ error: message });
  }
});

/** SSE 流式生成评课报告（边生成边下发；结束时落库） */
router.post(
  '/:id/report/stream',
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.userId!;
    const id = parseInt(String(req.params.id), 10);
    const row = fetchWithTeacher(userId, id);
    if (!row) return res.status(404).json({ error: '听评课记录不存在' });

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let clientGone = false;
    res.on('close', () => {
      if (!res.writableEnded) clientGone = true;
    });
    const send = (event: string, data: any) => {
      if (clientGone || res.writableEnded) return;
      try {
        res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n');
      } catch {
        clientGone = true;
      }
    };

    try {
      // 生成前用户已选定的等级优先（AI 据此调整整份评课的内容口径）。
      const chosenGrade = normalizeOverallGrade(req.body?.overallGrade);
      const params: ObservationReportParams = {
        teacherName: row.teacher_name || (row.teacher_id ? '老师' : '被听课老师'),
        topic: row.topic || '',
        lessonTypeLabel: LESSON_TYPE_LABELS[normalizeLessonType(row.lesson_type)] || '其他',
        observedAt: row.observed_at,
        grade: row.grade,
        subject: row.subject,
        level: row.level,
        studentName: row.student_name,
        classNotes: row.class_notes || '',
        overallGrade: chosenGrade ?? toGrade(row.overall_grade),
        formVersion: row.form_version === 'v2' ? 'v2' : 'v1',
        campus: row.campus,
        subjectGroup: row.subject_group,
      };

      let full = '';
      for await (const delta of runObservationStream(req.userId!, params)) {
        if (clientGone) break;
        full += delta;
        send('delta', { text: delta });
      }

      const report = full.trim();
      const suggested = parseSuggestedGrade(report);
      const gradeToStore = chosenGrade ?? row.overall_grade ?? suggested;

      // v2：流式生成同样是「8 板块打分」，结构化得分一并落库（理由同上一条路由）
      const v2 = row.form_version === 'v2' ? parseObservationReportV2(report) : null;
      if (v2) {
        const sc = scoreColumns(normalizeObservationV2Items(v2.items));
        db.prepare(
          `UPDATE observations SET report = ?, report_at = datetime('now','+8 hours'),
          overall_grade = COALESCE(overall_grade, ?),
          score_json = ?, total_score = ?,
          updated_at = datetime('now','+8 hours')
         WHERE id = ? AND user_id = ?`,
        ).run(report, suggested, sc.score_json, sc.total_score, id, userId);
        send('done', {
          report,
          suggestedGrade: suggested,
          overallGrade: gradeToStore,
          scoreItems: normalizeObservationV2Items(v2.items),
          totalScore: sc.total_score,
        });
      } else {
        db.prepare(
          `UPDATE observations SET report = ?, report_at = datetime('now','+8 hours'),
          overall_grade = COALESCE(overall_grade, ?),
          updated_at = datetime('now','+8 hours')
         WHERE id = ? AND user_id = ?`,
        ).run(report, suggested, id, userId);
        send('done', { report, suggestedGrade: suggested, overallGrade: gradeToStore });
      }
    } catch (error: unknown) {
      const { message } = describeAiError(error);
      log.error({ error: message }, '评课流式生成失败');
      send('error', { error: message });
    } finally {
      if (!res.writableEnded) res.end();
    }
  }),
);

/** 手工编辑后保存评课报告。
 *
 * AI 生成 → 人工改字 → 再导出 Word 时，导出的是改过的这份：
 * 这里只更新报告正文，不动 report_at（它仍记录 AI 生成的那一刻）。
 */
router.patch('/:id/report', (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const id = parseInt(String(req.params.id), 10);
    if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ error: '听评课记录 ID 无效' });

    const existing = db.prepare('SELECT id FROM observations WHERE id = ? AND user_id = ?').get(id, userId) as
      { id: number } | undefined;
    if (!existing) return res.status(404).json({ error: '听评课记录不存在' });

    const report = typeof req.body?.report === 'string' ? req.body.report : '';
    if (!report.trim()) return res.status(400).json({ error: '评课报告不能为空' });
    if (report.length > MAX_REPORT_LEN) return res.status(400).json({ error: '评课报告过长，请精简后再保存' });

    db.prepare('UPDATE observations SET report = ? WHERE id = ? AND user_id = ?').run(report.trim(), id, userId);
    res.json({ report: report.trim() });
  } catch (error: unknown) {
    res.status(500).json({ error: '保存评课报告失败', message: errMsg(error) });
  }
});

/** 导出已填写的 Word（.docx）：套用用户模板，把报告填进对应格子，供直接报送 */
router.get('/:id/docx', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const id = parseInt(String(req.params.id), 10);
    const row = fetchWithTeacher(userId, id);
    if (!row) return res.status(404).json({ error: '听评课记录不存在' });

    // ===== v2 表：8 板块打分 + 两块纵向合并大格，走另一套模板 =====
    if (row.form_version === 'v2') {
      const items = normalizeObservationV2Items(row.score_json);
      const parsedV2 = parseObservationReportV2(row.report || '');
      const hasScore = items.some((it) => typeof it.score === 'number');
      // 分数以结构化的 score_json 为准（它才是页面上填的那份），正文只取两块长文本。
      // score_json 一个分都没有时才回落到正文解析 —— 兼容早期只写了正文的记录。
      const scores = hasScore ? items.map((it) => it.score) : parsedV2.items.map((it) => it.score);
      if (!scores.some((s) => typeof s === 'number') && !parsedV2.highlight && !parsedV2.optimize) {
        return res.status(400).json({ error: '尚未填写评分与评语，无法导出 Word' });
      }

      // 表头「听课人和听课时间：」：听课人优先用设置里的签名，没填回落登录用户名
      const pref = readPreferences(userId);
      const me = db.prepare('SELECT username FROM users WHERE id = ?').get(userId) as { username: string } | undefined;
      const observerName = (pref.signature || me?.username || '').trim();
      const observerTime = [observerName, formatObservedAt(row.observed_at || '')]
        .filter((s) => s && s.length > 0)
        .join(' ');

      const buf = await buildObservationDocxV2({
        campus: row.campus || process.env.CAMPUS_NAME || '默认校区',
        teacher: row.teacher_name || '',
        subject: row.subject || '',
        type: LESSON_TYPE_LABELS[normalizeLessonType(row.lesson_type)] || '其他',
        group: row.subject_group || '',
        student: row.student_name || '',
        topic: row.topic || '',
        observerTime,
        scores,
        highlight: parsedV2.highlight,
        optimize: parsedV2.optimize,
        // 签名格写被听课老师姓名（用户指定：老师在这张纸上签字确认自己被听过）
        signature: row.teacher_name || '',
      });

      const fnameV2 = encodeURIComponent(buildDocxFilename(row.observed_at || '', row.teacher_name || ''));
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${fnameV2}`);
      return res.send(buf);
    }

    if (!row.report) return res.status(400).json({ error: '尚未生成评课报告，无法导出 Word' });

    // 评课人签名：优先用「设置」里填的签名，没填则回落登录用户名
    const pref = readPreferences(userId);
    const me = db.prepare('SELECT username FROM users WHERE id = ?').get(userId) as { username: string } | undefined;
    const signature = (pref.signature || (me?.username ? String(me.username) : '')).trim();

    const parsed = parseObservationReport(row.report);
    // 等级：优先用户手选，其次 AI 建议 —— 只传代码，模板按代码勾选对应括号
    const gradeCode = row.overall_grade || parseSuggestedGrade(row.report) || '';

    const buf = await buildObservationDocx({
      teacher: row.teacher_name || '',
      time: row.observed_at || '',
      topic: row.topic,
      type: LESSON_TYPE_LABELS[normalizeLessonType(row.lesson_type)] || '其他',
      evals: parsed.items,
      highlight: parsed.highlight,
      optimize: parsed.optimize,
      suggest: parsed.suggest,
      grade: gradeCode,
      signature,
    });

    // 文件名用**被听课老师**（不是上面的评课人签名）：星火个性化教学听评课表 10.17 李老师.docx
    const fname = encodeURIComponent(buildDocxFilename(row.observed_at || '', row.teacher_name || ''));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${fname}`);
    res.send(buf);
  } catch (error: unknown) {
    log.error({ error: errMsg(error) }, '导出听评课 Word 失败');
    res.status(500).json({ error: '导出 Word 失败', message: errMsg(error) });
  }
});

export default router;
