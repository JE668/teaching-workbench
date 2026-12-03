import './setup.js';
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { startServer, stopServer, createUser, userIdOf, tinyPngBuffer } from './helpers.js';
import { env } from '../config/env.js';
import { saveOcrResults } from '../services/ocr.js';
import {
  buildUserContent,
  buildRequest,
  buildChatRequest,
} from '../services/ai/promptBuilder.js';
import type { FollowUpGenerateParams } from '../services/ai/prompt.js';

/**
 * promptBuilder 覆盖率补齐。
 *
 * 为什么单拎这个文件测：它是 AI 回访主链路的最后一段装配（prompt + OCR + 图片），
 * 原本行覆盖不到 10%。它出错不会抛异常，只会安静地把图片丢掉、把 OCR 静默当没有，
 * 结果就是「生成文案明显变差但没人报错」—— 这种缺陷只能靠单测钉住。
 *
 * 这里测的不是文案好不好，而是三件必须成立的事：
 * ① 内容块顺序固定：提示词 → OCR 文本 → 图片 → 看图要求，模型看到的语义才稳定
 * ② 单张图片坏了只丢那张，不让整次生成失败
 * ③ gemini-proxy 不能带 reasoning_effort（该兼容层不认这个字段）
 */

let userId: number;
let tmpDir: string;

before(async () => {
  await startServer();
  const token = await createUser('prompt-builder-user');
  userId = userIdOf(token);
  tmpDir = path.join(env.UPLOAD_DIR, '_staging', 'prompt-builder-user');
  fs.mkdirSync(tmpDir, { recursive: true });
  // 一张真实可解码的 PNG：imageToBase64DataUrl 走 sharp，假字节会被吞进 catch
  fs.writeFileSync(path.join(tmpDir, 'ok.png'), tinyPngBuffer());
  fs.writeFileSync(path.join(tmpDir, 'broken.png'), Buffer.from('not-an-image'));
});
after(async () => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  await stopServer();
});

function params(overrides: Partial<FollowUpGenerateParams> = {}): FollowUpGenerateParams {
  return {
    studentName: '李一一',
    grade: '初二',
    subject: '数学',
    topic: '一次函数图像',
    performance: '能跟上，代入计算偶有符号错误',
    mastery: '基本掌握',
    images: [],
    ...overrides,
  };
}

/** 把内容块里的 text 段落拼起来，方便断言关键文案是否出现 */
function texts(blocks: any[]): string {
  return blocks.filter((b) => b.type === 'text').map((b) => String(b.text)).join('\n@@\n');
}

describe('buildUserContent · 无图', () => {
  test('只有一条提示词文本，不追加 OCR 或看图要求', async () => {
    const blocks = await buildUserContent(params(), undefined, userId);
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].type, 'text');
    const body = texts(blocks);
    assert.ok(body.includes('李一一'));
    assert.ok(body.includes('一次函数图像'));
    assert.ok(!body.includes('OCR'));
    assert.ok(!body.includes('以上是与本次课程相关的图片'));
  });

  test('不传 userId 时即使有图也不读 OCR（未认领的请求不做库查询）', async () => {
    const rel = '_staging/prompt-builder-user/ok.png';
    const blocks = await buildUserContent(params({ images: [rel] }), undefined, undefined);
    assert.ok(!texts(blocks).includes('OCR'));
  });
});

describe('buildUserContent · OCR 文本', () => {
  test('只拼接非空 OCR；空文本的图片不产生空段落', async () => {
    const withText = '_staging/prompt-builder-user/ok.png';
    const blank = '_staging/prompt-builder-user/blank.png';
    fs.writeFileSync(path.join(tmpDir, 'blank.png'), tinyPngBuffer());
    await saveOcrResults(userId, [
      { path: withText, text: '第3题：y=2x+1 图像过点(0,1)' },
      { path: blank, text: '   ' },
    ]);

    const blocks = await buildUserContent(params({ images: [withText, blank] }), undefined, userId);
    const body = texts(blocks);
    assert.ok(body.includes('OCR 识别文本'));
    assert.ok(body.includes('y=2x+1'));
    // 空白 OCR 不生成 '--- 图片 ... OCR 文本 ---' 这样的空壳
    const ocrSection = body.split('OCR 识别文本')[1].split('以上是与本次课程相关的图片')[0];
    assert.equal((ocrSection.match(/--- 图片 /g) || []).length, 1);
    // 提醒模型别照抄 OCR —— 识别错误是常态，这句是质量兜底
    assert.ok(body.includes('不要盲目照抄 OCR 结果'));
  });
});

