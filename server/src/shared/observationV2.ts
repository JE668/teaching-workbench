/**
 * 听评课表 v2（横向 13 行版）的评分结构与纯文本编解码。
 *
 * 前后端共用同一份：web 编辑页用它把「8 个得分 + 8 条得分依据 + 两块长文本」
 * 序列化成报告正文，后端用它把正文解析回结构再填进 Word，并算出总分。
 * 一处实现，两端口径不可能漂移。
 */

export interface ObservationV2Block {
  /** score1..score8 的占位符序号（1 起） */
  key: string;
  /** Word 表「评分板块」列的文字，必须与模板逐字一致 */
  label: string;
  /** 该板块满分 */
  full: number;
}

/**
 * 8 个评分板块。顺序 = Word 表 R4–R11 的顺序，分值合计 100。
 * label 里的「 · 」是模板原样（前后各一个半角空格），解析时做了空格容错，
 * 但序列化必须原样写回，否则 Word 里看起来和手写表不一致。
 */
export const OBSERVATION_V2_BLOCKS: readonly ObservationV2Block[] = [
  { key: 'block1', label: '课堂导入', full: 10 },
  { key: 'block2', label: '指导建构 · 知识精讲', full: 35 },
  { key: 'block3', label: '指导建构 · 精准突破', full: 15 },
  { key: 'block4', label: '内化新知', full: 15 },
  { key: 'block5', label: '教学语言', full: 5 },
  { key: 'block6', label: '课堂氛围', full: 5 },
  { key: 'block7', label: '板书设计', full: 5 },
  { key: 'block8', label: '教学创新', full: 10 },
] as const;

/** 满分合计（模板 R12「总分（满分100）」） */
export const OBSERVATION_V2_FULL_TOTAL = OBSERVATION_V2_BLOCKS.reduce((n, b) => n + b.full, 0);

export interface ObservationV2Item {
  /** 得分（整数，0..该板块满分）；未打分是 null，不是 0 —— 0 分是"给了 0 分"，两种含义不能混 */
  score: number | null;
  /** 得分依据（只存系统、屏幕显示，不印进 Word） */
  comment: string;
}

export interface ObservationV2ReportData {
  items: ObservationV2Item[];
  /** 亮点记录（印进 Word 的「亮点记录」合并格） */
  highlight: string;
  /** 待优化点 / 建议（印进 Word 的「待优化点 / 建议」合并格） */
  optimize: string;
}

export function emptyObservationV2Items(): ObservationV2Item[] {
  return OBSERVATION_V2_BLOCKS.map(() => ({ score: null, comment: '' }));
}

/** 得分归一到 0..full 的整数；空值 / 非数字 → null */
export function clampScore(v: unknown, full: number): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const i = Math.round(n);
  if (i < 0) return 0;
  if (i > full) return full;
  return i;
}

/** 总分 = 已打分板块之和（未打分按 0 计，但 total 只统计有分的） */
export function totalScore(items: ObservationV2Item[]): number {
  return items.reduce((sum, it) => sum + (typeof it.score === 'number' ? it.score : 0), 0);
}

/** 有没有任何一个板块打了分 */
export function hasAnyScore(items: ObservationV2Item[]): boolean {
  return items.some((it) => typeof it.score === 'number');
}

/**
 * 把任意输入（前端提交的数组 / 库里存的 JSON 串）归一成 8 项结构。
 *
 * 脏值一律吞掉：长度不对补齐、score 夹到 0..满分、comment 非字符串转空。
 * 库里的 score_json 也要过这一道 —— 手改数据库或旧版本写入的坏结构不能让页面崩。
 */
export function normalizeObservationV2Items(raw: unknown): ObservationV2Item[] {
  let arr: unknown = raw;
  if (typeof raw === 'string') {
    try {
      arr = JSON.parse(raw || '[]');
    } catch {
      arr = [];
    }
  }
  const list = Array.isArray(arr) ? arr : [];
  return OBSERVATION_V2_BLOCKS.map((block, i) => {
    const it = (list[i] || {}) as any;
    return {
      score: clampScore(it?.score, block.full),
      comment: typeof it?.comment === 'string' ? it.comment : '',
    };
  });
}

/** 压成一行：Word 的合并格里塞多段会把整表撑高，长文本一律单段 */
export function oneLine(s: string): string {
  return String(s || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length > 0)
    .join('；')
    .trim();
}

