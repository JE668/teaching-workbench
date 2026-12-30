import './setup.js';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import {
  OBSERVATION_V2_BLOCKS,
  OBSERVATION_V2_FULL_TOTAL,
  emptyObservationV2Items,
  formatObservationReportV2,
  parseObservationReportV2,
  totalScore,
  oneLine,
} from '../shared/observationV2.js';
import {
  OBSERVATION_TEMPLATE_V2,
  buildObservationDocxV2,
  buildObservationDocxV2FromReport,
} from '../utils/observationDocxV2.js';

/**
 * 听评课表 v2：结构编解码 + Word 填充。
 *
 * 这里守的是三件「上线后才会发现」的事：
 *   1. 20 个占位符必须全部被替换 —— 漏一个，老师打印出来就看到 {{score3}}
 *   2. 得分必须落进对应的格子 —— 错位一格，整张表的分都是错的
 *   3. 填充不得新增段落 —— 「亮点记录」「待优化点」是跨 R4–R12 的纵向合并格，
 *      多一个段落整组行高一起长，表会被顶到第二页
 */

const REPORT_DATA = {
  items: [
    { score: 9, comment: '情境导入自然，学生进入状态快' },
    { score: 32, comment: '知识链条完整，例题梯度合理' },
    { score: 13, comment: '针对易错点做了二次拆解' },
    { score: 13, comment: '当堂练习覆盖主要变式' },
    { score: 5, comment: '语言简洁，术语准确' },
    { score: 4, comment: '个别学生走神未及时拉回' },
    { score: 4, comment: '板书结构清楚，字迹略小' },
    { score: 9, comment: '用生活实例改造了例题' },
  ],
  highlight: '导入用超市小票讲一次函数，学生立刻有了画面。\n例题从特殊到一般，学生跟得上。',
  optimize: '练习梯度偏单一，建议补一道逆向题。\n板书字迹偏小，后排看不清。',
};

const EXPECTED_SCORES = REPORT_DATA.items.map((it) => it.score);
const EXPECTED_TOTAL = EXPECTED_SCORES.reduce((a, b) => a + b, 0);

async function readDocumentXml(buf: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buf);
  const f = zip.file('word/document.xml');
  assert.ok(f, '生成的 docx 缺少 word/document.xml');
  return (await f.async('string')) || '';
}

function rowsOf(xml: string): string[] {
  return xml.match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) || [];
}

function cellsOf(rowXml: string): string[] {
  return rowXml.match(/<w:tc[ >][\s\S]*?<\/w:tc>/g) || [];
}

function textOf(frag: string): string {
  const out: string[] = [];
  // 注意：<w:t[^>]*> 会误匹配 <w:tcPr> / <w:tblPr>，必须限定属性以空白开头
  const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(frag))) {
    out.push(m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
  }
  return out.join('');
}

function countParagraphs(xml: string): number {
  return (xml.match(/<w:p[ >]/g) || []).length;
}

describe('听评课表 v2 模板资产（部署回归）', () => {
  test('模板文件存在，且不会被 .dockerignore 排除', () => {
    const tpl = path.resolve('templates', OBSERVATION_TEMPLATE_V2);
    assert.ok(fs.existsSync(tpl), '缺少 v2 Word 模板：server/' + path.relative(process.cwd(), tpl));

    const ignore = path.resolve(process.cwd(), '.dockerignore');
    if (!fs.existsSync(ignore)) return;

    const patterns = fs
      .readFileSync(ignore, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));

    for (const p of patterns) {
      const dirOnly = p.replace(/\/\*+$/, '');
      if ((dirOnly && tpl.startsWith(path.dirname(tpl) + path.sep + dirOnly)) || tpl.endsWith(dirOnly)) {
        assert.fail('.dockerignore 排除了模板所在目录：' + p + '（生产镜像将缺失模板，Word 导出 500）');
      }
    }
  });

  test('模板缺文件时报错能直接定位原因', async () => {
    const mod = await import('../utils/observationDocxV2.js');
    const realExists = fs.existsSync;
    let calledWith = '';
    try {
      fs.existsSync = ((p: any) => {
        calledWith = String(p);
        return calledWith.endsWith(OBSERVATION_TEMPLATE_V2) ? false : (realExists as any)(p);
      }) as any;
      await assert.rejects(
        () =>
          mod.buildObservationDocxV2({
            campus: '',
            teacher: '',
            subject: '',
            type: '',
            group: '',
            student: '',
            topic: '',
            observerTime: '',
            scores: [],
            highlight: '',
            optimize: '',
            signature: '',
          }),
        /听评课表 v2 模板缺失/,
      );
    } finally {
      fs.existsSync = realExists as any;
    }
    assert.ok(calledWith.endsWith('templates' + path.sep + OBSERVATION_TEMPLATE_V2));
  });
});

