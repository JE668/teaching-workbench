import './setup.js';
import http from 'http';
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, req, createUser, userIdOf } from './helpers.js';

let token = '';
let uid = 0;

before(async () => {
  await startServer();
  token = await createUser('settings-teacher');
  uid = userIdOf(token);
});
after(async () => {
  await stopServer();
});

describe('应用设置 · 读取', () => {
  test('初始返回 .env 提供的默认值', async () => {
    const res = await req('GET', '/api/settings', { token });
    assert.equal(res.status, 200);
    assert.ok(res.body.settings['ai.model'], '应有模型名');
    assert.ok(res.body.settings['ai.reasoningEffort']);
    assert.deepEqual(res.body.overridden, [], '尚未覆盖任何项');
  });

  test('API Key 不回传明文，只给掩码与是否已配置', async () => {
    const res = await req('GET', '/api/settings', { token });
    const key = res.body.settings['ai.apiKey'];

    assert.equal(typeof key, 'object', '不应直接返回字符串');
    assert.ok('configured' in key);
    assert.ok('masked' in key);
    // 掩码里不能出现完整密钥
    assert.ok(!key.masked || key.masked.includes('••'));
  });

  test('元信息带出可选思考等级', async () => {
    const res = await req('GET', '/api/settings', { token });
    assert.ok(Array.isArray(res.body.meta.effortLevels));
    assert.ok(res.body.meta.effortLevels.includes('low'));
    assert.ok(res.body.meta.effortLevels.includes('high'));
  });

  describe('出厂值（meta.defaults）', () => {
    test('回传 .env / 内置出厂值，不受数据库覆盖影响', async () => {
      await req('PUT', '/api/settings', { token, body: { 'ai.model': 'custom-model-123' } });
      const res = await req('GET', '/api/settings', { token });

      assert.ok(res.body.meta.defaults, 'meta.defaults 应存在');
      assert.equal(res.body.settings['ai.model'], 'custom-model-123', 'settings 应是覆盖值');
      assert.notEqual(res.body.meta.defaults['ai.model'], 'custom-model-123', 'defaults 必须是出厂值');
      assert.ok(res.body.meta.defaults['ai.model'], '出厂值不应为空');
    });

    test('出厂值覆盖全部可写键', async () => {
      const res = await req('GET', '/api/settings', { token });
      const defaults = res.body.meta.defaults;
      for (const key of res.body.meta.writableKeys) {
        assert.ok(key in defaults, key + ' 应有出厂值');
      }
    });

    test('出厂值里的密钥也是掩码，不落明文', async () => {
      const res = await req('GET', '/api/settings', { token });
      for (const key of ['ai.apiKey', 'ai.geminiProxy.apiKey']) {
        const v = res.body.meta.defaults[key];
        assert.ok(
          typeof v !== 'string' || !/^[A-Za-z0-9_-]{20,}$/.test(v),
          key + ' 的出厂值不应是明文长串'
        );
      }
    });

    test('回归：写入出厂值不制造覆盖（防止 .env 被冻结）', async () => {
      const res = await req('GET', '/api/settings', { token });
      const factory = res.body.meta.defaults['ai.timeoutMs'];

      // 第一次：先改成一个非出厂值，制造真实覆盖
      await req('PUT', '/api/settings', { token, body: { 'ai.timeoutMs': '123456' } });
      let read = await req('GET', '/api/settings', { token });
      assert.ok(read.body.overridden.includes('ai.timeoutMs'), '非出厂值应记为覆盖');

      // 第二次：原样写回出厂值 —— 必须清掉覆盖，不能留着冻结 .env
      await req('PUT', '/api/settings', { token, body: { 'ai.timeoutMs': factory } });
      read = await req('GET', '/api/settings', { token });
      assert.ok(!read.body.overridden.includes('ai.timeoutMs'), '写回出厂值应清除覆盖');
      assert.equal(read.body.settings['ai.timeoutMs'], factory, 'effective 值应回到出厂值');
    });

    test('回归：首次就把出厂值原样写回去，也不会变成"已自定义"', async () => {
      // 用户什么都没改，只点了一次「保存 AI 设置」
      const res = await req('GET', '/api/settings', { token });
      const factory = res.body.meta.defaults['ai.prompt.style'];

      await req('PUT', '/api/settings', { token, body: { 'ai.prompt.style': factory } });
      const read = await req('GET', '/api/settings', { token });
      assert.ok(!read.body.overridden.includes('ai.prompt.style'), '不该凭空出现已自定义项');
    });
  });

  test('未登录返回 401', async () => {
    assert.equal((await req('GET', '/api/settings')).status, 401);
  });
});

