import { Router } from 'express';
import { db } from '../config/database.js';
import { AuthenticatedRequest } from '../types/index.js';
import { validateBody } from '../utils/validation.js';
import { teacherCreateSchema } from '../utils/schemas.js';
import { mapTeacher, mapTeachers } from '../utils/mappers.js';
import { errMsg } from '../utils/error.js';

/**
 * 被听课老师。
 * 语义：下拉数据源 + 去重。同名（同用户）复用同一条，避免每次听课都新增。
 */
const router = Router();

/** teachers 表完整行结构 */
interface TeacherRow {
  id: number;
  user_id: number;
  name: string;
  subject: string | null;
  created_at: string;
}

const MAX_NAME = 30;

router.get('/', (req: AuthenticatedRequest, res) => {
  try {
    const rows = db
      .prepare('SELECT * FROM teachers WHERE user_id = ? ORDER BY name, id')
      .all(req.userId!) as TeacherRow[];
    res.json({ teachers: mapTeachers(rows) });
  } catch (error: unknown) {
    res.status(500).json({ error: '获取老师列表失败', message: errMsg(error) });
  }
});

/** 新建老师（同用户同名 → 返回已有那条，不重复建） */
router.post('/', validateBody(teacherCreateSchema), (req: AuthenticatedRequest, res) => {
  try {
    const userId = req.userId!;
    const name = String(req.body?.name || '').trim();
    const subject = req.body?.subject != null ? String(req.body.subject).trim() : null;

    if (!name) return res.status(400).json({ error: '请填写老师姓名' });
    if (name.length > MAX_NAME) return res.status(400).json({ error: '老师姓名过长' });

    const existing = db.prepare('SELECT * FROM teachers WHERE user_id = ? AND name = ?').get(userId, name) as
      TeacherRow | undefined;
    if (existing) {
      // 顺带补一下主教科目（若之前没填）
      if (subject) {
        db.prepare("UPDATE teachers SET subject = ? WHERE id = ? AND (subject IS NULL OR subject = '')").run(
          subject,
          existing.id,
        );
      }
      return res.json({ teacher: mapTeacher(existing) });
    }

    const result = db
      .prepare('INSERT INTO teachers (user_id, name, subject) VALUES (?, ?, ?)')
      .run(userId, name, subject);
    const row = db.prepare('SELECT * FROM teachers WHERE id = ?').get(result.lastInsertRowid);
    res.json({ teacher: mapTeacher(row) });
  } catch (error: unknown) {
    // 唯一索引冲突（并发同建）也按"已存在"处理
    if (errMsg(error)?.includes('UNIQUE')) {
      const row = db
        .prepare('SELECT * FROM teachers WHERE user_id = ? AND name = ?')
        .get(req.userId!, String(req.body?.name || '').trim());
      if (row) return res.json({ teacher: mapTeacher(row) });
    }
    res.status(500).json({ error: '创建老师失败', message: errMsg(error) });
  }
});

/** 改名只修改老师档案，听评课记录通过 teacher_id 关联，自动显示更正后的姓名。 */
router.patch('/:id', (req: AuthenticatedRequest, res) => {
  try {
    const userId = req.userId!;
    const id = parseInt(String(req.params.id), 10);
    const name = String(req.body?.name ?? '').trim();
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: '老师 ID 不合法' });
    if (!name) return res.status(400).json({ error: '请填写老师姓名' });
    if (name.length > MAX_NAME) return res.status(400).json({ error: '老师姓名过长' });
    const row = db.prepare('SELECT * FROM teachers WHERE id = ? AND user_id = ?').get(id, userId) as
      TeacherRow | undefined;
    if (!row) return res.status(404).json({ error: '老师不存在' });
    const duplicate = db
      .prepare('SELECT id FROM teachers WHERE user_id = ? AND name = ? AND id <> ?')
      .get(userId, name, id);
    if (duplicate) return res.status(409).json({ error: '已有同名老师，请先处理重名条目再改名' });
    db.prepare('UPDATE teachers SET name = ? WHERE id = ? AND user_id = ?').run(name, id, userId);
    res.json({ teacher: mapTeacher({ ...row, name }) });
  } catch (error: unknown) {
    if (errMsg(error)?.includes('UNIQUE'))
      return res.status(409).json({ error: '已有同名老师，请先处理重名条目再改名' });
    res.status(500).json({ error: '修改老师姓名失败', message: errMsg(error) });
  }
});

router.delete('/:id', (req: AuthenticatedRequest, res) => {
  try {
    const userId = req.userId!;
    const id = parseInt(String(req.params.id), 10);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: '老师 ID 不合法' });
    const row = db.prepare('SELECT id FROM teachers WHERE id = ? AND user_id = ?').get(id, userId);
    if (!row) return res.status(404).json({ error: '老师不存在' });
    const used = db
      .prepare('SELECT COUNT(*) AS n FROM observations WHERE teacher_id = ? AND user_id = ?')
      .get(id, userId) as { n: number };
    if (Number(used.n) > 0) {
      return res
        .status(409)
        .json({ error: '该老师还有 ' + Number(used.n) + ' 条听评课记录；请直接改名保留历史，或先处理这些记录再删除' });
    }
    db.prepare('DELETE FROM teachers WHERE id = ? AND user_id = ?').run(id, userId);
    res.json({ success: true });
  } catch (error: unknown) {
    res.status(500).json({ error: '删除老师失败', message: errMsg(error) });
  }
});

export default router;
