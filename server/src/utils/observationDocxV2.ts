import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PizZip from 'pizzip';
import { OBSERVATION_V2_BLOCKS, parseObservationReportV2, totalScore, oneLine } from '../shared/observationV2.js';

/**
 * 听评课表 v2（A4 横向 13 行）的 Word 生成。
 *
 * 与 v1 的三处根本差别，决定了这里不能复用 v1 的注入管线：
 *
 * 1. 模板没有多余空段落，也没有「评价格子」。v1 那套
 *    dropAdjacentEmptyParagraphs / collapseEmptyRuns 是为 v1 模板残留的空行写的，
 *    在这里调用会把 vMerge continue 的合法空段删掉、表结构直接错乱 —— 一次都不调。
 *
 * 2. 「亮点记录」与「待优化点 / 建议」是跨 R4–R12 的两个纵向合并大格（vMerge
 *    restart 在 R4、continue 到 R12）。往里塞多个段落，整组行高会一起长，
 *    很容易把表顶到第二页。所以这两块一律压成单段注入，不新增段落。
 *
 * 3. v1 的 injectInline 会把填入内容的字号强制改成小五（9pt），那是为 v1 模板
 *    的小格子调的。v2 模板正文是 10pt，套上会把整张表显得忽大忽小，
 *    所以这里自己实现就地替换，字号沿用模板原样。
 *
 * 得分格只有约 1.47 × 1.55 cm，只放整数，连「分」字都不带。
 *
 * 排版（加粗、竖直居中、列宽）一律以模板为准，代码只做原地替换、不改样式：
 * 「待优化点 / 建议」整格不加粗并竖直居中、签名格水平竖直居中、课题列宽 2839，
 * 都由 templates/observation-template-v2.docx 定义，并由 observation-docx-v2.test.ts 的
 * 「待优化格去粗体并竖直居中，签名格水平竖直居中」用例守住——要调样式请改模板，别在这里加格式补丁。
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let cachedTemplateV2: Buffer | null = null;

/** v2 模板文件名（与 v1 的 observation-template.docx 并存） */
export const OBSERVATION_TEMPLATE_V2 = 'observation-template-v2.docx';

function templatePathV2(): string {
  return path.resolve(__dirname, '../../templates/' + OBSERVATION_TEMPLATE_V2);
}

function loadTemplateBufferV2(): Buffer {
  if (!cachedTemplateV2) {
    const p = templatePathV2();
    if (!fs.existsSync(p)) {
      throw new Error(
        '听评课表 v2 模板缺失：' +
          p +
          '。请确认部署产物包含 server/templates/ 目录' +
          '（Dockerfile 需要 COPY --from=build /app/templates ./templates 这一步）。',
      );
    }
    cachedTemplateV2 = fs.readFileSync(p);
  }
  return cachedTemplateV2;
}

function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * 就地替换 {{tag}}，保留同一 run 里其它文字与原有 rPr（字号、加粗都不动）。
 *
 * v2 模板 20 个占位符都独占一个 run、run 里只有这一个 <w:t>，
 * 但仍然按 run 边界替换：通用写法，模板将来微调（比如占位符前多几个字）也不会破。
 */
function injectInlineKeepStyle(out: string, tag: string, value: string): string {
  const marker = '{{' + tag + '}}';
  let guard = 0;
  while (out.indexOf(marker) >= 0 && guard++ < 64) {
    const i = out.indexOf(marker);
    const s = Math.max(out.lastIndexOf('<w:r>', i), out.lastIndexOf('<w:r ', i));
    const e = out.indexOf('</w:r>', i);
    if (s < 0 || e < 0) break;
    const run = out.slice(s, e).replace(marker, esc(value));
    out = out.slice(0, s) + run + out.slice(e);
  }
  return out;
}

export interface ObservationDocxV2Data {
  /** 校区（默认取 CAMPUS_NAME 环境变量，未配置时为占位值） */
  campus: string;
  /** 授课教师 = 被听课老师 */
  teacher: string;
  /** 学科 */
  subject: string;
  /** 课程课型（新授课/复习课/…） */
  type: string;
  /** 科组 */
  group: string;
  /** 学生情况简述（个性化） */
  student: string;
  /** 课题 */
  topic: string;
  /** 听课人和听课时间 */
  observerTime: string;
  /** 8 个板块得分，顺序同 OBSERVATION_V2_BLOCKS；null = 空白格 */
  scores: (number | null)[];
  /** 亮点记录（单段） */
  highlight: string;
  /** 待优化点 / 建议（单段） */
  optimize: string;
  /** 被听课老师签名 */
  signature: string;
}

/** 得分格：整数就写整数，没打分留空格（不写 0 —— 0 分是"给了 0 分"） */
function scoreText(v: number | null | undefined): string {
  return typeof v === 'number' && Number.isFinite(v) ? String(Math.round(v)) : '';
}

/** 生成 v2 听评课表 .docx（Node Buffer）。 */
export async function buildObservationDocxV2(d: ObservationDocxV2Data): Promise<Buffer> {
  const zip = await new PizZip().load(loadTemplateBufferV2());
  const documentFile = zip.file('word/document.xml');
  if (!documentFile) throw new Error('听评课表 v2 模板缺少 word/document.xml');
  let xml = documentFile.asText();

  const singles: Record<string, string> = {
    campus: oneLine(d.campus),
    teacher: oneLine(d.teacher),
    subject: oneLine(d.subject),
    type: oneLine(d.type),
    group: oneLine(d.group),
    student: oneLine(d.student),
    topic: oneLine(d.topic),
    observer_time: oneLine(d.observerTime),
    // 两块合并格：压成一行，绝不新增段落（见文件头注释）
    highlight: oneLine(d.highlight),
    optimize: oneLine(d.optimize),
    signature: oneLine(d.signature),
  };
  OBSERVATION_V2_BLOCKS.forEach((_, i) => {
    singles['score' + (i + 1)] = scoreText(d.scores[i]);
  });
  // 总分按传入得分重算，不用调用方给的数 —— 手改单格后总分必然跟着对
  singles.total = String(
    totalScore(OBSERVATION_V2_BLOCKS.map((_, i) => ({ score: d.scores[i] ?? null, comment: '' }))),
  );

  for (const [tag, value] of Object.entries(singles)) {
    xml = injectInlineKeepStyle(xml, tag, value);
  }

  zip.file('word/document.xml', xml);
  return zip.generate({ type: 'nodebuffer' });
}

/**
 * 从报告正文直接生成 v2 Word：报告是唯一事实源，这里只做「解析 + 填模板」。
 * 供路由层一行调用，避免路由自己拼结构时漏字段。
 */
export async function buildObservationDocxV2FromReport(
  meta: Omit<ObservationDocxV2Data, 'scores' | 'highlight' | 'optimize'>,
  report: string,
): Promise<Buffer> {
  const parsed = parseObservationReportV2(report);
  return buildObservationDocxV2({
    ...meta,
    scores: parsed.items.map((it) => it.score),
    highlight: parsed.highlight,
    optimize: parsed.optimize,
  });
}
