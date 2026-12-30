import { Student, FollowUp } from '../types/index.js';

/** 图片在导出文档中的展示方式 */
type ImageMode = 'path' | 'none';

export interface ExportOptions {
  /** 导出格式 */
  format: 'md' | 'csv';
  /** 图片列展示（Markdown 用） */
  imageMode?: ImageMode;
  /** 导出时间（用于文档头部，测试时可固定） */
  now?: Date;
}

const MASTERY_LABELS: Record<string, string> = {
  excellent: '优秀',
  good: '良好',
  average: '一般',
  needs_improvement: '需加强',
};

function masteryLabel(value: string): string {
  return MASTERY_LABELS[value] || value;
}

function formatDateTime(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return (
    d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
  );
}

function formatDateCN(input?: string | null): string {
  if (!input) return '-';
  const parts = input.split(' ')[0].split('-');
  if (parts.length !== 3) return input;
  return parts[0] + '年' + parseInt(parts[1], 10) + '月' + parseInt(parts[2], 10) + '日';
}

/** 生成 Markdown 档案文档 */
export function toMarkdown(student: Student, followups: FollowUp[], options: ExportOptions = { format: 'md' }): string {
  const now = options.now || new Date();
  const totalWords = followups.reduce((s, f) => s + (f.wordCount || 0), 0);
  const totalImages = followups.reduce((s, f) => s + f.images.length, 0);

  const lines: string[] = [];

  lines.push('# ' + student.name + ' · 学习档案');
  lines.push('');
  lines.push('| 项目 | 内容 |');
  lines.push('| --- | --- |');
  lines.push('| 年级 | ' + student.grade + ' |');
  lines.push('| 学科 | ' + student.subject + ' |');
  lines.push('| 联系电话 | ' + (student.phone || '-') + ' |');
  lines.push('| 建档时间 | ' + formatDateCN(student.createdAt) + ' |');
  lines.push('| 导出时间 | ' + formatDateTime(now) + ' |');
  lines.push('');

  if (student.notes) {
    lines.push('> **学生备注**：' + mdCell(student.notes));
    lines.push('');
  }

  lines.push(
    '**统计**：共 ' + followups.length + ' 次回访 · 归档图片 ' + totalImages + ' 张 · 累计 ' + totalWords + ' 字',
  );
  lines.push('');
  lines.push('---');
  lines.push('');

  if (followups.length === 0) {
    lines.push('_暂无回访记录_');
    lines.push('');
    return lines.join('\n');
  }

  followups.forEach((f, i) => {
    lines.push('## ' + (i + 1) + '. ' + mdCell(f.topic || '未命名课程'));
    lines.push('');
    lines.push(
      '- **日期**：' +
        formatDateCN(f.createdAt) +
        '　**学科**：' +
        f.subject +
        '　**课程类型**：' +
        (f.courseType === 'group' ? '小组课' : '1对1') +
        '　**涵盖课次**：' +
        (f.sessionCount > 1 ? f.sessionCount + ' 次课' : '本次课') +
        '　**掌握程度**：' +
        masteryLabel(f.mastery),
    );
    if (f.performance) {
      lines.push('- **课堂表现**：' + mdCell(f.performance));
    }
    lines.push('');
    lines.push(mdCell(f.content));
    lines.push('');

    if (f.images.length > 0 && options.imageMode !== 'none') {
      lines.push('**课堂图片**（' + f.images.length + ' 张）');
      lines.push('');
      f.images.forEach((img) => {
        lines.push('- ' + img);
      });
      lines.push('');
    }

    lines.push('---');
    lines.push('');
  });

  return lines.join('\n');
}

/** Markdown 单元格转义：竖线会切断表格列，换行会断行 */
function mdCell(value: unknown): string {
  return String(value ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ');
}

/** CSV 单元格转义 */
function csvCell(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  // 以 = + - @ 开头会被 Excel / WPS 当成公式执行（CSV 公式注入）。
  // 回访正文是 AI 生成 + 老师手填的文本，学生姓名也可能以这些符号开头，
  // 前置一个制表符让整格按文本处理，跨软件表现一致。
  // 长度条件去掉：单个 '='/'-'/'+'/'@' 也是可执行的公式形态，同样要转义
  const safe = /^[ \t]*[=+\-@]/.test(s) ? '\t' + s : s;
  // 含逗号/引号/换行时用双引号包裹，内部引号翻倍
  if (/[",\n\r]/.test(safe)) {
    return '"' + safe.replace(/"/g, '""') + '"';
  }
  return safe;
}

/** 生成 CSV（含 BOM，保证 Excel 正确识别 UTF-8） */
export function toCsv(student: Student, followups: FollowUp[]): string {
  const header = [
    '学生姓名',
    '年级',
    '学科',
    '课程主题',
    '上课日期',
    '课程类型',
    '涵盖课次',
    '掌握程度',
    '课堂表现',
    '回访内容',
    '图片数',
    '图片路径',
    '字数',
  ];

  const rows = followups.map((f) => [
    student.name,
    f.grade,
    f.subject,
    f.topic,
    f.createdAt,
    f.courseType === 'group' ? '小组课' : '1对1',
    f.sessionCount > 1 ? f.sessionCount + ' 次课' : '本次课',
    masteryLabel(f.mastery),
    f.performance,
    f.content,
    f.images.length,
    f.images.join(' | '),
    f.wordCount,
  ]);

  const body = [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
  return '\uFEFF' + body + '\r\n';
}

/**
 * 生成导出响应的 Content-Disposition 头值：ASCII 回退名 + RFC 6266 的 UTF-8 中文名。
 * 调用方直接把返回值塞进 setHeader，不要再套一层 filename="..." —— 那会把整串编码名
 * 当成 ASCII 名的值，中文永远取不到。
 */
export function contentDisposition(student: Student, format: 'md' | 'csv', now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = '' + now.getFullYear() + p(now.getMonth() + 1) + p(now.getDate());
  const ascii = 'student-' + student.id + '-followups-' + stamp + '.' + format;
  const pretty = student.name + '-学习档案-' + stamp + '.' + format;
  return 'attachment; filename="' + ascii + '"; filename*=UTF-8' + "''" + encodeURIComponent(pretty);
}
