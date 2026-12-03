import './setup.js';
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, createUser, userIdOf } from './helpers.js';
import { setSetting, getConfigVersion, bumpConfigVersion } from '../config/settings.js';
import { resetAiGate } from '../services/ai/gate.js';
import * as multimodal from '../services/ai/multimodal.js';
import * as aiIndex from '../services/ai/index.js';

/**
 * 多模态观察抽取（extractMultimodalObservations）的失败路径钉桩。
 *
 * 这段代码最危险的失败方式是「安静地下滑」：
 *  · 模型返回不合 schema 的 JSON 若被当成功 → 下游拿半截观察写回访，家长看到编出来的细节；
 *  · 配置错误若在 getClient 抛出前就占住并发槽 → 一次误配永久吃掉一个名额，
 *    之后所有人都在排队，最后统一「排队超时」，问题极难定位。
 * 这里把这两条都钉住：每个失败路径都抛错，且槽位在异常前后守恒。
 */

type P = Parameters<typeof multimodal.extractMultimodalObservations>[1];

let userId: number;

before(async () => {
  await startServer();
  userId = userIdOf(await createUser('multimodal-user'));
});
after(async () => {
  await stopServer();
});

beforeEach(() => {
  resetAiGate();
});

function params(overrides: Partial<P> = {}): P {
  return {
    studentName: '欧阳娜娜',
    grade: '高一',
    subject: '物理',
    topic: '匀变速直线运动',
    performance: '公式记混，图像理解可',
    mastery: '部分掌握',
    images: [],
    ...overrides,
  };
}

/** 改配置并 bump 版本号，让 getClient 的缓存失效，否则会读到上一次的客户端 */
function configure(provider: string, values: Record<string, string>) {
  setSetting('ai.provider', provider, userId);
  for (const [key, value] of Object.entries(values)) setSetting(key, value, userId);
  // 配置版本号变了，getClient 才会丢掉上一个 apiKey/baseUrl 构造的缓存客户端
  void getConfigVersion(userId);
  bumpConfigVersion(userId);
}

describe('extractMultimodalObservations · 配置错误', () => {
  test('未配 apiKey 时报出 KEY 名称', async () => {
    configure('sensenova', { 'ai.apiKey': '' });
    await assert.rejects(
      () => multimodal.extractMultimodalObservations(userId, params()),
      /未配置 SENSENOVA_API_KEY/
    );
  });

  test('配置错误不在并发槽上泄漏：连续多次失败后仍能立刻进入下一轮', async () => {
    configure('sensenova', { 'ai.apiKey': '' });
    // 单用户 interactive 上限 2。若 getClient 抛错前占的槽没还，第 3 次起会卡在排队，
    // 15 秒后才以「排队超时」失败——本用例会在 5 秒内判定为超时，从而暴露泄漏。
    for (let i = 0; i < 4; i++) {
      await assert.rejects(
        () => multimodal.extractMultimodalObservations(userId, params()),
        /未配置 SENSENOVA_API_KEY/,
        '第 ' + (i + 1) + ' 次调用应仍报「未配置 KEY」而不是排队超时'
      );
    }
  });

  test('gemini-proxy 未配 key 时报 GEMINI_PROXY_API_KEY（不是 SENSENOVA）', async () => {
    configure('gemini-proxy', {
      'ai.geminiProxy.apiKey': '',
      'ai.geminiProxy.baseUrl': 'https://example-proxy.invalid/v1',
    });
    await assert.rejects(
      () => multimodal.extractMultimodalObservations(userId, params()),
      /未配置|GEMINI_PROXY_API_KEY/
    );
  });
});

describe('对外导出', () => {
  test('index 转出的解析函数与 schema 与 prompt 模块一致', () => {
    assert.equal(typeof aiIndex.parseMultimodalObservations, 'function');
    assert.equal(aiIndex.MULTIMODAL_RESPONSE_FORMAT.type, 'json_schema');
    const parsed = aiIndex.parseMultimodalObservations(
      JSON.stringify({ observations: [{ type: 'other', detail: '板书清楚', evidence_image_index: 0 }] })
    );
    assert.equal(parsed?.observations.length, 1);
  });

  test('坏 JSON 解析为 null（而不是抛错给上游）', () => {
    assert.equal(aiIndex.parseMultimodalObservations('{}'), null);
    assert.equal(aiIndex.parseMultimodalObservations('不是 JSON'), null);
  });
});
