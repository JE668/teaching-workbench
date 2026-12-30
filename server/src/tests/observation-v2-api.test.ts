import './setup.js';
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { startServer, stopServer, req, createUser, url } from './helpers.js';
import { setObservationGenerator, resetObservationGenerator } from '../services/observation.js';

/**
 * 听评课 v2 的接口层回归。
 *
 * 守三件只在真实链路里才会坏的事：
 *   1. 列表按 form_version 分流 —— 新旧两套表不能混在一张列表里
 *   2. PUT 不传的字段必须保留 —— 独立页面只改分数时，不能把校区/科组冲成 null
 *   3. 导出的 Word 用 v2 模板 —— 走错分支会导出一张空白的旧表
 */

const V2_REPORT = [
  '【板块评分】',
  '课堂导入（满分10）：9分',
  '得分依据：用错题切入，学生立刻进入状态。',
  '指导建构 · 知识精讲（满分35）：32分',
  '得分依据：知识链条完整。',
  '指导建构 · 精准突破（满分15）：13分',
  '内化新知（满分15）：13分',
  '教学语言（满分5）：5分',
  '课堂氛围（满分5）：4分',
  '板书设计（满分5）：4分',
  '教学创新（满分10）：9分',
  '',
  '【亮点记录】',
  '导入用超市小票讲一次函数，学生立刻有了画面。',
  '',
  '【待优化点 / 建议】',
  '练习梯度偏单一，建议补一道逆向题。',
  '',
  '【总分】89', // 9+32+13+13+5+4+4+9
].join('\n');

const SCORE_ITEMS = [
  { score: 9, comment: '用错题切入' },
  { score: 32, comment: '知识链条完整' },
  { score: 13, comment: '' },
  { score: 13, comment: '' },
  { score: 5, comment: '' },
  { score: 4, comment: '' },
  { score: 4, comment: '' },
  { score: 9, comment: '' },
];

