import { Router, Response } from 'express';
import crypto from 'crypto';
import { db } from '../config/database.js';
import { FollowUpCreate, AuthenticatedRequest } from '../types/index.js';
import {
  mapFollowUp,
  parseImages,
  normalizeSessionCount,
  normalizeCourseType,
  normalizeFollowUpModules,
  serializeFollowUpModules,
} from '../utils/mappers.js';
import { countWords } from '../services/ai/index.js';
import { commitImages } from '../services/imageLifecycle.js';
import { validateBody } from '../utils/validation.js';
import { followUpCreateSchema, followUpUpdateSchema } from '../utils/schemas.js';
import { recordChangeEvent } from '../services/content/references.js';
import { errMsg } from '../utils/error.js';

/**
 * 写操作路由：创建（1对1 + 小组课）/ 更新 / 删除。
 */
/** students 表精简投影：批量校验学生归属用 */
interface StudentIdRow {
  id: number;
  name: string;
}

/** followups 表完整行结构（SELECT * 返回的形状；表没有 term 列） */
interface FollowUpRow {
  id: number;
  user_id: number;
  student_id: number | null;
  student_name: string;
  grade: string;
  subject: string;
  topic: string;
  performance: string;
  mastery: string;
  session_count: number;
  course_type: string;
  module: string;
  modules: string;
  images: string;
  content: string;
  word_count: number;
  batch_id: string | null;
  created_at: string;
  updated_at: string;
}

const router = Router();

/**
 * 把该用户所有「同名且尚未关联学生」的历史回访补挂到指定学生档案。
 *
 * 场景：老师之前直接手输姓名保存，记录没进任何档案；
 * 现在这个学生正式建档了，历史记录应当自动归位。
 */
function backfillFollowUps(userId: number, studentId: number, studentName: string): number {
  const result = db
    .prepare('UPDATE followups SET student_id = ? WHERE user_id = ? AND student_name = ? AND student_id IS NULL')
    .run(studentId, userId, studentName);
  return result.changes;
}

