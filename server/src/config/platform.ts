/**
 * 平台接入配置（第三方面板地址、组织/校区/科组 ID）。
 *
 * 全部可由环境变量覆盖，默认值用中性占位，避免把真实部署的域名、校区名与内部 ID 写进仓库。
 * 本地/私有部署请在 .env 中按需配置：
 *   SSO_BASE_URL / BI_BASE_URL / BOSS_BASE_URL / TEACHING_BASE_URL
 *   CAMPUS_ID / CAMPUS_NAME / BRANCH_ID / BRANCH_NAME
 *   DEPT_MATH_ID / DEPT_SCIENCE_ID / DEPT_ARTS_ID
 */

function trimEnv(value: string | undefined): string {
  return (value ?? '').trim();
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

function requireHttps(value: string | undefined, key: string, fallback: string): string {
  const raw = trimEnv(value);
  const url = raw || fallback;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') throw new Error('not https');
  } catch {
    throw new Error(key + ' 必须是合法的 https 地址，当前值：' + url);
  }
  return trimSlash(url);
}

/** 第三方平台地址：默认中性占位，未配置时会在实际请求时连不上，而不是静默指向某个真实租户。 */
export const SSO_BASE = requireHttps(process.env.SSO_BASE_URL, 'SSO_BASE_URL', 'https://login.example.test');
export const BI_BASE = requireHttps(process.env.BI_BASE_URL, 'BI_BASE_URL', 'https://bi.example.test');
export const BOSS_BASE = requireHttps(process.env.BOSS_BASE_URL, 'BOSS_BASE_URL', 'https://boss.example.test');
export const TEACHING_BASE = requireHttps(
  process.env.TEACHING_BASE_URL,
  'TEACHING_BASE_URL',
  'https://teaching.example.test',
);

/** 平台地址里仍是占位域名时说明部署方没在 .env 里配置，实际请求前要拦住并给出可读提示。 */
const PLACEHOLDER_HOSTS = ['example.test', 'example.com'];

export function isPlaceholderPlatformUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return PLACEHOLDER_HOSTS.some((item) => host === item || host.endsWith('.' + item));
  } catch {
    return true;
  }
}

/** 返回仍是占位值的平台地址环境变量名；全部配置好时返回空数组。 */
export function unconfiguredPlatformEnv(): string[] {
  const missing: string[] = [];
  if (isPlaceholderPlatformUrl(SSO_BASE)) missing.push('SSO_BASE_URL');
  if (isPlaceholderPlatformUrl(BI_BASE)) missing.push('BI_BASE_URL');
  if (isPlaceholderPlatformUrl(BOSS_BASE)) missing.push('BOSS_BASE_URL');
  if (isPlaceholderPlatformUrl(TEACHING_BASE)) missing.push('TEACHING_BASE_URL');
  return missing;
}

/** 组织/校区/分公司：部署方在 .env 里配置自己的值。 */
export const DEFAULT_ORG_ID = trimEnv(process.env.CAMPUS_ID) || 'ORG_DEMO';
export const DEFAULT_BRANCH_ID = trimEnv(process.env.BRANCH_ID) || 'BRANCH_DEMO';
export const DEFAULT_BRANCH_NAME = trimEnv(process.env.BRANCH_NAME) || '示例分公司';
export const DEFAULT_CAMPUS_NAME = trimEnv(process.env.CAMPUS_NAME) || '示例学习中心';

/** 科组维度 ID。 */
export const DEPT_MATH_ID = trimEnv(process.env.DEPT_MATH_ID) || 'DEPT_MATH';
export const DEPT_SCIENCE_ID = trimEnv(process.env.DEPT_SCIENCE_ID) || 'DEPT_SCIENCE';
export const DEPT_ARTS_ID = trimEnv(process.env.DEPT_ARTS_ID) || 'DEPT_ARTS';