describe('应用设置 · 写入', () => {
  test('可修改模型与思考等级并读回', async () => {
    const res = await req('PUT', '/api/settings', {
      token,
      body: { 'ai.model': 'my-custom-model', 'ai.reasoningEffort': 'high' },
    });
    assert.equal(res.status, 200);

    const read = await req('GET', '/api/settings', { token });
    assert.equal(read.body.settings['ai.model'], 'my-custom-model');
    assert.equal(read.body.settings['ai.reasoningEffort'], 'high');
    assert.ok(read.body.overridden.includes('ai.model'), '应记录为已覆盖');
  });

  test('传空值 = 清除覆盖，回落 .env', async () => {
    await req('PUT', '/api/settings', { token, body: { 'ai.model': 'temp-model' } });
    let read = await req('GET', '/api/settings', { token });
    assert.equal(read.body.settings['ai.model'], 'temp-model');

    await req('PUT', '/api/settings', { token, body: { 'ai.model': '' } });
    read = await req('GET', '/api/settings', { token });

    assert.notEqual(read.body.settings['ai.model'], 'temp-model', '应回落到 .env 的值');
    assert.ok(!read.body.overridden.includes('ai.model'));
  });

  test('非法思考等级被拒绝', async () => {
    const res = await req('PUT', '/api/settings', {
      token,
      body: { 'ai.reasoningEffort': 'ultra-max' },
    });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /思考等级/);
  });

  test('超时时间超出范围被拒绝', async () => {
    const tooSmall = await req('PUT', '/api/settings', { token, body: { 'ai.timeoutMs': '100' } });
    assert.equal(tooSmall.status, 400);

    const tooBig = await req('PUT', '/api/settings', { token, body: { 'ai.timeoutMs': '999999' } });
    assert.equal(tooBig.status, 400);
  });

  test('接口地址必须是 http(s)', async () => {
    const res = await req('PUT', '/api/settings', { token, body: { 'ai.baseUrl': 'file:///etc/passwd' } });
    assert.equal(res.status, 400);
  });

  test('只接受白名单键，任意内容写不进去', async () => {
    const res = await req('PUT', '/api/settings', {
      token,
      body: { 'evil.key': 'x', __proto__: { polluted: true } },
    });
    assert.equal(res.status, 400, '没有可更新的合法键时应报错');

    const read = await req('GET', '/api/settings', { token });
    assert.equal(read.body.settings['evil.key'], undefined);
    assert.equal(({} as any).polluted, undefined);
  });

  test('传掩码不会把密钥写成掩码本身', async () => {
    // 先设置一个真 key
    await req('PUT', '/api/settings', { token, body: { 'ai.apiKey': 'sk-real-key-1234567890' } });

    // 前端回显的是掩码，若被误提交不能覆盖真 key
    await req('PUT', '/api/settings', {
      token,
      body: { 'ai.model': 'another-model', 'ai.apiKey': '••••••••7890' },
    });

    const read = await req('GET', '/api/settings', { token });
    assert.ok(read.body.settings['ai.apiKey'].configured);
    assert.ok(read.body.settings['ai.apiKey'].masked.endsWith('7890'));

    // 真正的 key 仍是原值（用 AI 配置快照间接验证）
    const { getAiConfig } = await import('../config/settings.js');
    assert.equal(getAiConfig(uid).apiKey, 'sk-real-key-1234567890', '掩码不应覆盖真实密钥');
  });

  test('切换 AI 服务商：gemini-proxy 配置独立，切回后 sensenova 配置无损', async () => {
    // sensenova 侧的现状（前序用例写入过）
    const before = await req('GET', '/api/settings', { token });
    const sensenovaModel = before.body.settings['ai.model'];

    // 切到 gemini-proxy 并写入它的专属配置
    const put = await req('PUT', '/api/settings', {
      token,
      body: {
        'ai.provider': 'gemini-proxy',
        'ai.geminiProxy.model': 'gemini-3.8-flash',
        'ai.geminiProxy.baseUrl': 'https://gemini-proxy.example.com/v1',
        'ai.geminiProxy.apiKey': 'gm-test-key-1234',
      },
    });
    assert.equal(put.status, 200, JSON.stringify(put.body));

    // 配置快照走 gemini-proxy 命名空间
    const { getAiConfig } = await import('../config/settings.js');
    const cfg = getAiConfig(uid);
    assert.equal(cfg.provider, 'gemini-proxy');
    assert.equal(cfg.model, 'gemini-3.8-flash');
    assert.equal(cfg.baseUrl, 'https://gemini-proxy.example.com/v1');
    assert.equal(cfg.apiKey, 'gm-test-key-1234');

    // gemini 的 key 也只回传掩码
    const mid = await req('GET', '/api/settings', { token });
    assert.equal(mid.body.settings['ai.provider'], 'gemini-proxy');
    assert.ok(mid.body.settings['ai.geminiProxy.apiKey'].configured);
    assert.ok(mid.body.settings['ai.geminiProxy.apiKey'].masked.includes('••'));

    // 切回 sensenova：原配置分毫未动
    await req('PUT', '/api/settings', { token, body: { 'ai.provider': 'sensenova' } });
    const after = await req('GET', '/api/settings', { token });
    assert.equal(after.body.settings['ai.provider'], 'sensenova');
    assert.equal(after.body.settings['ai.model'], sensenovaModel, 'sensenova 的模型不该被 gemini 写动');
    const cfg2 = getAiConfig(uid);
    assert.equal(cfg2.provider, 'sensenova');
    assert.equal(cfg2.model, sensenovaModel);
    assert.equal(cfg2.apiKey, 'sk-real-key-1234567890', 'sensenova 的 key 不该被 gemini 覆盖');
  });

  test('未知服务商与非法 gemini baseUrl 被拒', async () => {
    assert.equal(
      (await req('PUT', '/api/settings', { token, body: { 'ai.provider': 'openai' } })).status,
      400
    );
    assert.equal(
      (
        await req('PUT', '/api/settings', {
          token,
          body: { 'ai.geminiProxy.baseUrl': 'file:///etc/passwd' },
        })
      ).status,
      400
    );
  });
});