describe('observationV2 编解码（纯函数）', () => {
  test('满分合计 = 模板总分 100', () => {
    assert.equal(OBSERVATION_V2_BLOCKS.length, 8);
    assert.equal(OBSERVATION_V2_FULL_TOTAL, 100);
  });

  test('空表：未打分是 null，不是 0', () => {
    const items = emptyObservationV2Items();
    assert.equal(items.length, 8);
    assert.ok(items.every((it) => it.score === null && it.comment === ''));
    assert.equal(totalScore(items), 0);
  });

  test('format → parse 往返不丢分、不丢依据', () => {
    const text = formatObservationReportV2(REPORT_DATA);
    const back = parseObservationReportV2(text);
    assert.deepEqual(
      back.items.map((it) => it.score),
      EXPECTED_SCORES,
    );
    assert.equal(back.total, EXPECTED_TOTAL);
    assert.match(back.highlight, /超市小票/);
    assert.match(back.optimize, /逆向题/);
    assert.ok(!back.highlight.includes('逆向题'), '亮点不得吞掉待优化段');
  });

  test('得分依据压成一行，不换段', () => {
    const text = formatObservationReportV2(REPORT_DATA);
    const idx = text.indexOf('得分依据：');
    assert.ok(idx > 0);
    const line = text.slice(idx + 5).split('\n')[0];
    assert.ok(!line.includes('\n'));
    assert.match(line, /情境导入自然/);
  });

  test('正文里总分与板块分不符时，以板块相加为准', () => {
    const text = formatObservationReportV2(REPORT_DATA).replace(/【总分】\d+/, '【总分】100');
    assert.equal(parseObservationReportV2(text).total, EXPECTED_TOTAL);
  });

  test('AI 写「8分」「：8」都能取到分，越界自动夹取', () => {
    const text = [
      '【板块评分】',
      '课堂导入（满分10）：8分',
      '指导建构·知识精讲（满分35）：40',
      '指导建构 · 精准突破（满分15）：15分',
      '内化新知（满分15）',
      '得分依据：未标注得分时取正文里最后一个 12分',
      '【亮点记录】',
      '亮点一句',
      '【待优化点 / 建议】',
      '建议一句',
      '【总分】0',
    ].join('\n');
    const p = parseObservationReportV2(text);
    assert.equal(p.items[0].score, 8);
    assert.equal(p.items[1].score, 35, '超过满分夹到满分');
    assert.equal(p.items[2].score, 15);
    assert.equal(p.items[3].score, 12, '无冒号得分时取正文最后一个 N分');
    assert.equal(p.items[4].score, null);
    assert.match(p.highlight, /亮点一句/);
    assert.match(p.optimize, /建议一句/);
  });

  test('空正文 → 全 null，不抛错', () => {
    const p = parseObservationReportV2('');
    assert.ok(p.items.every((it) => it.score === null && it.comment === ''));
    assert.equal(p.highlight, '');
    assert.equal(p.optimize, '');
    assert.equal(p.total, 0);
  });

  test('oneLine 丢掉空行、行间用「；」连成一段', () => {
    assert.equal(oneLine(' 第一行 \n\n 第二行\t\n'), '第一行；第二行');
  });
});