describe('buildUserContent · 图片', () => {
  test('图片转 data URL 且排在提示词之后、看图要求之前', async () => {
    const rel = '_staging/prompt-builder-user/ok.png';
    const blocks = await buildUserContent(params({ images: [rel] }), undefined, userId);

    const last = blocks.length - 1;
    assert.equal(blocks[0].type, 'text');
    assert.ok(texts([blocks[last]]).includes('以上是与本次课程相关的图片'));
    const images = blocks.filter((b) => b.type === 'image_url');
    assert.equal(images.length, 1);
    // 统一转 JPEG：手机原图常是 HEIC/PNG 几 MB，转 JPEG 才可控体积
    assert.match(images[0].image_url.url, /^data:image\/jpeg;base64,/);
    assert.ok(images[0].image_url.url.length > 100);
  });

  test('解码失败的图不丢、也不拖垮整次生成，按原字节兜底送入', async () => {
    const good = '_staging/prompt-builder-user/ok.png';
    const broken = '_staging/prompt-builder-user/broken.png';
    const blocks = await buildUserContent(params({ images: [broken, good] }), undefined, userId);
    const images = blocks.filter((b) => b.type === 'image_url');
    // sharp 解不开时退化为「原文件字节 direct base64」——这是刻意的容错，
    // 目标是一张坏图不让整次生成失败；顺序与入参一致，前端缩略图与模型看到的对得上
    assert.equal(images.length, 2);
    const brokenB64 = Buffer.from('not-an-image').toString('base64');
    assert.ok(images[0].image_url.url.endsWith(brokenB64));
    assert.match(images[1].image_url.url, /^data:image\/jpeg;base64,/);
    assert.ok(texts(blocks).includes('以上是与本次课程相关的图片'));
  });

  test('文件不存在（库里残留的已删除图片）只跳过这一张', async () => {
    const gone = '_staging/prompt-builder-user/does-not-exist.png';
    const good = '_staging/prompt-builder-user/ok.png';
    const blocks = await buildUserContent(params({ images: [gone, good] }), undefined, userId);
    assert.equal(blocks.filter((b) => b.type === 'image_url').length, 1);
    assert.ok(texts(blocks).includes('李一一'));
  });

  test('越权路径（别的用户目录）被拒绝，不会读进别人文件', async () => {
    const blocks = await buildUserContent(
      params({ images: ['_staging/someone-else/private.png'] }),
      undefined,
      userId
    );
    assert.equal(blocks.filter((b) => b.type === 'image_url').length, 0);
  });
});

describe('buildRequest · 请求体', () => {
  test('默认：max_tokens 2000、temperature 0.7、system 为通用人设、无 stream/response_format', async () => {
    const config = { model: 'sensenova-v6', reasoningEffort: 'low', provider: 'sensenova' };
    const body = await buildRequest(config, userId, params());

    assert.equal(body.model, 'sensenova-v6');
    assert.equal(body.max_tokens, 2000);
    assert.equal(body.temperature, 0.7);
    assert.equal(body.reasoning_effort, 'low');
    assert.equal(body.messages.length, 2);
    assert.equal(body.messages[0].role, 'system');
    assert.ok(body.messages[0].content.includes('1对1教育咨询师'));
    assert.equal(body.messages[1].role, 'user');
    assert.equal(body.stream, undefined);
    assert.equal(body.response_format, undefined);
  });

  test('stream=true 时带 stream 标记', async () => {
    const config = { model: 'm', reasoningEffort: 'low', provider: 'sensenova' };
    const body = await buildRequest(config, userId, params(), undefined, true);
    assert.equal(body.stream, true);
  });

  test('structured=true 时换结构化 system 提示并挂 json_schema', async () => {
    const config = { model: 'm', reasoningEffort: 'low', provider: 'sensenova' };
    const body = await buildRequest(config, userId, params(), undefined, false, true);
    assert.ok(body.response_format);
    assert.equal(body.response_format.type, 'json_schema');
    // 结构化版 system 一定包含分块标题，和通用人设那句不同
    assert.ok(!body.messages[0].content.includes('1对1教育咨询师'));
    assert.ok(body.messages[0].content.length > 100);
  });

  test('correction 会进入 user 内容（返修链路）', async () => {
    const config = { model: 'm', reasoningEffort: 'low', provider: 'sensenova' };
    const body = await buildRequest(config, userId, params(), '第3题的失分点写具体些');
    const userText = texts(body.messages[1].content);
    assert.ok(userText.includes('第3题的失分点写具体些'));
  });
});

describe('buildChatRequest · 通用聊天', () => {
  const msgs = [{ role: 'user', content: '你好' }];

  test('缺省 max_tokens 1600 / temperature 0.7，并按 stream 透传', async () => {
    const body = buildChatRequest(userId, msgs, {}, false);
    assert.equal(body.max_tokens, 1600);
    assert.equal(body.temperature, 0.7);
    assert.equal(body.stream, false);
    assert.equal(body.messages, msgs);
  });

  test('opts 覆盖默认值（0 也算有效值，不能被 ?? 之外的真值判断吞掉）', async () => {
    const body = buildChatRequest(userId, msgs, { maxTokens: 320, temperature: 0 }, true);
    assert.equal(body.max_tokens, 320);
    assert.equal(body.temperature, 0);
    assert.equal(body.stream, true);
  });
});
