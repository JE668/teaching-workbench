import { Router } from 'express';
import { AuthenticatedRequest } from '../types/index.js';
import { db } from '../config/database.js';
import {
  SETTING_KEYS,
  getAllSettings,
  getOverrides,
  getFallbackDefaults,
  getSetting,
  setSettings,
  bumpConfigVersion,
  maskSecret,
  getAiConfig,
  readRaw,
} from '../config/settings.js';
import { assertSafeOutboundUrl } from '../utils/outboundUrl.js';
import { validateBody } from '../utils/validation.js';
import { settingsPatchSchema, AI_PROVIDERS, EFFORT_LEVELS, AI_TIMEOUT_MIN_MS, AI_TIMEOUT_MAX_MS } from '../utils/schemas.js';
import { errMsg, errName } from '../utils/error.js';

const router = Router();

/** 支持的 AI 服务商。两个服务商的 model/baseUrl/apiKey 各自独立命名空间。 */
export type Provider = 'sensenova' | 'gemini-proxy';

/**
 * 内置的已知模型（兜底用）。
 * 运行时会优先调 SenseNova 的 /v1/models 实时拉取 —— 平台会不断上新模型，
 * 硬编码列表很快就过时，所以这里只放文档里确认存在的两个。
 */
export interface ModelMeta {
  id: string;
  name: string;
  description: string;
  /** 是否支持读取图片（我们上传作业照片，这点直接决定模型可用性） */
  vision: boolean;
  /** 该模型支持的思考等级（来自官方文档，各模型不一致） */
  efforts: string[];
  /** 所属服务商：内置列表按它过滤，避免一个服务商的下拉里混进另一家的模型 */
  provider: Provider;
}

/**
 * 内置模型目录 —— 依据官方《SenseNova AI API 文档》的"模型总览"整理。
 *
 * 排序即推荐顺序：能读图的模型排前面（本项目要把作业照片发给模型），
 * 图片创作类模型放最后并明确标注"不适用"。
 */