describe('buildObservationDocxV2（结构断言）', () => {
  test('20 个占位符全部替换，零残留', async () => {
    const buf = await buildObservationDocxV2({
      campus: '小榄龙山学习中心',
      teacher: '王老师',
      subject: '数学',
      type: '新授课',
      group: '个性化数学组',
      student: '初二，函数基础薄弱，接受度高',
      topic: '一次函数的图象与性质',
      observerTime: '张老师 26.12.05',
      scores: EXPECTED_SCORES,
      highlight: REPORT_DATA.highlight,
      optimize: REPORT_DATA.optimize,
      signature: '王老师',
    });
    const xml = await readDocumentXml(buf);
    assert.equal(
      xml.includes('{{'),
      false,
      '仍有未替换的占位符：' + (xml.match(/\{\{[a-z0-9_]+\}\}/g) || []).join(','),
    );
    for (const b of OBSERVATION_V2_BLOCKS) assert.ok(!xml.includes('{{' + b.key + '}}'));
  });

  test('得分落进 R4–R11 的得分格，总分 = 相加', async () => {
    const buf = await buildObservationDocxV2({
      campus: '小榄龙山学习中心',
      teacher: '王老师',
      subject: '数学',
      type: '新授课',
      group: '个性化数学组',
      student: '',
      topic: '一次函数的图象与性质',
      observerTime: '张老师 26.12.05',
      scores: EXPECTED_SCORES,
      highlight: '',
      optimize: '',
      signature: '王老师',
    });
    const rows = rowsOf(await readDocumentXml(buf));
    assert.ok(rows.length >= 13, '行数不足 13：' + rows.length);

    EXPECTED_SCORES.forEach((score, i) => {
      const row = rows[i + 4];
      const cells = cellsOf(row);
      assert.ok(cells.length >= 3, '第 ' + (i + 5) + ' 行格子数不足：' + cells.length);
      assert.equal(textOf(cells[2]).trim(), String(score), '第 ' + (i + 5) + ' 行得分格不符');
    });

    const totalRow = cellsOf(rows[12]);
    assert.equal(textOf(totalRow[2]).trim(), String(EXPECTED_TOTAL), '总分格不符');
    assert.match(textOf(rows[12]), /被听课老师签名/);
    assert.match(textOf(totalRow[totalRow.length - 1]), /王老师/);
  });

  test('填充不新增段落（合并格不会被撑高）', async () => {
    const tplXml = await readDocumentXml(fs.readFileSync(path.resolve('templates', OBSERVATION_TEMPLATE_V2)));
    const buf = await buildObservationDocxV2({
      campus: '小榄龙山学习中心',
      teacher: '王老师',
      subject: '数学',
      type: '新授课',
      group: '个性化数学组',
      student: '学生情况',
      topic: '一次函数',
      observerTime: '张老师 26.12.05',
      scores: EXPECTED_SCORES,
      highlight: '第一行\n第二行\n第三行\n第四行',
      optimize: '建议一\n建议二\n建议三',
      signature: '王老师',
    });
    const xml = await readDocumentXml(buf);
    assert.equal(countParagraphs(xml), countParagraphs(tplXml), '段落数变化说明新增了段落');
    assert.equal(rowsOf(xml).length, rowsOf(tplXml).length, '行数变化说明表结构被改');
  });

  test('待优化格去粗体并竖直居中，签名格水平竖直居中', async () => {
    const buf = await buildObservationDocxV2({
      campus: '小榄龙山学习中心',
      teacher: '王老师',
      subject: '数学',
      type: '复习课',
      group: '数学组',
      student: '初三',
      topic: '反比例函数的面积模型',
      observerTime: '黄老师 26.12.05',
      scores: EXPECTED_SCORES,
      highlight: '亮点一句',
      optimize: '综合变式题的难度跨度很大，建议补一两道过渡例题。',
      signature: '王老师',
    });
    const xml = await readDocumentXml(buf);
    const rows = rowsOf(xml);

    // 待优化点 / 建议：整格去粗，竖直居中；长段落用两端对齐，居中对齐会显得散
    const optCell = cellsOf(rows[4]).slice(-1)[0];
    assert.ok(textOf(optCell).includes('过渡例题'), '待优化内容没进格');
    assert.equal(optCell.includes('<w:b/>'), false, '待优化格仍有加粗 run');
    assert.match(optCell, /<w:vAlign w:val="center"\/>/, '待优化格未竖直居中');
    assert.match(optCell, /<w:jc w:val="both"\/>/, '待优化格未两端对齐');

    // 被听课老师签名：横向 + 竖直居中
    const sigCell = cellsOf(rows[12]).slice(-1)[0];
    assert.ok(textOf(sigCell).includes('王老师'), '签名没进格');
    assert.match(sigCell, /<w:vAlign w:val="center"\/>/, '签名格未竖直居中');
    assert.match(sigCell, /<w:jc w:val="center"\/>/, '签名格未水平居中');

    // 课题列加宽到 2839，13 字课题（「课题：」+10 字）单行放下，不再掉一个「型」到第二行；
    // 听课人列相应收窄到 2746，两列合计仍是 5585，表宽不变
    assert.match(cellsOf(rows[2])[2], /<w:tcW w:w="2839"/, '课题列宽不是 2839');
    assert.match(cellsOf(rows[2])[3], /<w:tcW w:w="2746"/, '听课人列宽不是 2746');
    // 同一行的标签统一用全角冒号
    assert.ok(textOf(rows[2]).includes('听课人和听课时间：'), '标签仍是半角冒号');
  });

  test('亮点/待优化写成多段也压成一行', async () => {
    const buf = await buildObservationDocxV2({
      campus: '',
      teacher: '',
      subject: '',
      type: '',
      group: '',
      student: '',
      topic: '',
      observerTime: '',
      scores: [],
      highlight: '甲\n乙\n丙',
      optimize: '丁\n戊',
      signature: '',
    });
    const text = textOf(await readDocumentXml(buf));
    assert.ok(text.includes('甲；乙；丙'), '亮点未压成一行：' + text.slice(0, 80));
    assert.ok(text.includes('丁；戊'));
  });

  test('没打分留空格，不写 0', async () => {
    const buf = await buildObservationDocxV2({
      campus: '',
      teacher: '',
      subject: '',
      type: '',
      group: '',
      student: '',
      topic: '',
      observerTime: '',
      scores: [null, 30],
      highlight: '',
      optimize: '',
      signature: '',
    });
    const rows = rowsOf(await readDocumentXml(buf));
    assert.equal(textOf(cellsOf(rows[4])[2]).trim(), '', '未打分格必须为空');
    assert.equal(textOf(cellsOf(rows[5])[2]).trim(), '30');
    assert.equal(textOf(cellsOf(rows[12])[2]).trim(), '30');
  });

  test('从报告正文直接生成：分与总分同源', async () => {
    const buf = await buildObservationDocxV2FromReport(
      {
        campus: '小榄龙山学习中心',
        teacher: '王老师',
        subject: '数学',
        type: '新授课',
        group: '个性化数学组',
        student: '',
        topic: '一次函数',
        observerTime: '张老师 26.12.05',
        signature: '王老师',
      },
      formatObservationReportV2(REPORT_DATA),
    );
    const xml = await readDocumentXml(buf);
    const rows = rowsOf(xml);
    assert.equal(textOf(cellsOf(rows[12])[2]).trim(), String(EXPECTED_TOTAL));
    assert.ok(textOf(xml).includes('超市小票'), '亮点未进 Word');
    assert.ok(textOf(xml).includes('逆向题'), '待优化未进 Word');
    assert.ok(!textOf(xml).includes('得分依据'), '得分依据只存系统，不得印进 Word');
  });

  test('XML 特殊字符被转义', async () => {
    const buf = await buildObservationDocxV2({
      campus: '',
      teacher: '<A&B>',
      subject: '',
      type: '',
      group: '',
      student: '',
      topic: '',
      observerTime: '',
      scores: [],
      highlight: '',
      optimize: '',
      signature: '',
    });
    const xml = await readDocumentXml(buf);
    assert.ok(xml.includes('&lt;A&amp;B&gt;'));
    assert.equal(textOf(xml).includes('<A&B>'), true);
  });
});
