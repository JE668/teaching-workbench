import { Request } from 'express';
import type { ObservationV2Item } from '../shared/observationV2.js';

export type { ObservationV2Item };

/** 课程类型：1对1 或 小组课 */
export type CourseType = 'one_on_one' | 'group';

/** 账号角色：admin 可进入账号管理，user 为普通账号 */
export type UserRole = 'admin' | 'user';

// 用户类型
export interface User {
  id: number;
  username: string;
  password: string;
  role: UserRole;
  createdAt: string;
}

export interface UserPublic {
  id: number;
  username: string;
  role: UserRole;
  createdAt: string;
}

// 学生类型
export interface Student {
  id: number;
  userId: number;
  name: string;
  grade: string;
  subject: string;
  phone?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface StudentCreate {
  name: string;
  grade: string;
  subject: string;
  phone?: string;
  notes?: string;
}

export interface StudentUpdate {
  name?: string;
  grade?: string;
  subject?: string;
  phone?: string;
  notes?: string;
}

// 课后回访类型
export interface FollowUp {
  id: number;
  userId: number;
  studentId: number | null;
  studentName: string;
  grade: string;
  subject: string;
  topic: string;
  performance: string;
  mastery: string;
  /** 本次回访涵盖的课次数（1-3） */
  sessionCount: number;
  /** 课程类型：1对1 或 小组课 */
  courseType: CourseType;
  /** 流程打卡类型（首个板块），保留兼容字段 */
  module: FollowUpModule;
  /** 本次回访覆盖的板块清单，生成内容按板块逐段展开 */
  modules: FollowUpModule[];
  images: string[]; // 图片路径数组（API 层已解析）
  content: string;
  wordCount: number;
  /** 小组课批次 id：同一次小组课拆出的 N 条共享；1对1 为 null */
  batchId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FollowUpCreate {
  studentId: number | null;
  studentName: string;
  grade: string;
  subject: string;
  topic: string;
  performance: string;
  mastery: string;
  /** 本次回访涵盖的课次数（1-3），不传按 1 处理 */
  sessionCount?: number;
  /** 课程类型，不传按 1对1 处理 */
  courseType?: CourseType;
  /** 流程打卡类型，不传按「课堂总结」处理 */
  module?: FollowUpModule;
  /** 覆盖的板块清单（多选）；不传时按 module 单板块处理 */
  modules?: FollowUpModule[];
  /** 小组课：要归档到的多个学生 id */
  studentIds?: number[];
  /** 自定义称呼；不传则由 studentName 推导 */
  nickname?: string;
  images: string[];
  content: string;
}

/**
 * 流程打卡类型（学校 2026 新规）。
 * 常规类 9 种 + 非常规类 7 种，每种的生成侧重不同，见 services/ai.ts 的 MODULE_GUIDANCE。
 *
 * 回访内容本质是向家长展示教学服务流程：一次回访要覆盖 5 个以上流程环节，
 * 老师可自由增减，AI 按勾选的板块逐段生成。
 * 学校清单里的「课堂总结」已拆成课程主题 + 课堂总结两个环节。
 *
 * 注意：`class_summary` 是拆之前的老值，不再出现在可选清单里，
 * 但 normalizeFollowUpModule 会把它回落到 `class_content`，保证存量数据能读出来。
 */
export type FollowUpModule =
  | 'preview'
  | 'homework_review'
  | 'class_content'
  | 'class_performance'
  | 'note_trace'
  | 'mistake_drill'
  | 'homework_assign'
  | 'accumulation'
  | 'exam_prep'
  | 'grade_analysis'
  | 'stage_test'
  | 'plan_adjust'
  | 'student_request'
  | 'academic_assist'
  | 'extra_class'
  | 'makeup_plan';

// ============ 听评课（独立于课后回访） ============
/** 课型 */
export type LessonType = 'new' | 'review' | 'practice' | 'explain' | 'other';
/** 总体评价等级 */
export type OverallGrade = 'excellent' | 'good' | 'pass' | 'needs_work';

export interface Teacher {
  id: number;
  name: string;
  subject: string | null;
  createdAt: string;
}

export interface Observation {
  id: number;
  userId: number;
  teacherId: number | null;
  /** 被听课老师姓名（关联不到时回退为 '—'） */
  teacherName: string;
  /** 课题（对应 Word 表"课题"栏） */
  topic: string;
  /** 关联的目录课时（课题手输、目录里查不到时为 null） */
  courseId: number | null;
  /** 课型（对应 Word 表"课型"栏） */
  lessonType: LessonType;
  /** 听课时间（对应 Word 表"听课时间"栏） */
  observedAt: string | null;
  // —— 以下为 AI 参考输入，不出现在 Word 表 ——
  grade: string | null;
  subject: string | null;
  level: string | null;
  studentName: string | null;
  /** 听课记录 / 课堂实录（AI 评课的依据） */
  classNotes: string;
  /** AI 评课报告（8 项一句话 + 综合评价与建议） */
  report: string;
  reportAt: string | null;
  /** 总体评价等级（对应 Word 表"总体评价等级"栏） */
  overallGrade: OverallGrade | null;
  /** 状态：draft / sent(已反馈) / archived */
  status: string;
  /** 老师对评课的回应（可选，闭环用） */
  teacherReply: string;
  /** 表版本：v1 = 原 8 项评价格子；v2 = A4 横向 13 行 8 板块打分表 */
  formVersion: 'v1' | 'v2';
  /** 校区（v2 表头；v1 为 null） */
  campus: string | null;
  /** 科组（v2 表头；v1 为 null） */
  subjectGroup: string | null;
  /** v2 的 8 个板块得分与得分依据（v1 记录为全空结构） */
  scoreItems: ObservationV2Item[];
  /** v2 总分 = 各板块已打分之和（v1 为 null） */
  totalScore: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ObservationCreate {
  teacherId: number | null;
  topic: string;
  lessonType?: LessonType;
  observedAt?: string | null;
  grade?: string | null;
  subject?: string | null;
  level?: string | null;
  studentName?: string | null;
  classNotes?: string;
  overallGrade?: OverallGrade | null;
  status?: string;
  teacherReply?: string;
  formVersion?: 'v1' | 'v2';
  campus?: string | null;
  subjectGroup?: string | null;
  scoreItems?: ObservationV2Item[];
}

// 扩展 Express Request
export interface AuthenticatedRequest extends Request {
  userId?: number;
  /** 每次请求都从 users 表读取，角色变更立即生效（不依赖 JWT 里的旧值） */
  userRole?: UserRole;
}