const MODEL_META: ModelMeta[] = [
  {
    id: 'sensenova-6.8-flash-lite',
    provider: 'sensenova',
    name: 'SenseNova 6.8 Flash Lite',
    description: '轻量多模态智能体 · 速度快（默认）',
    vision: true,
    efforts: ['none', 'low', 'medium', 'high', 'max'],
  },
  {
    id: 'deepseek-flash',
    provider: 'sensenova',
    name: 'DeepSeek V4.1 Flash',
    description: '高效通用 · 支持多模态理解',
    vision: true,
    efforts: ['none', 'low', 'medium', 'high', 'max'],
  },
  {
    id: 'kimi-k3',
    provider: 'sensenova',
    name: 'Kimi K3',
    description: '原生多模态 Agent · 1M 上下文',
    vision: true,
    efforts: ['none', 'low', 'medium', 'high', 'max'],
  },
  {
    id: 'glm-5.2',
    provider: 'sensenova',
    name: 'GLM-5.2',
    description: '智谱旗舰 · 长程 Coding 与复杂工程（不支持读图）',
    vision: false,
    efforts: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
  },
  {
    id: 'deepseek-v4-flash',
    provider: 'sensenova',
    name: 'DeepSeek V4 Flash',
    description: '高效经济型通用模型（不支持读图）',
    vision: false,
    efforts: ['none', 'low', 'medium', 'high', 'max'],
  },
  {
    id: 'sensenova-u1.5-lite',
    provider: 'sensenova',
    name: 'SenseNova U1.5 Lite',
    description: '图片创作模型 —— 不适用于回访生成',
    vision: false,
    efforts: ['none', 'high'],
  },
  {
    id: 'sensenova-u1.5-fast',
    provider: 'sensenova',
    name: 'SenseNova U1.5 Fast',
    description: '图片创作模型加速版 —— 不适用于回访生成',
    vision: false,
    efforts: ['none', 'high'],
  },
  // ---------- Gemini 转发代理（自建，OpenAI 兼容层）----------
  {
    id: 'gemini-3.8-flash',
    provider: 'gemini-proxy',
    name: 'Gemini 3.8 Flash',
    description: 'Google 最新 Flash · 速度快（代理默认）',
    vision: true,
    efforts: ['none', 'low', 'medium', 'high', 'max'],
  },
  {
    id: 'gemini-3.6-flash',
    provider: 'gemini-proxy',
    name: 'Gemini 3.6 Flash',
    description: '高效多模态 · 支持读图',
    vision: true,
    efforts: ['none', 'low', 'medium', 'high', 'max'],
  },
  {
    id: 'gemini-3-flash-preview',
    provider: 'gemini-proxy',
    name: 'Gemini 3 Flash (Preview)',
    description: '预览版多模态模型',
    vision: true,
    efforts: ['none', 'low', 'medium', 'high', 'max'],
  },
  {
    id: 'gemini-2.5-flash',
    provider: 'gemini-proxy',
    name: 'Gemini 2.5 Flash',
    description: '稳定版多模态 · 支持读图',
    vision: true,
    efforts: ['none', 'low', 'medium', 'high', 'max'],
  },
  {
    id: 'gemini-2.5-flash-lite',
    provider: 'gemini-proxy',
    name: 'Gemini 2.5 Flash Lite',
    description: '轻量多模态 · 成本低',
    vision: true,
    efforts: ['none', 'low', 'medium', 'high', 'max'],
  },
  {
    id: 'gemini-3.5-flash-lite',
    provider: 'gemini-proxy',
    name: 'Gemini 3.5 Flash Lite',
    description: '轻量多模态 · 速度快',
    vision: true,
    efforts: ['none', 'low', 'medium', 'high', 'max'],
  },
  {
    id: 'gemini-3.1-flash-lite',
    provider: 'gemini-proxy',
    name: 'Gemini 3.1 Flash Lite',
    description: '轻量多模态 · 速度快',
    vision: true,
    efforts: ['none', 'low', 'medium', 'high', 'max'],
  },
  {
    id: 'gemma-4-31b-it',
    provider: 'gemini-proxy',
    name: 'Gemma 4 31B IT',
    description: '开源指令模型 · 支持读图',
    vision: true,
    efforts: ['none', 'low', 'medium', 'high', 'max'],
  },
  {
    id: 'gemma-4-26b-a4b-it',
    provider: 'gemini-proxy',
    name: 'Gemma 4 26B A4B IT',
    description: '开源 MoE 指令模型 · 支持读图',
    vision: true,
    efforts: ['none', 'low', 'medium', 'high', 'max'],
  },
  {
    id: 'gemini-3.8-flash-tts',
    provider: 'gemini-proxy',
    name: 'Gemini 3.8 Flash TTS',
    description: '语音合成模型 —— 不适用于回访生成',
    vision: false,
    efforts: ['none'],
  },
  {
    id: 'gemini-3.8-flash-lite-tts',
    provider: 'gemini-proxy',
    name: 'Gemini 3.8 Flash Lite TTS',
    description: '语音合成模型 —— 不适用于回访生成',
    vision: false,
    efforts: ['none'],
  },
  {
    id: 'gemini-2.5-flash-preview-tts',
    provider: 'gemini-proxy',
    name: 'Gemini 2.5 Flash Preview TTS',
    description: '语音合成模型 —— 不适用于回访生成',
    vision: false,
    efforts: ['none'],
  },
  {
    id: 'gemini-3.1-flash-tts-preview',
    provider: 'gemini-proxy',
    name: 'Gemini 3.1 Flash TTS (Preview)',
    description: '语音合成模型 —— 不适用于回访生成',
    vision: false,
    efforts: ['none'],
  },
];

const META_BY_ID = new Map(MODEL_META.map((m) => [m.id, m]));

/** 未知模型的兜底元数据（接口实时返回了文档没收录的新模型时使用） */
function metaForUnknown(id: string, provider: Provider = 'sensenova'): ModelMeta {
  return {
    id,
    name: id,
    description: '平台返回的模型',
    vision: true,
    efforts: ['none', 'low', 'medium', 'high', 'max'],
    provider,
  };
}

function toOption(m: ModelMeta) {
  return {
    id: m.id,
    label: m.name + '（' + m.description + '）',
    name: m.name,
    description: m.description,
    vision: m.vision,
    efforts: m.efforts,
  };
}

/** 内置列表按服务商分桶：选 sensenova 就只给 sensenova 的模型，选 Gemini 就只给 Gemini 的。
 *  以前是一张 20 个模型混在一起的扁平表，gemini 的上游查询一失败，兜底就把 sensenova
 *  的模型一起端出来，用户看到的「gemini 列表里混着 sensenova 模型」就是这么来的。 */
const BUILTIN_BY_PROVIDER: Record<Provider, ReturnType<typeof toOption>[]> = {
  sensenova: MODEL_META.filter((m) => m.provider === 'sensenova').map(toOption),
  'gemini-proxy': MODEL_META.filter((m) => m.provider === 'gemini-proxy').map(toOption),
};