describe('听评课 v2 接口', () => {
  let token = '';
  before(async () => {
    await startServer();
    token = await createUser('v2-听课人');
  });
  after(async () => {
    await stopServer();
  });

  async function createV2() {
    const t = await req('POST', '/api/teachers', { token, body: { name: '李四' } });
    const o = await req('POST', '/api/observations', {
      token,
      body: {
        teacherId: t.body.teacher.id,
        topic: '一次函数的图象',
        lessonType: 'new',
        observedAt: '2026-12-05',
        classNotes: '导入用错题切入…',
        formVersion: 'v2',
        campus: '小榄龙山学习中心',
        subjectGroup: '数学科组',
        scoreItems: SCORE_ITEMS,
      },
    });
    assert.equal(o.status, 200);
    return o.body.observation;
  }

  test('新建 v2 记录：结构化得分与总分落库，默认不污染 v1 列表', async () => {
    const obs = await createV2();
    assert.equal(obs.formVersion, 'v2');
    assert.equal(obs.campus, '小榄龙山学习中心');
    assert.equal(obs.subjectGroup, '数学科组');
    assert.equal(obs.scoreItems.length, 8);
    assert.equal(obs.scoreItems[1].score, 32);
    assert.equal(obs.totalScore, 89);

    const v1 = await req('GET', '/api/observations?formVersion=v1', { token });
    assert.equal(v1.status, 200);
    assert.ok(
      (v1.body.observations as any[]).every((o) => o.formVersion === 'v1'),
      'v1 列表不应出现 v2 记录',
    );
    const v2 = await req('GET', '/api/observations?formVersion=v2', { token });
    assert.ok((v2.body.observations as any[]).some((o) => o.id === obs.id));
  });

  test('分一个都没打时总分落 null，不是 0', async () => {
    const o = await req('POST', '/api/observations', {
      token,
      body: { topic: '还没打分', lessonType: 'review', formVersion: 'v2' },
    });
    assert.equal(o.status, 200);
    assert.equal(o.body.observation.totalScore, null);
  });

  test('PUT 只改分数时，校区/科组/课题等未提交字段保持原值', async () => {
    const obs = await createV2();
    const upd = await req('PUT', `/api/observations/${obs.id}`, {
      token,
      body: { scoreItems: SCORE_ITEMS.map((it, i) => (i === 0 ? { ...it, score: 10 } : it)) },
    });
    assert.equal(upd.status, 200);
    assert.equal(upd.body.observation.campus, '小榄龙山学习中心', '未提交的校区被冲掉了');
    assert.equal(upd.body.observation.subjectGroup, '数学科组');
    assert.equal(upd.body.observation.topic, '一次函数的图象');
    assert.equal(upd.body.observation.formVersion, 'v2');
    assert.equal(upd.body.observation.totalScore, 90, '10+32+13+13+5+4+4+9');
  });

  test('导出 Word 走 v2 模板：分数逐格落位、总分正确、不印得分依据', async () => {
    const obs = await createV2();
    const rep = await req('PATCH', `/api/observations/${obs.id}/report`, { token, body: { report: V2_REPORT } });
    assert.equal(rep.status, 200);

    const res = await fetch(url(`/api/observations/${obs.id}/docx`), {
      headers: { Authorization: 'Bearer ' + token },
    });
    assert.equal(res.status, 200);
    assert.ok(res.headers.get('content-type')!.includes('wordprocessingml'));
    const buf = Buffer.from(await res.arrayBuffer());
    assert.equal(buf.subarray(0, 2).toString(), 'PK');
    const zip = await JSZip.loadAsync(buf);
    const xml = await (zip.file('word/document.xml') as any).async('string');

    assert.equal(xml.includes('{{'), false, '不应残留占位符');
    assert.ok(xml.includes('小榄龙山学习中心'), '校区应填入');
    assert.ok(xml.includes('数学科组'), '科组应填入');
    assert.ok(xml.includes('一次函数的图象'), '课题应填入');
    // 新表的纵向合并格文字，旧模板里没有这两列
    assert.ok(xml.includes('亮点记录'), '应使用 v2 模板（含亮点记录列）');
    assert.ok(xml.includes('待优化点'), '应使用 v2 模板（含待优化点列）');
    assert.ok(xml.includes('超市小票'), '亮点应填入');
    assert.ok(!xml.includes('得分依据'), '得分依据只存系统，不印进 Word');
    // 签名格写被听课老师姓名
    assert.ok(xml.includes('李四'), '签名格应写被听课老师姓名');

    const rows = xml.match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) || [];
    const cells = (r: string) => r.match(/<w:tc[ >][\s\S]*?<\/w:tc>/g) || [];
    const text = (f: string) =>
      (f.match(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g) || []).map((s) => s.replace(/<[^>]+>/g, '')).join('');
    [9, 32, 13, 13, 5, 4, 4, 9].forEach((score, i) => {
      assert.equal(text(cells(rows[i + 4])[2]).trim(), String(score), '第 ' + (i + 5) + ' 行得分格不符');
    });
    assert.equal(text(cells(rows[12])[2]).trim(), '89', '总分格应为 9+32+13+13+5+4+4+9 = 89');
  });

  test('v2 记录一条分都没打、也没评语 → 导出 400', async () => {
    const o = await req('POST', '/api/observations', {
      token,
      body: { topic: '空表', lessonType: 'new', formVersion: 'v2' },
    });
    const res = await fetch(url(`/api/observations/${o.body.observation.id}/docx`), {
      headers: { Authorization: 'Bearer ' + token },
    });
    assert.equal(res.status, 400);
  });

  test('生成评课（v2）：AI 正文里的分数被解析进 score_json，页面无需二次解析', async () => {
    resetObservationGenerator();
    setObservationGenerator(async () => V2_REPORT);
    try {
      const obs = await createV2();
      const gen = await req('POST', `/api/observations/${obs.id}/report`, { token, body: {} });
      assert.equal(gen.status, 200);
      const back = await req('GET', `/api/observations/${obs.id}`, { token });
      assert.equal(back.body.observation.scoreItems[0].score, 9);
      assert.equal(back.body.observation.scoreItems[1].score, 32);
      assert.equal(back.body.observation.totalScore, 89);
      assert.match(back.body.observation.report, /【亮点记录】/);
    } finally {
      resetObservationGenerator();
    }
  });

  test('别人看不到这条 v2 记录，也导不出它的 Word', async () => {
    const obs = await createV2();
    const other = await createUser('v2-隔离');
    const one = await req('GET', `/api/observations/${obs.id}`, { token: other });
    assert.equal(one.status, 404);
    const res = await fetch(url(`/api/observations/${obs.id}/docx`), {
      headers: { Authorization: 'Bearer ' + other },
    });
    assert.equal(res.status, 404);
  });
});