describe('应用设置 · 立即生效', () => {
  test('保存后配置版本号递增，触发 AI 客户端重建', async () => {
    const { getConfigVersion, getAiConfig } = await import('../config/settings.js');

    await req('PUT', '/api/settings', { token, body: { 'ai.model': 'model-' + Date.now() } });
    const v1 = getConfigVersion(uid);

    await req('PUT', '/api/settings', { token, body: { 'ai.model': 'model-b-' + Date.now() } });
    const v2 = getConfigVersion(uid);

    assert.ok(v2 > v1, '版本号应递增（否则客户端会一直用旧配置）');
    assert.ok(getAiConfig(uid).model.startsWith('model-'));
  });
});

describe('设置 · 按账号隔离', () => {
  test('A 改的模型 / 服务商，B 完全看不到', async () => {
    const { getAiConfig, getConfigVersion } = await import('../config/settings.js');
    const tokenB = await createUser('settings-teacher-b');
    const uidB = userIdOf(tokenB);

    // 基线：两人都还没覆盖，读的都是同一个 .env 默认
    const beforeA = await req('GET', '/api/settings', { token });
    const beforeB = await req('GET', '/api/settings', { token: tokenB });
    assert.equal(beforeA.status, 200);
    assert.equal(beforeB.status, 200);

    // A 切到 Gemini 代理并改模型
    await req('PUT', '/api/settings', {
      token,
      body: { 'ai.provider': 'gemini-proxy', 'ai.geminiProxy.model': 'gemini-test-x' },
    });

    const afterA = await req('GET', '/api/settings', { token });
    const afterB = await req('GET', '/api/settings', { token: tokenB });

    // A 看到自己的新配置
    assert.equal(afterA.body.settings['ai.provider'], 'gemini-proxy');
    assert.equal(afterA.body.settings['ai.geminiProxy.model'], 'gemini-test-x');
    // B 完全不受影响
    assert.notEqual(afterB.body.settings['ai.provider'], 'gemini-proxy');

    const cfgB = getAiConfig(uidB);
    assert.ok(cfgB.baseUrl.includes('sensenova'), 'B 的 baseUrl 应仍是 sensenova 兜底');
    assert.equal(cfgB.model, beforeB.body.settings['ai.model']);

    // 配置版本号也是各自独立递增
    const vB1 = getConfigVersion(uidB);
    await req('PUT', '/api/settings', { token, body: { 'ai.timeoutMs': '45000' } });
    const vB2 = getConfigVersion(uidB);
    assert.equal(vB2, vB1, 'A 的写入不应 bump B 的配置版本');
  });
});

