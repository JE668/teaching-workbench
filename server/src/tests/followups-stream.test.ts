import './setup.js';
import { test, before, after, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, url, createUser } from './helpers.js';
import {
  setFollowUpStreamer,
  setFollowUpGenerator,
  resetFollowUpGenerator,
  MIN_WORDS,
  MAX_WORDS,
} from '../services/ai/index.js';

let token = '';

before(async () => {
  await startServer();
  token = await createUser('stream-teacher');
});
after(async () => {
  await stopServer();
});
beforeEach(() => {
  resetFollowUpGenerator();
});

const VALID_BODY = {
  studentName: '李小明',
  grade: '小学五年级',
  subject: '数学',
  topic: '分数加减法运算',
  performance: '专注度较高',
  mastery: 'good',
  images: [],
};

/** 收集 SSE 事件 */
async function collectSse(
  body: any,
  tk = token,
): Promise<{ status: number; contentType: string | null; events: { event: string; data: any }[]; raw: string }> {
  const res = await fetch(url('/api/followups/generate/stream'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tk },
    body: JSON.stringify(body),
  });

  const contentType = res.headers.get('content-type');
  const raw = await res.text();

  if (!contentType || !contentType.includes('text/event-stream')) {
    return { status: res.status, contentType, events: [], raw };
  }

  const events = raw
    .split('\n\n')
    .map((f) => f.trim())
    .filter(Boolean)
    .map((frame) => {
      const evMatch = /^event:\s*(.+)$/m.exec(frame);
      const dataMatch = /^data:\s*(.+)$/m.exec(frame);
      let data: any = null;
      try {
        data = dataMatch ? JSON.parse(dataMatch[1]) : null;
      } catch {
        data = dataMatch ? dataMatch[1] : null;
      }
      return { event: evMatch ? evMatch[1] : 'message', data };
    });

  return { status: res.status, contentType, events, raw };
}

/** 生成一个会产生指定分片的流式桩 */
function streamOf(chunks: string[]) {
  return async function* () {
    for (const c of chunks) yield c;
  };
}