/** 把结构化评分写成报告正文（唯一事实源：报告正文存库，导出/展示都从它解析） */
export function formatObservationReportV2(d: ObservationV2ReportData): string {
  const lines: string[] = ['【板块评分】'];
  OBSERVATION_V2_BLOCKS.forEach((block, i) => {
    const it = d.items[i] || { score: null, comment: '' };
    const scoreText = typeof it.score === 'number' ? it.score + '分' : '';
    lines.push(block.label + '（满分' + block.full + '）：' + scoreText);
    const comment = oneLine(it.comment);
    if (comment) lines.push('得分依据：' + comment);
  });
  lines.push('');
  lines.push('【亮点记录】');
  lines.push(String(d.highlight || '').trim());
  lines.push('');
  lines.push('【待优化点 / 建议】');
  lines.push(String(d.optimize || '').trim());
  lines.push('');
  lines.push('【总分】' + totalScore(d.items));
  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function escRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 板块名的宽松匹配：允许 AI 把「 · 」写成「·」或有别处多空格 */
function loosePattern(label: string): RegExp {
  const chars = Array.from(label).map((c) => (c === ' ' ? '\\s*' : escRe(c)));
  return new RegExp(chars.join(''), 'g');
}

const TAIL_HIGHLIGHT = '【亮点记录】';
const TAIL_OPTIMIZE = '【待优化点';
const TAIL_TOTAL = '【总分】';

/**
 * 解析报告正文。容错优先：缺板块、少冒号、写「8」「8分」「满分10 得8分」都要能取到分；
 * 解析不出就是 null（不是 0）。总分一律按各板块相加，不信任正文里那个数字 ——
 * 手改了某个板块得分却没改总分时，纸上不能出现"加起来不等于总分"的表。
 */
export function parseObservationReportV2(text: string): ObservationV2ReportData & { total: number } {
  const raw = String(text || '').replace(/\r\n?/g, '\n');

  const tailAt = (() => {
    const idx = [raw.indexOf(TAIL_HIGHLIGHT), raw.indexOf(TAIL_OPTIMIZE), raw.indexOf(TAIL_TOTAL)].filter(
      (i) => i >= 0,
    );
    return idx.length ? Math.min(...idx) : raw.length;
  })();
  const head = raw.slice(0, tailAt);

  // 8 个板块在正文里的起点（顺序推进，避免「指导建构 · 知识精讲」与「精准突破」互相串）
  const starts: number[] = [];
  let cursor = 0;
  for (const block of OBSERVATION_V2_BLOCKS) {
    const re = loosePattern(block.label);
    re.lastIndex = cursor;
    const m = re.exec(head);
    if (!m) {
      starts.push(-1);
      continue;
    }
    starts.push(m.index);
    cursor = m.index + m[0].length;
  }

  const items: ObservationV2Item[] = OBSERVATION_V2_BLOCKS.map((block, i) => {
    const start = starts[i];
    if (start < 0) return { score: null, comment: '' };
    const nextIdx = starts.slice(i + 1).find((s) => s >= 0);
    const end = nextIdx === undefined ? head.length : nextIdx;
    const segment = head.slice(start, end);

    // 得分：优先「冒号后紧跟的数字」，其次正文里最后一个「N分」
    let score: number | null = null;
    const colon = segment.match(/[：:]\s*(\d{1,3})\s*分?/);
    if (colon) {
      score = clampScore(colon[1], block.full);
    } else {
      const all = [...segment.matchAll(/(\d{1,3})\s*分/g)];
      if (all.length) score = clampScore(all[all.length - 1][1], block.full);
    }

    // 得分依据：从「得分依据」后的冒号取到本段末尾
    let comment = '';
    const ci = segment.indexOf('得分依据');
    if (ci >= 0) {
      const after = segment.slice(ci + '得分依据'.length);
      const c = after.match(/^\s*[：:]\s*([\s\S]*)$/);
      comment = oneLine(c ? c[1] : after);
    }

    return { score, comment };
  });

  const between = (label: string, stops: string[]): string => {
    const i = raw.indexOf(label);
    if (i < 0) return '';
    const from = i + label.length;
    let end = raw.length;
    for (const s of stops) {
      const j = raw.indexOf(s, from);
      if (j >= 0 && j < end) end = j;
    }
    return raw.slice(from, end).trim();
  };

  const highlight = between(TAIL_HIGHLIGHT, [TAIL_OPTIMIZE, TAIL_TOTAL]);
  const optimize = between(TAIL_OPTIMIZE, [TAIL_TOTAL]);
  // 「【待优化点 / 建议】」这行标签本身以「【待优化点」开头，剥离到本行行尾
  const optimizeBody = optimize.replace(/^[^】]*】/, '').trim();

  // 亮点/待优化也允许 AI 写成「亮点记录：……」单段形式
  const stripLead = (s: string) => s.replace(/^[：:]\s*/, '').trim();

  return {
    items,
    highlight: stripLead(highlight.replace(/^[^】]*】/, '').trim()) || stripLead(highlight),
    optimize: stripLead(optimizeBody) || stripLead(optimize),
    total: totalScore(items),
  };
}