describe('修改密码', () => {
  test('当前密码错误时拒绝', async () => {
    const t = await createUser('pwd-wrong', 'correct-pass');
    const res = await req('PUT', '/api/auth/password', {
      token: t,
      body: { currentPassword: 'wrong-pass', newPassword: 'new-pass-123' },
    });

    assert.equal(res.status, 401);
    assert.match(res.body.error, /当前密码不正确/);
  });

  test('新密码过短被拒绝', async () => {
    const t = await createUser('pwd-short', 'correct-pass');
    const res = await req('PUT', '/api/auth/password', {
      token: t,
      body: { currentPassword: 'correct-pass', newPassword: '123' },
    });
    assert.equal(res.status, 400);
  });

  test('新旧密码相同被拒绝', async () => {
    const t = await createUser('pwd-same', 'same-pass-123');
    const res = await req('PUT', '/api/auth/password', {
      token: t,
      body: { currentPassword: 'same-pass-123', newPassword: 'same-pass-123' },
    });
    assert.equal(res.status, 400);
  });

  test('修改成功后新密码可登录、旧密码失效', async () => {
    const t = await createUser('pwd-change', 'old-pass-123');

    const res = await req('PUT', '/api/auth/password', {
      token: t,
      body: { currentPassword: 'old-pass-123', newPassword: 'new-pass-456' },
    });
    assert.equal(res.status, 200);

    const withNew = await req('POST', '/api/auth/login', {
      body: { username: 'pwd-change', password: 'new-pass-456' },
    });
    assert.equal(withNew.status, 200, '新密码应可登录');

    const withOld = await req('POST', '/api/auth/login', {
      body: { username: 'pwd-change', password: 'old-pass-123' },
    });
    assert.equal(withOld.status, 401, '旧密码应失效');
  });

  test('不影响其它用户的密码', async () => {
    const a = await createUser('pwd-user-a', 'a-pass-123');
    await createUser('pwd-user-b', 'b-pass-123');

    await req('PUT', '/api/auth/password', {
      token: a,
      body: { currentPassword: 'a-pass-123', newPassword: 'a-new-456' },
    });

    const bLogin = await req('POST', '/api/auth/login', {
      body: { username: 'pwd-user-b', password: 'b-pass-123' },
    });
    assert.equal(bLogin.status, 200, 'B 的密码不应受影响');
  });

  test('未登录返回 401', async () => {
    const res = await req('PUT', '/api/auth/password', {
      body: { currentPassword: 'x', newPassword: 'yyyyyy' },
    });
    assert.equal(res.status, 401);
  });
});