// 保存回访记录（图片 + AI内容一并归档到学生档案）
router.post('/', validateBody(followUpCreateSchema), (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const { studentId, studentName, grade, subject, topic, performance, mastery, images, content } =
      req.body as FollowUpCreate;
    const sessionCount = normalizeSessionCount(req.body.sessionCount);
    const courseType = normalizeCourseType(req.body.courseType);
    // 覆盖的板块：多选。列里存 JSON 数组串，老数据是单值串，读取侧都兼容。
    const modules = normalizeFollowUpModules(req.body.modules ?? req.body.module);
    const module = serializeFollowUpModules(modules);

    // 小组课不需要 studentName；1对1 必须提供
    if (!grade || !subject || !topic || !performance || !mastery || !content) {
      return res.status(400).json({ error: '年级、学科、课程主题、课堂表现、掌握程度、回访内容均为必填项' });
    }

    const wordCount = countWords(content);
    // 【提交图片】把暂存图挪到正式归档（按账户名分目录）。
    // 未保存的回访不会留下正式文件 —— "只保留已保存回访的图片"的关键一步。
    const committedImages = commitImages(userId, images || []);
    const imagesJson = JSON.stringify(committedImages);

    const insert = db.prepare(
      `INSERT INTO followups (user_id, student_id, student_name, grade, subject, topic, performance, mastery, session_count, course_type, module, images, content, word_count, batch_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    // ============ 小组课：为每个选中的学生各存一条相同内容 ============
    if (courseType === 'group') {
      const rawIds = Array.isArray(req.body.studentIds) ? req.body.studentIds : [];
      const ids = [...new Set(rawIds.map((v: any) => parseInt(v, 10)).filter((n: number) => Number.isFinite(n)))];

      if (ids.length === 0) {
        return res.status(400).json({ error: '小组课请至少选择一名学生' });
      }

      const placeholders = ids.map(() => '?').join(',');
      const students = db
        .prepare('SELECT id, name FROM students WHERE user_id = ? AND id IN (' + placeholders + ')')
        .all(userId, ...ids) as StudentIdRow[];

      if (students.length !== ids.length) {
        return res.status(400).json({ error: '有学生不存在或无权访问' });
      }

      // 整批共享一个 batch_id，编辑时可同步更新整批
      const batchId = crypto.randomUUID();
      const run = db.transaction((rows: any[]) => {
        const newIds: number[] = [];
        for (const s of rows) {
          const r = insert.run(
            userId,
            s.id,
            s.name,
            grade,
            subject,
            topic,
            performance,
            mastery,
            sessionCount,
            'group',
            module,
            imagesJson,
            content,
            wordCount,
            batchId,
          );
          newIds.push(Number(r.lastInsertRowid));
        }
        return newIds;
      });

      const newIds = run(students);
      // 顺带把各学生名下未关联的历史记录归位
      let backfilled = 0;
      for (const s of students) backfilled += backfillFollowUps(userId, s.id, s.name);

      const followups = newIds.map((id) => mapFollowUp(db.prepare('SELECT * FROM followups WHERE id = ?').get(id)));

      return res.json({
        followup: followups[0],
        followups,
        created: followups.length,
        backfilled,
        batchId,
      });
    }

    // ============ 1对1 ============
    if (!studentName) {
      return res.status(400).json({ error: '请填写学生姓名' });
    }

    let linkedStudentId: number | null = null;
    let createdStudent = false;
    let backfilled = 0;

    if (studentId) {
      // 显式指定的学生：校验归属，避免越权写入他人档案
      const owned = db.prepare('SELECT id FROM students WHERE id = ? AND user_id = ?').get(studentId, userId) as
        { id: number } | undefined;
      if (!owned) {
        return res.status(400).json({ error: '关联的学生不存在或无权访问' });
      }
      linkedStudentId = owned.id;
    } else {
      // 未选学生但填了姓名：先匹配学生库，没有则建档
      const matched = db
        .prepare('SELECT id FROM students WHERE user_id = ? AND name = ? ORDER BY id LIMIT 1')
        .get(userId, studentName) as { id: number } | undefined;

      if (matched) {
        linkedStudentId = matched.id;
      } else {
        const r = db
          .prepare('INSERT INTO students (user_id, name, grade, subject) VALUES (?, ?, ?, ?)')
          .run(userId, studentName, grade, subject);
        linkedStudentId = Number(r.lastInsertRowid);
        createdStudent = true;
      }
    }

    if (linkedStudentId) {
      backfilled = backfillFollowUps(userId, linkedStudentId, studentName);
    }

    const result = insert.run(
      userId,
      linkedStudentId,
      studentName,
      grade,
      subject,
      topic,
      performance,
      mastery,
      sessionCount,
      'one_on_one',
      module,
      imagesJson,
      content,
      wordCount,
      null,
    );

    const row = db.prepare('SELECT * FROM followups WHERE id = ?').get(result.lastInsertRowid);

    // 记录变更事件
    recordChangeEvent('followup', Number(result.lastInsertRowid), ['created'], 1, req.userId!);

    res.json({
      followup: mapFollowUp(row),
      // 让前端能提示「已自动建档」「已归位 N 条历史记录」
      createdStudent,
      backfilled,
    });
  } catch (error: unknown) {
    res.status(500).json({ error: '保存回访失败', message: errMsg(error) });
  }
});

// 更新回访
router.put('/:id', validateBody(followUpUpdateSchema), (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const followupId = parseInt(String(req.params.id), 10);
    const { studentId, studentName, grade, subject, topic, performance, mastery, images, content, syncBatch } =
      req.body;

    const existing = db.prepare('SELECT * FROM followups WHERE id = ? AND user_id = ?').get(followupId, userId) as
      FollowUpRow | undefined;
    if (!existing) {
      return res.status(404).json({ error: '回访记录不存在' });
    }

    // 改绑学生时校验归属：FK 只要求"全局存在"，不查 owner —— 不校验的话
    // A 可以把回访挂到 B 的学生上，还能用「FK 报错 vs 成功」枚举全局学生 ID。
    if (studentId != null && studentId !== existing.student_id) {
      const owned = db.prepare('SELECT id FROM students WHERE id = ? AND user_id = ?').get(studentId, userId) as
        { id: number } | undefined;
      if (!owned) {
        return res.status(400).json({ error: '关联的学生不存在或无权访问' });
      }
    }

    const wordCount = countWords(content ?? existing.content);
    // 编辑时新增的暂存图同样要提交；已有正式路径原样保留
    const committedImages = commitImages(userId, images ?? parseImages(existing.images));
    const imagesJson = JSON.stringify(committedImages);
    const sessionCount = normalizeSessionCount(
      req.body.sessionCount !== undefined ? req.body.sessionCount : existing.session_count,
    );
    const courseType = normalizeCourseType(
      req.body.courseType !== undefined ? req.body.courseType : existing.course_type,
    );

    // ===== 小组课批次同步：一次改整批 N 条，保持一致 =====
    // 共享字段（年级/学科/主题/表现/掌握/课次/图片/正文）同步更新；
    // 每条的 student_id / student_name 保持各自不变（不同学生）。
    if (syncBatch === true && existing.batch_id) {
      const result = db
        .prepare(
          `UPDATE followups
           SET grade=?, subject=?, topic=?, performance=?, mastery=?, session_count=?, course_type=?, images=?, content=?, word_count=?, updated_at=datetime('now','+8 hours')
           WHERE user_id=? AND batch_id=?`,
        )
        .run(
          grade ?? existing.grade,
          subject ?? existing.subject,
          topic ?? existing.topic,
          performance ?? existing.performance,
          mastery ?? existing.mastery,
          sessionCount,
          courseType,
          imagesJson,
          content ?? existing.content,
          wordCount,
          userId,
          existing.batch_id,
        );
      const row = db.prepare('SELECT * FROM followups WHERE id = ?').get(followupId);
      return res.json({
        followup: mapFollowUp(row),
        batchId: existing.batch_id,
        batchSynced: result.changes,
      });
    }

    db.prepare(
      `UPDATE followups SET student_id=?, student_name=?, grade=?, subject=?, topic=?, performance=?, mastery=?, session_count=?, course_type=?, images=?, content=?, word_count=?, updated_at=datetime('now','+8 hours') WHERE id=? AND user_id=?`,
    ).run(
      studentId ?? existing.student_id,
      studentName ?? existing.student_name,
      grade ?? existing.grade,
      subject ?? existing.subject,
      topic ?? existing.topic,
      performance ?? existing.performance,
      mastery ?? existing.mastery,
      sessionCount,
      courseType,
      imagesJson,
      content ?? existing.content,
      wordCount,
      followupId,
      userId,
    );

    // 记录变更事件
    recordChangeEvent('followup', followupId, ['updated'], 2, req.userId!);

    const row = db.prepare('SELECT * FROM followups WHERE id = ?').get(followupId);
    res.json({ followup: mapFollowUp(row) });
  } catch (error: unknown) {
    res.status(500).json({ error: '更新回访失败', message: errMsg(error) });
  }
});

/**
 * 班级批量复用（回访版）：把一份回访的主题/表现/内容批量复制到同班同学。
 *
 * 同一个班的学生（同 grade + subject + term），课后回访的「课程主题」「课堂表现」「回访内容」高度相似。
 * 老师写好一份后，可以把相同部分批量套用到同班其他学生，再逐个微调个性部分，省去重复写。
 * 只覆盖 topic/performance/content/mastery（个性化部分），不碰 student_id/student_name/grade/subject/图片等各自不同的字段。
 * 空内容不覆盖（避免把别人已写的内容清空）。
 */
router.post('/:id/apply-to-class', (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: '非法的回访 id' });

    const copyTopic = !!req.body?.topic;
    const copyPerformance = !!req.body?.performance;
    const copyContent = !!req.body?.content;
    const copyMastery = !!req.body?.mastery;
    if (!copyTopic && !copyPerformance && !copyContent && !copyMastery) {
      return res.status(400).json({ error: '请至少勾选一项要复制的字段' });
    }

    const source = db.prepare('SELECT * FROM followups WHERE id = ? AND user_id = ?').get(id, userId) as
      FollowUpRow | undefined;
    if (!source) return res.status(404).json({ error: '回访记录不存在' });

    // 空内容不覆盖，避免清空别人的
    if (copyTopic && !String(source.topic || '').trim())
      return res.status(400).json({ error: '本回访的主题为空，无法复制' });
    if (copyPerformance && !String(source.performance || '').trim())
      return res.status(400).json({ error: '本回访的课堂表现为空，无法复制' });
    if (copyContent && !String(source.content || '').trim())
      return res.status(400).json({ error: '本回访的回访内容为空，无法复制' });
    if (copyMastery && !String(source.mastery || '').trim())
      return res.status(400).json({ error: '本回访的掌握程度为空，无法复制' });

    // 同班同学：同 grade+subject，排除自己
    // （followups 表没有 term 列 —— 之前 as any 掩盖了 source.term 恒为 undefined 的 bug）
    const targets = db
      .prepare(
        `SELECT id FROM followups
         WHERE user_id = ? AND id != ?
           AND grade = ? AND subject = ?
           AND student_id IS NOT NULL`,
      )
      .all(userId, id, source.grade, source.subject) as { id: number }[];

    if (!targets.length) {
      return res.json({ updated: 0, studentIds: [], message: '没有同班同学（同 grade+subject）可复制' });
    }

    let updated = 0;
    const updateOne = db.prepare(
      `UPDATE followups SET
         topic = ?, performance = ?, content = ?, mastery = ?,
         word_count = ?, updated_at = datetime('now', '+8 hours')
       WHERE id = ? AND user_id = ?`,
    );
    for (const t of targets) {
      const cur = db
        .prepare('SELECT topic, performance, content, mastery FROM followups WHERE id = ? AND user_id = ?')
        .get(t.id, userId) as {
        topic: string | null;
        performance: string | null;
        content: string | null;
        mastery: string | null;
      };
      const newTopic = copyTopic ? source.topic : cur.topic;
      const newPerformance = copyPerformance ? source.performance : cur.performance;
      const newContent = copyContent ? source.content : cur.content;
      const newMastery = copyMastery ? source.mastery : cur.mastery;
      // 与全库口径一致：用 countWords（去空白标点），不用 String().length（列表字数会虚高）
      const wordCount = copyContent ? countWords(newContent || '') : countWords(cur.content || '');
      updateOne.run(newTopic, newPerformance, newContent, newMastery, wordCount, t.id, userId);
      updated++;
    }

    res.json({ updated, studentIds: targets.map((t) => t.id) });
  } catch (error: unknown) {
    res.status(500).json({ error: '套用到同班失败', message: errMsg(error) });
  }
});

/**
 * 列出同班同学（同 grade+subject+term），用于前端确认复制对象。
 */
router.get('/:id/classmates', (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: '非法的回访 id' });

    const source = db.prepare('SELECT grade, subject FROM followups WHERE id = ? AND user_id = ?').get(id, userId) as
      { grade: string; subject: string } | undefined;
    if (!source) return res.status(404).json({ error: '回访记录不存在' });

    const rows = db
      .prepare(
        `SELECT f.id, f.student_id, f.student_name, f.topic, f.performance, f.content, f.mastery, f.created_at
         FROM followups f
         WHERE f.user_id = ? AND f.id != ?
           AND f.grade = ? AND f.subject = ?
         ORDER BY f.student_name`,
      )
      .all(userId, id, source.grade, source.subject) as FollowUpRow[];

    const classmates = rows.map((r) => ({
      id: Number(r.id),
      studentId: Number(r.student_id),
      studentName: String(r.student_name || ''),
      hasTopic: !!String(r.topic || '').trim(),
      hasPerformance: !!String(r.performance || '').trim(),
      hasContent: !!String(r.content || '').trim(),
      hasMastery: !!String(r.mastery || '').trim(),
      createdAt: String(r.created_at || ''),
    }));
    res.json({ classmates });
  } catch (error: unknown) {
    res.status(500).json({ error: '查询同班同学失败', message: errMsg(error) });
  }
});

// 删除回访
router.delete('/:id', (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const followupId = parseInt(String(req.params.id), 10);

    const result = db.prepare('DELETE FROM followups WHERE id = ? AND user_id = ?').run(followupId, userId);
    if (result.changes === 0) {
      return res.status(404).json({ error: '回访记录不存在' });
    }

    // 记录变更事件
    recordChangeEvent('followup', followupId, ['deleted'], 2, req.userId!);

    res.json({ success: true });
  } catch (error: unknown) {
    res.status(500).json({ error: '删除回访失败', message: errMsg(error) });
  }
});

export default router;
