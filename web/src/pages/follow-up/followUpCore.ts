// 课后回访：达标线常量 / 板块字数规则 / 同班同学接口 / 表单默认值（自 FollowUp.tsx 拆出，行为不变）
import { api } from '../../api/client';
import { DEFAULT_FOLLOWUP_MODULES, FOLLOWUP_MODULES, type CourseType, type FollowUpClassmate } from '../../types/index';

export const MASTERY_TONE: Record<string, string> = {
  excellent: 'data-[on=true]:bg-emerald-500 data-[on=true]:ring-emerald-500',
  good: 'data-[on=true]:bg-brand-600 data-[on=true]:ring-brand-600',
  average: 'data-[on=true]:bg-amber-500 data-[on=true]:ring-amber-500',
  needs_improvement: 'data-[on=true]:bg-red-500 data-[on=true]:ring-red-500',
};

/**
 * 流程打卡新规的达标线。字数口径与后端 ai.ts 的 MIN_WORDS / MAX_WORDS 一致：
 * 学校要求「打卡文字约 150 字」，照片「不少于 3 张」。
 */
export const WORD_MIN = 140;
export const WORD_MAX = 200;
export const PHOTO_MIN = 3;

/** 每多覆盖一个板块，字数上下限各放宽的量（与服务端 ai.ts 一致） */
export const WORDS_PER_EXTRA_BLOCK_MIN = 15;
export const WORDS_PER_EXTRA_BLOCK_MAX = 25;

/**
 * 字数区间按板块数动态放宽：学校口径「约 150 字」对应单板块 + 两段收尾，
 * 每多一个板块，上下限各放宽固定增量。
 */
export function followUpWordRange(blockCount: number): { min: number; max: number } {
  const n = Math.max(1, Math.min(FOLLOWUP_MODULES.length, Math.round(blockCount)));
  return {
    min: WORD_MIN + (n - 1) * WORDS_PER_EXTRA_BLOCK_MIN,
    max: WORD_MAX + (n - 1) * WORDS_PER_EXTRA_BLOCK_MAX,
  };
}

/** ① 打开「套用到同班」对话框，先列出同班同学 */
export async function loadFollowUpClassmates(followupId: number): Promise<FollowUpClassmate[]> {
  const res = await api.request<{ classmates: FollowUpClassmate[] }>(`/followups/${followupId}/classmates`);
  return res.classmates || [];
}

/** ① 把勾选的字段套用到同班同学 */
export async function applyFollowUpToClass(
  followupId: number,
  fields: { topic: boolean; performance: boolean; content: boolean; mastery: boolean }
): Promise<{ updated: number; studentIds: number[] }> {
  const res = await api.request<{ updated: number; studentIds: number[] }>(`/followups/${followupId}/apply-to-class`, {
    method: 'POST',
    body: JSON.stringify(fields),
  });
  return res;
}

/** 表单默认值。单独抽出来是为了让状态有明确类型（否则草稿的 `any` 会污染整个 form） */
export const DEFAULT_FORM = {
  studentId: null as number | null,
  studentName: '',
  /** 亲切称呼；留空则由姓名自动推导 */
  nickname: '',
  courseType: 'one_on_one' as CourseType,
  /** 覆盖的板块（多选）；AI 生成内容按板块逐段展开 */
  modules: DEFAULT_FOLLOWUP_MODULES,
  grade: '小学三年级',
  subject: '数学',
  topic: '',
  performance: '',
  mastery: 'good',
  sessionCount: 1,
};

export type FormState = typeof DEFAULT_FORM;