// ===== 模型下拉列表 =====
// 用本地 mock 上游验证整条链路：设置 baseUrl/apiKey -> GET /models -> 实时返回
describe('可用模型列表', () => {
  /** 起一个假的 /v1/models 上游 */
  function startMockModels(payload: unknown, status = 200): Promise<{ url: string; close: () => void }> {
    return new Promise((resolve) => {
      const srv = http.createServer((_req: any, res: any) => {
        res.statusCode = status;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(payload));
      });
      srv.listen(0, '127.0.0.1', () => {
        const { port } = srv.address() as any;
        resolve({ url: 'http://127.0.0.1:' + port, close: () => srv.close() });
      });
    });
  }

  test('未配置 API Key 时返回内置列表并标注来源', async () => {
    const fresh = await createUser('models-nokey');
    const res = await req('GET', '/api/settings/models', { token: fresh });

    assert.equal(res.status, 200);
    assert.equal(res.body.source, 'builtin');
    assert.ok(res.body.models.length >= 2, '内置列表至少应有已知模型');
    assert.ok(res.body.models.some((m: any) => m.id === 'sensenova-6.8-flash-lite'));
  });

  test('配置 Key 后实时查询上游（OpenAI data 格式）', async () => {
    const t = await createUser('models-live');
    const mock = await startMockModels({ data: [{ id: 'model-b' }, { id: 'model-a' }, { id: 'model-a' }] });

    try {
      await req('PUT', '/api/settings', {
        token: t,
        body: { 'ai.apiKey': 'test-key', 'ai.baseUrl': mock.url },
      });

      const res = await req('GET', '/api/settings/models', { token: t });

      assert.equal(res.status, 200);
      assert.equal(res.body.source, 'api', '应标注为实时查询');
      assert.deepEqual(
        res.body.models.map((m: any) => m.id),
        ['model-a', 'model-b']
      );
      assert.ok(!res.body.error, '实时查询成功时不应有错误信息');
    } finally {
      mock.close();
    }
  });

  test('上游直接返回数组（部分网关的格式）也能解析', async () => {
    const t = await createUser('models-array');
    const mock = await startMockModels(['model-x', 'model-y']);

    try {
      await req('PUT', '/api/settings', {
        token: t,
        body: { 'ai.apiKey': 'test-key', 'ai.baseUrl': mock.url },
      });

      const res = await req('GET', '/api/settings/models', { token: t });
      assert.equal(res.body.source, 'api');
      assert.deepEqual(
        res.body.models.map((m: any) => m.id),
        ['model-x', 'model-y']
      );
    } finally {
      mock.close();
    }
  });

  test('上游不可达时回落内置列表并带上原因', async () => {
    const t = await createUser('models-dead');
    await req('PUT', '/api/settings', {
      token: t,
      body: { 'ai.apiKey': 'test-key', 'ai.baseUrl': 'http://127.0.0.1:1' },
    });

    const res = await req('GET', '/api/settings/models', { token: t });

    assert.equal(res.status, 200, '上游挂了也不该报错，要能打开设置页');
    assert.equal(res.body.source, 'builtin');
    assert.ok(res.body.error, '应带上失败原因');
    assert.ok(res.body.models.length >= 2);
  });

  test('上游返回非 200 时回落内置列表', async () => {
    const t = await createUser('models-500');
    const mock = await startMockModels({ message: 'boom' }, 500);

    try {
      await req('PUT', '/api/settings', {
        token: t,
        body: { 'ai.apiKey': 'test-key', 'ai.baseUrl': mock.url },
      });

      const res = await req('GET', '/api/settings/models', { token: t });
      assert.equal(res.body.source, 'builtin');
    } finally {
      mock.close();
    }
  });

  test('返回当前配置的模型，供前端判断是否需要切到自定义模式', async () => {
    const t = await createUser('models-current');
    const mock = await startMockModels({ data: [{ id: 'model-a' }] });

    try {
      await req('PUT', '/api/settings', {
        token: t,
        body: { 'ai.apiKey': 'test-key', 'ai.baseUrl': mock.url, 'ai.model': 'my-own-model' },
      });

      const res = await req('GET', '/api/settings/models', { token: t });
      assert.equal(res.body.current, 'my-own-model');
    } finally {
      mock.close();
    }
  });

  test('内置目录覆盖官方文档全部 7 个模型，并带读图能力与档位', async () => {
    const fresh = await createUser('models-catalog');
    const res = await req('GET', '/api/settings/models', { token: fresh });

    const ids = res.body.models.map((m: any) => m.id);
    const documented = [
      'sensenova-6.8-flash-lite', 'deepseek-flash', 'kimi-k3',
      'glm-5.2', 'deepseek-v4-flash',
      'sensenova-u1.5-lite', 'sensenova-u1.5-fast',
    ];
    for (const id of documented) {
      assert.ok(ids.includes(id), '内置目录缺少文档模型: ' + id);
    }

    // 元数据：能读图的模型排前面
    const flash = res.body.models.find((m: any) => m.id === 'sensenova-6.8-flash-lite');
    assert.equal(flash.vision, true, '6.8-flash-lite 支持读图');
    assert.ok(flash.efforts.includes('none'), '应支持 none 关闭思考');

    const glm = res.body.models.find((m: any) => m.id === 'glm-5.2');
    assert.equal(glm.vision, false, 'GLM-5.2 不支持读图');
    assert.ok(glm.efforts.includes('xhigh'), 'GLM 独有 xhigh 档位');

    // 推荐排序：读图模型应排在图片创作模型前面
    const idxVision = ids.indexOf('kimi-k3');
    const idxGen = ids.indexOf('sensenova-u1.5-lite');
    assert.ok(idxVision < idxGen, '能读图的模型应排在图片创作模型之前');
  });

  test('内置列表按服务商分桶：gemini 不混入 sensenova 模型', async () => {
    const t = await createUser('models-gemini-bucket');
    await req('PUT', '/api/settings', { token: t, body: { 'ai.provider': 'gemini-proxy' } });

    const res = await req('GET', '/api/settings/models', { token: t });
    assert.equal(res.body.source, 'builtin');
    const ids = res.body.models.map((m: any) => m.id);
    assert.ok(ids.includes('gemini-3.8-flash'), '应有 gemini 默认模型');
    assert.ok(
      !ids.some((id: string) => id.startsWith('sensenova-')),
      'gemini 列表不得混入任何 sensenova 前缀模型'
    );
    assert.ok(!ids.includes('glm-5.2'), 'sensenova 平台的其它模型也不得混入');
  });

  test('内置列表按服务商分桶：sensenova 不混入 gemini 模型', async () => {
    const fresh = await createUser('models-sn-bucket');
    const res = await req('GET', '/api/settings/models', { token: fresh });
    const ids = res.body.models.map((m: any) => m.id);
    assert.ok(ids.includes('sensenova-6.8-flash-lite'));
    assert.ok(
      !ids.some((id: string) => id.startsWith('gemini-')),
      'sensenova 列表不得混入 gemini 模型'
    );
    assert.ok(!ids.includes('gemma-4-31b-it'), 'gemma 也不得混入');
  });

  test('实时查询结果也按服务商过滤：gemini 网关返回 sensenova 模型时剔除', async () => {
    const t = await createUser('models-gemini-filter');
    const mock = await startMockModels({
      data: [{ id: 'gemini-3.8-flash' }, { id: 'sensenova-6.8-flash-lite' }, { id: 'brand-new-gemini' }],
    });

    try {
      await req('PUT', '/api/settings', {
        token: t,
        body: {
          'ai.provider': 'gemini-proxy',
          'ai.geminiProxy.apiKey': 'test-key',
          'ai.geminiProxy.baseUrl': mock.url,
        },
      });

      const res = await req('GET', '/api/settings/models', { token: t });
      assert.equal(res.body.source, 'api');
      const ids = res.body.models.map((m: any) => m.id);
      assert.ok(ids.includes('gemini-3.8-flash'), 'gemini 自己的模型保留');
      assert.ok(!ids.includes('sensenova-6.8-flash-lite'), '混入的 sensenova 模型应被剔除');
      assert.ok(ids.includes('brand-new-gemini'), '未知模型保留（来自当前网关）');
    } finally {
      mock.close();
    }
  });

  test('接口返回已知模型时，元数据来自文档目录；未知模型给兜底', async () => {
    const t = await createUser('models-merge');
    const mock = await startMockModels({ data: [{ id: 'glm-5.2' }, { id: 'brand-new-model' }] });

    try {
      await req('PUT', '/api/settings', {
        token: t,
        body: { 'ai.apiKey': 'k', 'ai.baseUrl': mock.url },
      });

      const res = await req('GET', '/api/settings/models', { token: t });

      const known = res.body.models.find((m: any) => m.id === 'glm-5.2');
      assert.equal(known.vision, false, '已知模型应带文档元数据');
      assert.ok(known.efforts.includes('xhigh'));

      const unknown = res.body.models.find((m: any) => m.id === 'brand-new-model');
      assert.equal(unknown.vision, true, '未知模型给通用兜底（默认可读图）');
      assert.ok(unknown.efforts.includes('low'));
    } finally {
      mock.close();
    }
  });

  test('思考等级接受文档确认的全集（none/minimal/xhigh/max）', async () => {
    const t = await createUser('models-efforts');
    for (const v of ['none', 'minimal', 'xhigh', 'max']) {
      const res = await req('PUT', '/api/settings', { token: t, body: { 'ai.reasoningEffort': v } });
      assert.equal(res.status, 200, v + ' 应被接受');
    }
  });

  test('未登录返回 401', async () => {
    assert.equal((await req('GET', '/api/settings/models')).status, 401);
  });
});

