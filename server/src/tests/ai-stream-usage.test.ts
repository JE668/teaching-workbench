import './setup.js';
import { test, before, after, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import { AddressInfo } from 'net';
import { startServer, stopServer, url, createUser, req } from './helpers.js';
import { db } from '../config/database.js';
import { setSetting, bumpConfigVersion } from '../config/settings.js';
import { resetFollowUpGenerator } from '../services/ai/index.js';
import { resetObservationStreamer } from '../services/observation.js';
import { resetChatGenerator } from '../services/ai/index.js';
import { streamReportAi, generateReportAiOnce, type ReportAiParams } from '../services/reportAi.js';

/** 本地 mock 上游：记录收到的请求体，并按流式/非流式返回带 usage 的响应 */
interface MockUpstream {
  url: string;
  requests: any[];
  setUsage(usage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null): void;
  setText(text: string): void;
  close(): void;
}

async function startMockUpstream(
  usage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null,
  text = '甲',
): Promise<MockUpstream> {
  const requests: any[] = [];
  let currentUsage = usage;
  let currentText = text;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      let parsed: any = null;
      try {
        parsed = JSON.parse(body || '{}');
      } catch {
        parsed = {};
      }
      requests.push(parsed);
      if (parsed.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        const base = { id: 'cmpl-1', object: 'chat.completion.chunk', created: 1, model: parsed.model };
        res.write(
          'data: ' +
            JSON.stringify({
              ...base,
              choices: [{ index: 0, delta: { role: 'assistant', content: currentText }, finish_reason: null }],
            }) +
            '\n\n',
        );
        res.write(
          'data: ' + JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) + '\n\n',
        );
        if (currentUsage) {
          res.write('data: ' + JSON.stringify({ ...base, choices: [], usage: currentUsage }) + '\n\n');
        }
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'cmpl-1',
          object: 'chat.completion',
          created: 1,
          model: parsed.model,
          choices: [{ index: 0, message: { role: 'assistant', content: currentText }, finish_reason: 'stop' }],
          ...(currentUsage ? { usage: currentUsage } : {}),
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: 'http://127.0.0.1:' + port,
    requests,
    setUsage(u) {
      currentUsage = u;
    },
    setText(t) {
      currentText = t;
    },
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}

const USAGE = { prompt_tokens: 1200, completion_tokens: 300, total_tokens: 1500 };

async function metricRows(endpoint: string, userId: number): Promise<any[]> {
  return db
    .prepare('SELECT * FROM ai_metrics WHERE endpoint = ? AND user_id = ? ORDER BY id DESC')
    .all(endpoint, userId) as any[];
}

async function collectSse(
  path: string,
  token: string,
  body: unknown,
): Promise<{ events: { event: string; data: any }[]; status: number }> {
  const res = await fetch(url(path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(body),
  });
  const raw = await res.text();
  const events = raw
    .split('\n\n')
    .map((f) => f.trim())
    .filter(Boolean)
    .map((frame) => {
      const ev = /^event:\s*(.+)$/m.exec(frame);
      const data = /^data:\s*(.+)$/m.exec(frame);
      let parsed: any = null;
      try {
        parsed = data ? JSON.parse(data[1]) : null;
      } catch {
        parsed = data ? data[1] : null;
      }
      return { event: ev ? ev[1] : 'message', data: parsed };
    });
  return { events, status: res.status };
}

describe('AI 流式调用记录 token 用量', () => {
  let token = '';
  let userId = 0;
  let upstream: MockUpstream;

  before(async () => {
    await startServer();
    token = await createUser('ai-stream-usage');
    userId = (await req('GET', '/api/auth/me', { token })).body.user.id;
    upstream = await startMockUpstream(USAGE, '【课堂内容】测试内容');
    // 让该账号的 AI 请求打到本地 mock 上游
    setSetting('ai.provider', 'sensenova', userId);
    setSetting('ai.model', 'mock-model', userId);
    setSetting('ai.baseUrl', upstream.url, userId);
    setSetting('ai.apiKey', 'test-key', userId);
    bumpConfigVersion(userId);
  });

  after(async () => {
    upstream.close();
    await stopServer();
  });

  beforeEach(() => {
    db.prepare('DELETE FROM ai_metrics WHERE user_id = ?').run(userId);
    resetFollowUpGenerator();
    resetObservationStreamer();
    resetChatGenerator();
    upstream.requests.length = 0;
  });

  test('课后回访流式：请求带 stream_options 且 usage 写入 ai_metrics', async () => {
    const res = await collectSse('/api/followups/generate/stream', token, {
      studentName: '李小明',
      grade: '小学五年级',
      subject: '数学',
      topic: '分数加减法运算',
      performance: '专注度较高',
      mastery: 'good',
      images: [],
    });
    assert.equal(res.status, 200);
    assert.ok(
      upstream.requests.some((r) => r.stream === true),
      '应真实调用上游流式接口',
    );
    assert.deepEqual(upstream.requests[0].stream_options, { include_usage: true }, '流式请求应带 include_usage');
    const rows = await metricRows('followup_stream', userId);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].total_tokens, 1500);
    assert.equal(rows[0].prompt_tokens, 1200);
    assert.equal(rows[0].completion_tokens, 300);
  });

  test('听评课流式：请求带 stream_options 且 usage 写入 ai_metrics', async () => {
    const t = await req('POST', '/api/teachers', { token, body: { name: '王老师' } });
    const o = await req('POST', '/api/observations', {
      token,
      body: { teacherId: t.body.teacher.id, topic: '分数加减法', lessonType: 'new', classNotes: '实录…' },
    });
    const id = o.body.observation.id;
    const res = await collectSse('/api/observations/' + id + '/report/stream', token, {});
    assert.equal(res.status, 200);
    const streamReq = upstream.requests.find((r) => r.stream === true);
    assert.ok(streamReq, '应真实调用上游流式接口');
    assert.deepEqual(streamReq.stream_options, { include_usage: true });
    const rows = await metricRows('observation_stream', userId);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].total_tokens, 1500);
    assert.equal(rows[0].prompt_tokens, 1200);
    assert.equal(rows[0].completion_tokens, 300);
  });

  test('月报流式与非流式都记录 token', async () => {
    const params: ReportAiParams = {
      field: 'summary',
      studentName: '李小明',
      grade: '初二',
      subject: '物理',
      term: '秋季',
      yearMonth: '2026-10',
      summaryCourses: [{ content: '凸透镜成像的规律' }],
      planCourses: [],
      followUps: [],
    };
    let streamed = '';
    for await (const delta of streamReportAi(userId, params)) streamed += delta;
    assert.ok(streamed.length > 0, '应拿到流式内容');
    const streamReq = upstream.requests.find((r) => r.stream === true);
    assert.ok(streamReq, '应调用上游流式接口');
    assert.deepEqual(streamReq.stream_options, { include_usage: true });
    const streamRows = await metricRows('report_summary_stream', userId);
    assert.equal(streamRows.length, 1);
    assert.equal(streamRows[0].total_tokens, 1500);

    const once = await generateReportAiOnce(userId, params);
    assert.ok(once.length > 0);
    const onceRows = await metricRows('report_summary_once', userId);
    assert.equal(onceRows.length, 1);
    assert.equal(onceRows[0].total_tokens, 1500);
    assert.equal(onceRows[0].prompt_tokens, 1200);
    assert.equal(onceRows[0].completion_tokens, 300);
  });

  test('上游不支持 stream_options（400）时去掉该参数重试并成功', async () => {
    upstream.close();
    const rejecting = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const parsed = JSON.parse(body || '{}');
        if (parsed.stream_options) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'unknown field: stream_options' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const base = { id: 'c', object: 'chat.completion.chunk', created: 1, model: parsed.model };
        res.write(
          'data: ' +
            JSON.stringify({
              ...base,
              choices: [{ index: 0, delta: { content: '【课堂内容】重试成功' }, finish_reason: null }],
            }) +
            '\n\n',
        );
        res.write(
          'data: ' + JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) + '\n\n',
        );
        res.end('data: [DONE]\n\n');
      });
    });
    await new Promise<void>((resolve) => rejecting.listen(0, '127.0.0.1', resolve));
    const { port } = rejecting.address() as AddressInfo;
    upstream = {
      url: 'http://127.0.0.1:' + port,
      requests: [],
      setUsage() {},
      setText() {},
      close: () => rejecting.close(),
    };
    setSetting('ai.baseUrl', upstream.url, userId);
    bumpConfigVersion(userId);
    try {
      const res = await collectSse('/api/followups/generate/stream', token, {
        studentName: '李小明',
        grade: '小学五年级',
        subject: '数学',
        topic: '分数',
        performance: '良好',
        mastery: 'good',
        images: [],
      });
      assert.equal(res.status, 200);
      const done = res.events.find((e) => e.event === 'done');
      assert.ok(done && String(done.data.content).includes('重试成功'), '去掉 stream_options 重试后应拿到内容');
    } finally {
      upstream.close();
    }
  });
});