function builtinFor(provider: string) {
  return BUILTIN_BY_PROVIDER[provider as 'sensenova' | 'gemini-proxy'] || BUILTIN_BY_PROVIDER['sensenova'];
}

/** 查询上游模型列表的超时：设置页不该因为上游卡住而打不开 */
const MODELS_FETCH_TIMEOUT_MS = 8000;

/**
 * 拉取当前 API Key 可用的模型列表。
 * 优先走 OpenAI 兼容的 GET /models；失败时回落到内置列表，
 * 并在响应里如实标注来源与错误信息，方便前端提示。
 */
async function fetchAvailableModels(userId: number): Promise<{
  models: { id: string; label: string }[];
  source: 'api' | 'builtin';
  error?: string;
  current?: string;
}> {
  const config = getAiConfig(userId);

  if (config.apiKey && config.baseUrl) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), MODELS_FETCH_TIMEOUT_MS);

    try {
      // 二次校验：设置可能在修复前就已写入，或 DNS 后来被改指向内网。
      // 真正发请求前再核一遍，且不跟随重定向（302 到内网同样是 SSRF）。
      await assertSafeOutboundUrl(config.baseUrl);
      const res = await fetch(config.baseUrl.replace(/\/$/, '') + '/models', {
        headers: { Authorization: 'Bearer ' + config.apiKey },
        signal: controller.signal,
        redirect: 'manual',
      });

      if (res.ok) {
        const body: any = await res.json();
        // OpenAI 格式是 { data: [{ id }] }；部分网关直接返回数组
        const raw: any[] = Array.isArray(body) ? body : body?.data || [];

        const ids = [
          ...new Set(
            raw
              .map((m: any) => (typeof m === 'string' ? m : m?.id))
              .filter((id): id is string => typeof id === 'string' && id.length > 0)
              // 已知模型只留本服务商的（防止网关把另一家的模型混进来）；未知模型保留——
              // 它是从当前网关实时查到的，就是当前服务商的模型
              .filter((id) => {
                const meta = META_BY_ID.get(id);
                return !meta || meta.provider === config.provider;
              })
          ),
        ].sort();

        if (ids.length > 0) {
          // 接口只返回 id；元数据（读图能力/思考等级）用文档目录补全，
          // 文档没收录的新模型给通用兜底
          return {
            models: ids.map((id) =>
              toOption(META_BY_ID.get(id) || metaForUnknown(id, config.provider as Provider))
            ),
            source: 'api',
            current: config.model,
          };
        }
      }
    } catch (err: unknown) {
      return {
        models: builtinFor(config.provider),
        source: 'builtin',
        error: errName(err) === 'AbortError' ? '查询模型列表超时' : errMsg(err) || '无法连接模型服务',
        current: config.model,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return { models: builtinFor(config.provider), source: 'builtin', current: config.model };
}

/** 可用模型列表（设置页下拉框的数据源） */
router.get('/models', async (req: AuthenticatedRequest, res) => {
  try {
    const result = await fetchAvailableModels(req.userId!);
    res.json(result);
  } catch (error: unknown) {
    // 任何意外都不该让设置页打不开
    res.json({
      models: builtinFor(getSetting('ai.provider', req.userId!) || 'sensenova'),
      source: 'builtin',
      error: errMsg(error) || '获取模型列表失败',
    });
  }
});

/**
 * 思考等级白名单 —— 各模型支持的档位不一致（文档确认的全集）：
 * 多数模型 low/medium/high/max，GLM 另有 minimal/xhigh，均可设 none 关闭思考。
 */
// 思考等级白名单来自 shared/schemas.ts（与前端下拉、PUT 校验共用一份）

/** 需要脱敏的键 */
const SECRET_KEYS = ['ai.apiKey', 'ai.geminiProxy.apiKey'];

/**
 * 读取设置。
 * 密钥不回传明文，只给掩码 + 是否已配置，避免接口泄露。
 */
router.get('/', (req: AuthenticatedRequest, res) => {
  try {
    const effective = getAllSettings(req.userId!);

    const payload: Record<string, any> = { ...effective };
    for (const key of SECRET_KEYS) {
      payload[key] = {
        configured: !!effective[key],
        masked: maskSecret(effective[key]),
      };
    }

    res.json({
      settings: payload,
      /** 哪些项被显式覆盖过（未覆盖的走 .env） */
      overridden: Object.keys(getOverrides(req.userId!)),
      meta: {
        effortLevels: EFFORT_LEVELS,
        writableKeys: SETTING_KEYS,
        /** .env / 内置出厂值。前端用它区分「用户改过的」与「只是回显 .env」，
         *  避免一次无脑保存把出厂值全部冻结成覆盖 */
        defaults: getFallbackDefaults(),
      },
    });
  } catch (error: unknown) {
    res.status(500).json({ error: '读取设置失败', message: errMsg(error) });
  }
});

/** 更新设置（只接受白名单键） */
router.put('/', validateBody(settingsPatchSchema), async (req: AuthenticatedRequest, res) => {
  try {
    const body = req.body || {};
    const patch: Record<string, string> = {};
    const auditEntries: Array<[number, string, string | null, string]> = [];

    for (const key of SETTING_KEYS) {
      if (!(key in body)) continue;
      let value = body[key];

      // 密钥：传掩码或空 → 视为"不修改"，避免前端回显后把掩码写进去
      if (SECRET_KEYS.includes(key) && (value === '' || String(value).includes('••'))) {
        if (value === '') patch[key] = ''; // 显式清空
        continue;
      }

      value = String(value ?? '').trim();

      // 值本身的合法性已由 settingsPatchSchema 挡住（同一份约束前端也用），
      // 这里只留需要 IO 的检查：SSRF 探测在下面，白名单在循环上。
      if (key === 'ai.reasoningEffort' && value && !(EFFORT_LEVELS as readonly string[]).includes(value)) {
        return res.status(400).json({ error: '不支持的思考等级: ' + value });
      }
      if (key === 'ai.provider' && value && !(AI_PROVIDERS as readonly string[]).includes(value)) {
        return res.status(400).json({ error: '未知的 AI 服务商: ' + value });
      }
      if (key === 'ai.timeoutMs' && value) {
        const ms = parseInt(value, 10);
        if (!Number.isFinite(ms) || ms < AI_TIMEOUT_MIN_MS || ms > AI_TIMEOUT_MAX_MS) {
          return res.status(400).json({ error: '超时时间需在 5-300 秒之间' });
        }
      }
      // baseUrl 会被服务端真实请求（探测模型列表、转发对话内容），因此必须防 SSRF。
      // 只校验 "以 http(s):// 开头" 挡不住 http://127.0.0.1:3000、
      // http://169.254.169.254/（云元数据）、以及解析到内网的域名 —— 服务端会替
      // 填写者把这些请求原样发出去。
      if ((key === 'ai.baseUrl' || key === 'ai.geminiProxy.baseUrl') && value) {
        try {
          await assertSafeOutboundUrl(value);
        } catch (err: unknown) {
          if (errName(err) === 'UnsafeUrlError') return res.status(400).json({ error: errMsg(err) });
          throw err;
        }
      }
      if ((key === 'ai.model' || key === 'ai.geminiProxy.model') && value.length > 100) {
        return res.status(400).json({ error: '模型名过长' });
      }
      if (key === 'ai.prompt.style' && value.length > 500) {
        return res.status(400).json({ error: '风格偏好不超过 500 字' });
      }

      // 记录旧值用于审计
      const oldValue = readRaw(key, req.userId!) || null;
      if (oldValue !== value) {
        // 密钥绝不能明文入库：审计日志的可见面比应用 DB 更广（备份/日志/排错 SQL dump），
        // 任何拿到 settings_audit 的路径都能直接读出历史 Key。改为只留掩码 + changed 标记。
        if (SECRET_KEYS.includes(key)) {
          auditEntries.push([
            req.userId!, key,
            maskSecret(oldValue || ''),
            value === '' ? '（已清空）' : maskSecret(value),
          ]);
        } else {
          auditEntries.push([req.userId!, key, oldValue, value]);
        }
      }

      patch[key] = value;
    }

    if (Object.keys(patch).length === 0) {
      return res.status(400).json({ error: '没有需要更新的设置项' });
    }

    setSettings(patch, req.userId!);
    // 让该账号的 AI 客户端按新配置重建
    bumpConfigVersion(req.userId!);

    // 写入审计日志
    if (auditEntries.length > 0) {
      const stmt = db.prepare(
        `INSERT INTO settings_audit (user_id, key, old_value, new_value, changed_at)
         VALUES (?, ?, ?, ?, datetime('now','+8 hours'))`
      );
      const tx = db.transaction((entries: Array<[number, string, string | null, string]>) => {
        for (const e of entries) stmt.run(...e);
      });
      tx(auditEntries);
    }

    res.json({ success: true, updated: Object.keys(patch) });
  } catch (error: unknown) {
    res.status(500).json({ error: '保存设置失败', message: errMsg(error) });
  }
});

export default router;