describe('应用设置 · shared schema 校验（与前端同一份）', () => {
  let token: string;
  before(async () => {
    token = await createUser('shared-schema-settings');
  });

  test('超时非数字被拦在 schema 层（不是 parseInt 的 NaN 兜底）', async () => {
    const res = await req('PUT', '/api/settings', { token, body: { 'ai.timeoutMs': 'abc' } });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /超时时间/);
  });

  test('风格偏好超过 500 字被拦', async () => {
    const res = await req('PUT', '/api/settings', {
      token,
      body: { 'ai.prompt.style': '字'.repeat(501) },
    });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /500/);
  });

  test('模型名超过 100 字被拦', async () => {
    const res = await req('PUT', '/api/settings', { token, body: { 'ai.model': 'm'.repeat(101) } });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /模型名过长/);
  });

  test('数字型入参不被 schema 拒（前端表单偶尔直接给 number）', async () => {
    const res = await req('PUT', '/api/settings', { token, body: { 'ai.timeoutMs': 60000 } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  });

  test('空串仍表示清掉覆盖，schema 放行', async () => {
    const res = await req('PUT', '/api/settings', { token, body: { 'ai.model': '' } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const read = await req('GET', '/api/settings', { token });
    assert.ok(!read.body.overridden.includes('ai.model'));
  });
});

