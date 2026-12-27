import type { ObservationV2Item } from '@shared/observationV2.js';

export type { ObservationV2Item };

// 用户类型
export type UserRole = 'admin' | 'user';

export interface User {
  id: number;
  username: string;
  /** 账号角色；旧版本地缓存可能没有该字段，按普通用户处理 */
  role?: UserRole;
  createdAt: string;
}

// 草稿历史条目（服务端 /drafts/history 显式构造的固定外壳；payload 是业务侧动态 JSON 块）
export interface DraftHistoryEntry {
  id: number;
  payload: Record<string, any>;
  createdAt: string;
  source: string;
  clientId: string | null;
}

// 学生类型
export interface Student {
  id: number;
  name: string;
  grade: string;
  subject: string;
  phone?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

// 回访类型
export interface FollowUp {
  id: number;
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
  /** 本次回访覆盖的板块清单；生成内容按板块逐段展开 */
  modules: FollowUpModule[];
  images: string[];
  content: string;
  wordCount: number;
  /** 小组课批次 id：同一次小组课拆出的 N 条共享；1对1 为 null */
  batchId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** 同班同学（同 grade+subject+term），可把回访的主题/表现/内容批量套用 */
export interface FollowUpClassmate {
  id: number;
  studentId: number;
  studentName: string;
  hasTopic: boolean;
  hasPerformance: boolean;
  hasContent: boolean;
  hasMastery: boolean;
  createdAt: string;
}

// 学生年级列表
export const GRADES = [
  '幼儿园',
  '小学一年级',
  '小学二年级',
  '小学三年级',
  '小学四年级',
  '小学五年级',
  '小学六年级',
  '初一',
  '初二',
  '初三',
  '高一',
  '高二',
  '高三',
];

// 学科列表
export const SUBJECTS = [
  '语文',
  '数学',
  '英语',
  '物理',
  '化学',
  '生物',
  '历史',
  '地理',
  '政治',
  '科学',
  '编程',
  '其他',
];

// 课程类型
export type CourseType = 'one_on_one' | 'group';

export const COURSE_TYPES: { value: CourseType; label: string; hint: string }[] = [
  { value: 'one_on_one', label: '1对1', hint: '面向单个学生，文案中会使用学生称呼' },
  { value: 'group', label: '小组课', hint: '面向全班，文案不含任何学生姓名，可同时归档给多名学生' },
];

// ============ 流程打卡类型（学校 2026 新规）============
//
// 回访内容本质是向家长展示教学服务流程：一次回访要覆盖 5 个以上流程环节，
// 老师自由增减，AI 按勾选的板块逐段生成——勾了什么就写什么，每块单独成段。
// 学校清单里的「课堂总结」已拆成课堂内容总结 + 课堂表现总结两个环节。
// 共 16 种（常规类 9 + 非常规类 7）。
// 服务端对应实现在 server/src/services/ai.ts 的 MODULE_GUIDANCE，key 必须保持一致。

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

export interface FollowUpModuleOption {
  value: FollowUpModule;
  label: string;
  hint: string;
}

export interface FollowUpModuleGroup {
  group: '常规类' | '非常规类';
  hint: string;
  modules: FollowUpModuleOption[];
}

export const FOLLOWUP_MODULE_GROUPS: FollowUpModuleGroup[] = [
  {
    group: '常规类',
    hint: '日常回访的主体，一次回访里最常覆盖的环节',
    modules: [
      { value: 'class_content', label: '课程主题', hint: '这节课讲了哪些内容、重点在哪、进度到哪了' },
      { value: 'class_performance', label: '课堂总结', hint: '本节课内容与表现的综合：学了什么、掌握如何、状态怎样' },
      { value: 'homework_review', label: '作业批改', hint: '完成质量、错在哪些知识点、怎么订正' },
      { value: 'note_trace', label: '笔记/解题痕迹', hint: '笔记记没记全、解题思路写得对不对，有没有自己的补充' },
      { value: 'preview', label: '预习资料', hint: '资料覆盖哪些知识点、孩子怎么用，任务要具体到页码题号' },
      { value: 'mistake_drill', label: '错题专练', hint: '哪几类错题专练了什么方法、现在掌握到什么程度' },
      { value: 'homework_assign', label: '作业布置', hint: '布置了什么、为什么做、预计花多久' },
      { value: 'accumulation', label: '积累打卡', hint: '今天攒了什么、多少量，明天接着做什么' },
      { value: 'exam_prep', label: '备考资料', hint: '资料是什么、覆盖什么范围、孩子怎么用' },
    ],
  },
  {
    group: '非常规类',
    hint: '特殊情况的沟通，需要时往上加',
    modules: [
      { value: 'grade_analysis', label: '成绩分析', hint: '成绩从哪来、丢分在哪、接下来怎么提分' },
      { value: 'stage_test', label: '阶测反馈', hint: '阶段性测评的整体反馈，体现板块与短板的变化' },
      { value: 'plan_adjust', label: '规划调整', hint: '调整了什么、为什么改、改完之后怎么推进' },
      { value: 'student_request', label: '学生要求', hint: '孩子自己提了什么诉求、老师怎么回应' },
      { value: 'academic_assist', label: '学管协助', hint: '排课、上课方式、家校衔接等配合事项' },
      { value: 'extra_class', label: '加课沟通', hint: '加在哪一块、什么时间、为什么需要加' },
      { value: 'makeup_plan', label: '补课安排', hint: '补的是哪一块、补完掌握得怎么样、怎么巩固' },
    ],
  },
];

/** 全部打卡类型（不分组的扁平表），供回显与查找使用 */
export const FOLLOWUP_MODULES: FollowUpModuleOption[] = FOLLOWUP_MODULE_GROUPS.flatMap(
  (g) => g.modules
);

export const FOLLOWUP_MODULE_LABELS: Record<FollowUpModule, string> =
  FOLLOWUP_MODULES.reduce((acc, m) => {
    acc[m.value] = m.label;
    return acc;
  }, {} as Record<FollowUpModule, string>);

export const FOLLOWUP_MODULE_GROUPS_BY_VALUE: Record<
  FollowUpModule,
  '常规类' | '非常规类'
> = FOLLOWUP_MODULES.reduce((acc, m) => {
  acc[m.value] = FOLLOWUP_MODULE_GROUPS.find((g) => g.modules.includes(m))!.group;
  return acc;
}, {} as Record<FollowUpModule, '常规类' | '非常规类'>);

export const DEFAULT_FOLLOWUP_MODULE: FollowUpModule = 'class_content';

/** 学校新规：一次回访内容里要覆盖 5 个以上板块 */
export const FOLLOWUP_MIN_BLOCKS = 5;

/**
 * 默认勾选的 5 个板块：一周一遍课最核心的服务流程（可自由增减）。
 * 学校清单里这 5 个环节就够 5 项了，老师零操作也能出一份合格回访。
 */
export const DEFAULT_FOLLOWUP_MODULES: FollowUpModule[] = [
  'class_content',
  'class_performance',
  'homework_review',
  'note_trace',
  'homework_assign',
];

/** 按 FOLLOWUP_MODULES 的声明顺序排，保证内容里的段顺序稳定 */
export function sortFollowUpModules(mods: FollowUpModule[]): FollowUpModule[] {
  const order = FOLLOWUP_MODULES.reduce<Record<string, number>>((acc, m, i) => {
    acc[m.value] = i;
    return acc;
  }, {});
  return [...mods].sort((a, b) => (order[a] ?? 99) - (order[b] ?? 99));
}

// 单次回访可涵盖的课次数
export const SESSION_COUNTS = [1, 2, 3];

// 掌握程度列表
export const MASTERY_LEVELS = [
  { value: 'excellent', label: '优秀' },
  { value: 'good', label: '良好' },
  { value: 'average', label: '一般' },
  { value: 'needs_improvement', label: '需加强' },
];

// ============ 听评课（独立于课后回访） ============
export type LessonType = 'new' | 'review' | 'practice' | 'explain' | 'other';
export type OverallGrade = 'excellent' | 'good' | 'pass' | 'needs_work';

/** 课型（对应 Word 表"课型"栏） */
export const LESSON_TYPES: { value: LessonType; label: string }[] = [
  { value: 'new', label: '新授课' },
  { value: 'review', label: '复习课' },
  { value: 'practice', label: '练习课' },
  { value: 'explain', label: '讲评课' },
  { value: 'other', label: '其他' },
];

/** 总体评价等级（对应 Word 表"总体评价等级"栏） */
export const OVERALL_GRADES: { value: OverallGrade; label: string }[] = [
  { value: 'excellent', label: '优秀' },
  { value: 'good', label: '良好' },
  { value: 'pass', label: '合格' },
  { value: 'needs_work', label: '有待提高' },
];

export const OBSERVATION_STATUS: { value: string; label: string }[] = [
  { value: 'draft', label: '草稿' },
  { value: 'sent', label: '已反馈' },
  { value: 'archived', label: '已归档' },
];

export interface Teacher {
  id: number;
  name: string;
  subject: string | null;
  createdAt: string;
}

export interface Observation {
  id: number;
  teacherId: number | null;
  /** 被听课老师姓名（关联不到时为 "—"） */
  teacherName: string;
  /** 课题 */
  topic: string;
  /** 关联的目录课时（课题手输、目录里查不到时为 null） */
  courseId: number | null;
  lessonType: LessonType;
  /** 听课时间 */
  observedAt: string | null;
  // 以下为 AI 参考输入（不进 Word 表）
  grade: string | null;
  subject: string | null;
  level: string | null;
  studentName: string | null;
  /** 听课记录 / 课堂实录（AI 评课依据） */
  classNotes: string;
  /** AI 评课报告（8 项一句话 + 综合评价与建议） */
  report: string;
  reportAt: string | null;
  /** 总体评价等级 */
  overallGrade: OverallGrade | null;
  /** draft / sent / archived */
  status: string;
  /** 老师对评课的回应（可选） */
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

export function lessonTypeLabel(v: string): string {
  return LESSON_TYPES.find((x) => x.value === v)?.label ?? '其他';
}
export function overallGradeLabel(v: string | null): string {
  if (!v) return '';
  return OVERALL_GRADES.find((x) => x.value === v)?.label ?? '';
}

/** 按被听课老师聚合的统计（老师统计看板用） */
export interface TeacherStat {
  teacherId: number;
  teacherName: string;
  subject: string | null;
  obsCount: number;
  lastObservedAt: string | null;
  grades: {
    excellent: number;
    good: number;
    pass: number;
    needs_work: number;
    ungraded: number;
  };
}

/** 覆盖率维度下的单个老师（与 TeacherStat 不同：这里是"是否被听过"，不是"听了几次"） */
export interface CoverageTeacher {
  teacherId: number;
  teacherName: string;
  subject: string | null;
  /** 时间窗内的听课次数 */
  windowCount: number;
  /** 全时段最后一次听课日期（窗外名单也要能看出上次是哪天听的） */
  lastObservedAt: string | null;
  /** 距离最后一次听课的天数；从未听过课为 null */
  daysSince: number | null;
}

/** 覆盖率数据结构 */
export interface CoverageData {
  window: { days: number; from: string; to: string };
  totalTeachers: number;
  observedCount: number;
  unobservedCount: number;
  /** observedCount / totalTeachers；无老师时为 0 */
  coverage: number;
  observed: CoverageTeacher[];
  unobserved: CoverageTeacher[];
}

// ============ 多模态观察（图片直传 + 结构化输出） ============
export type MultimodalObservationType =
  | 'question_type'
  | 'mistake'
  | 'teacher_mark'
  | 'handwriting'
  | 'key_info'
  | 'other';

export interface MultimodalObservation {
  type: MultimodalObservationType;
  detail: string;
  evidence_image_index: number;
}

export interface MultimodalObservationsResult {
  observations: MultimodalObservation[];
}

export interface ExtractObservationsResponse {
  observations: MultimodalObservation[];
  observationText: string;
}

export const MULTIMODAL_OBSERVATION_TYPE_LABELS: Record<MultimodalObservationType, string> = {
  question_type: '题目类型',
  mistake: '错因分析',
  teacher_mark: '教师批改',
  handwriting: '书写规范',
  key_info: '关键信息',
  other: '其他观察',
};

export const MULTIMODAL_OBSERVATION_TYPE_COLORS: Record<MultimodalObservationType, string> = {
  question_type: 'bg-blue-100 text-blue-700',
  mistake: 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300',
  teacher_mark: 'bg-purple-100 text-purple-700 dark:text-purple-300',
  handwriting: 'bg-green-100 text-green-700 dark:text-green-300',
  key_info: 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300',
  other: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200',
};

// ============ 双向引用 + 变更通知 ============
export type EntityType = 'observation' | 'followup' | 'report' | 'student_profile' | 'knowledge_index' | 'knowledge_chunk' | 'parent_view';

export type RefRole = 'cites' | 'derives_from' | 'supplements';

export interface ContentReference {
  id: number;
  source_type: EntityType;
  source_id: number;
  target_type: EntityType;
  target_id: number;
  ref_role: RefRole;
  created_at: string;
  user_id?: number | null;
  last_synced_event_id?: number;
  last_synced_at?: string | null;
  pendingEvents?: ChangeEvent[];
  target?: EntitySummary;
  source?: EntitySummary;
}

export interface EntitySummary {
  id: number;
  title: string;
  created_at: string;
}

export interface ChangeEvent {
  id: number;
  entity_type: EntityType;
  entity_id: number;
  changed_fields: string;
  version: number;
  notified: boolean;
  created_at: string;
}

export interface CreateReferenceRequest {
  sourceType: EntityType;
  sourceId: number;
  targetType: EntityType;
  targetId: number;
  refRole?: RefRole;
}

export interface BatchCreateReferencesRequest {
  refs: CreateReferenceRequest[];
}

export interface ReferencesResponse {
  references: ContentReference[];
}

export interface ChangeEventsResponse {
  events: ChangeEvent[];
}

export interface ReferenceStats {
  totalRefs: number;
  byRole: Record<RefRole, number>;
  bySourceType: Record<EntityType, number>;
  byTargetType: Record<EntityType, number>;
}

export const REF_ROLE_LABELS: Record<RefRole, string> = {
  cites: '引用',
  derives_from: '衍生自',
  supplements: '补充',
};

// ============ 学生画像 ============
export interface StudentProfile {
  learning_style: 'visual' | 'auditory' | 'kinesthetic' | 'reading_writing';
  weak_points: string[];
  strong_points: string[];
  motivation_drivers: string[];
  pacing_preference: 'fast' | 'steady' | 'slow_deep';
  communication_style: 'concise' | 'detailed' | 'encouraging' | 'strict';
  attention_span_minutes: number;
  homework_compliance: 'high' | 'medium' | 'low';
  parental_involvement: 'high' | 'medium' | 'low';
  confidence: number;
  updated_at: string;
}

export interface StudentProfileWithMeta extends StudentProfile {
  id: number;
  studentId: number;
  studentName: string;
  sourceSummary: string;
  confidence: number;
  generatedAt: string;
  confirmedByTeacher: boolean;
  teacherNotes: string;
}

export interface StudentProfileListItem {
  id: number;
  studentId: number;
  studentName: string;
  profile: StudentProfile;
  sourceSummary: string;
  confidence: number;
  generatedAt: string;
  confirmedByTeacher: boolean;
  teacherNotes: string;
}

export const LEARNING_STYLE_LABELS: Record<StudentProfile['learning_style'], string> = {
  visual: '视觉型',
  auditory: '听觉型',
  kinesthetic: '动觉型',
  reading_writing: '读写型',
};

export const PACING_PREFERENCE_LABELS: Record<StudentProfile['pacing_preference'], string> = {
  fast: '快节奏',
  steady: '稳扎稳打',
  slow_deep: '慢节奏深度',
};

export const COMMUNICATION_STYLE_LABELS: Record<StudentProfile['communication_style'], string> = {
  concise: '简洁明了',
  detailed: '详细细致',
  encouraging: '鼓励为主',
  strict: '严格要求',
};

export const HOMEWORK_COMPLIANCE_LABELS: Record<StudentProfile['homework_compliance'], string> = {
  high: '高',
  medium: '中',
  low: '低',
};

export const PARENTAL_INVOLVEMENT_LABELS: Record<StudentProfile['parental_involvement'], string> = {
  high: '高',
  medium: '中',
  low: '低',
};

// ============ 双向引用 + 变更通知 ============
export const ENTITY_TYPE_LABELS: Record<EntityType, string> = {
  observation: '观察记录',
  followup: '课后回访',
  report: '月度总结',
  student_profile: '学生画像',
  knowledge_index: '知识索引',
  knowledge_chunk: '知识片段',
  parent_view: '家长视图',
};