describe('流式生成接口', () => {
  test('缺少必填字段返回 400（普通 JSON，非 SSE）', async () => {
    const res = await collectSse({ studentName: '只有名字' });
    assert.equal(res.status, 400);
    assert.ok(!String(res.contentType).includes('text/event-stream'));
  });

  test('声明 SSE 响应头并关闭 nginx 缓冲', async () => {
    setFollowUpStreamer(streamOf(['内容']));
    const res = await fetch(url('/api/followups/generate/stream'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(VALID_BODY),
    });
    assert.match(String(res.headers.get('content-type')), /text\/event-stream/);
    assert.equal(res.headers.get('x-accel-buffering'), 'no', '必须关闭代理缓冲，否则流式失效');
    await res.text();
  });

  test('逐块下发 delta，最后以 done 收尾', async () => {
    const good =
      '【课堂内容】本节课重点讲解分数通分的原理与步骤，通过数轴演示帮助理解，并结合生活情境设计练习。' +
      '【学生收获】李小明专注度较高，能够主动举手回答问题，对通分方法掌握到位，独立完成基础题型准确率良好，计算速度还有提升空间，建议通过限时口算逐步改善。' +
      '【课后任务】完成练习册第12页第1到8题，巩固通分步骤，每天做10道口算提升计算速度与准确率，做完后请家长签字确认。';

    const mid = Math.floor(good.length / 2);
    setFollowUpStreamer(streamOf([good.slice(0, mid), good.slice(mid)]));

    const res = await collectSse(VALID_BODY);
    assert.equal(res.status, 200);

    const deltas = res.events.filter((e) => e.event === 'delta');
    assert.equal(deltas.length, 2, '应收到 2 个 delta');
    assert.equal(deltas.map((d) => d.data.text).join(''), good, 'delta 拼接应等于完整内容');

    const done = res.events.find((e) => e.event === 'done');
    assert.ok(done, '应有 done 事件');
    assert.equal(done.data.content, good);
    assert.equal(done.data.structured, null, '按板块生成纯文本后 structured 恒为 null');
    assert.equal(done.data.wordCount, good.replace(/[\s\p{P}\p{S}]/gu, '').length);
    assert.equal(done.data.regenerated, false, '字数达标不应重试');
    assert.equal(
      res.events.some((e) => e.event === 'regenerating'),
      false,
      '字数达标不应发 regenerating',
    );

    assert.equal(res.events[res.events.length - 1].event, 'done', 'done 必须是最后一个事件');
  });

  test('字数不达标时发出 phase=regenerating 并以重试结果收尾', async () => {
    const tooShort = '太短了。';
    const textGood =
      '【课堂内容】本节课重点讲解分数通分的原理与步骤，通过数轴演示帮助理解，并结合生活情境设计练习。' +
      '【学生收获】李小明专注度较高，能够主动举手回答问题，对通分方法掌握到位，独立完成基础题型准确率良好，计算速度还有提升空间，建议通过限时口算逐步改善。' +
      '【课后任务】完成练习册第12页第1到8题，巩固通分步骤，每天做10道口算提升计算速度与准确率，做完后请家长签字确认。';

    // 首次返回字数不达标的文本，触发字数重试
    setFollowUpStreamer(streamOf([tooShort]));
    let retryCorrection = '';
    setFollowUpGenerator(async (_userId, _params, correction) => {
      retryCorrection = correction ?? '';
      return {
        structured: null,
        text: textGood,
        wordCount: textGood.replace(/[\s\p{P}\p{S}]/gu, '').length,
      };
    });

    const res = await collectSse(VALID_BODY);
    assert.equal(res.status, 200);

    // 检查 phase 事件：应有 phase=regenerating 与 regenerating 事件
    const phaseRegen = res.events.find((e) => e.event === 'phase' && e.data?.phase === 'regenerating');
    assert.ok(phaseRegen, '应发出 phase=regenerating 事件');
    const regen = res.events.find((e) => e.event === 'regenerating');
    assert.ok(regen, '应发出 regenerating 事件');
    assert.equal(regen.data.min, MIN_WORDS);
    assert.equal(regen.data.max, MAX_WORDS);
    assert.ok(retryCorrection.includes('字数不足') || retryCorrection.includes('不足'), '重试应带纠偏指令');

    const done = res.events.find((e) => e.event === 'done');
    assert.ok(done);
    assert.equal(done.data.structured, null);
    assert.equal(done.data.content, textGood, '应以重试版本收尾');
    assert.equal(done.data.regenerated, true, '应采用重试版本时 regenerated 为 true');

    const expectedWords = textGood.replace(/[\s\p{P}\p{S}]/gu, '').length;
    assert.equal(done.data.wordCount, expectedWords);
    assert.ok(
      expectedWords >= MIN_WORDS && expectedWords <= MAX_WORDS,
      '测试数据本身应落在区间内，当前 ' + expectedWords + ' 字',
    );
  });

  test('重试仍不达标时保留更接近区间的那一版', async () => {
    // 首轮 3 字（差 137 字），重试 20 字（差 120 字）——重试更接近，应取重试版
    const firstShort = '太短了。';
    const retryShort = '今天表现不错，但还需要继续练习分数通分的计算步骤与准确率。';
    setFollowUpStreamer(streamOf([firstShort]));
    setFollowUpGenerator(async () => ({
      structured: null,
      text: retryShort,
      wordCount: retryShort.replace(/[\s\p{P}\p{S}]/gu, '').length,
    }));

    const res = await collectSse(VALID_BODY);
    assert.equal(res.status, 200);
    const done = res.events.find((e) => e.event === 'done');
    assert.ok(done);
    assert.equal(done.data.content, retryShort, '重试更接近区间，应取重试版');
    assert.equal(done.data.regenerated, true);
  });

  test('流式异常时下发 error 事件（而非静默中断）', async () => {
    setFollowUpStreamer(async function* () {
      yield '开头';
      throw Object.assign(new Error('Unauthorized'), { status: 401 });
    });

    const res = await collectSse(VALID_BODY);
    assert.equal(res.status, 200, 'SSE 已开始发送，无法再改状态码');
    const err = res.events.find((e) => e.event === 'error');
    assert.ok(err, '应发出 error 事件');
    assert.match(err.data.error, /API Key 无效/);
  });

  test('超时错误映射为可读提示', async () => {
    // eslint-disable-next-line require-yield -- 该生成器只抛错不产出值，但需要 AsyncGenerator 签名
    setFollowUpStreamer(async function* () {
      throw Object.assign(new Error('Request timed out.'), { name: 'APIConnectionTimeoutError' });
    });
    const res = await collectSse(VALID_BODY);
    const err = res.events.find((e) => e.event === 'error');
    assert.ok(err);
    assert.match(err.data.error, /超时/);
  });

  test('未登录无法访问流式接口', async () => {
    const res = await fetch(url('/api/followups/generate/stream'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(VALID_BODY),
    });
    assert.equal(res.status, 401);
    await res.text();
  });
});
