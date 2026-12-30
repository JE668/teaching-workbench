/**
 * AI 错误描述（面向前端）
 */

import { getAiConfig } from '../../config/settings.js';

// This file uses getAiConfig which is exported from settings.ts

export function describeAiError(error: any, userId = 0): { httpStatus: number; message: string } {
  const name = error?.name || '';
  const raw = error?.message || '';
  const status = error?.status;

  // 排队超时：前序生成把闸门占死了，快速失败并提示（区别于单次调用超时）
  if (name === 'AiQueueTimeoutError') {
    return { httpStatus: 503, message: raw };
  }

  // 流式空闲中断：上游中途挂住不发 chunk，watchdog abort 释放并发槽
  if (name === 'AiStreamIdleError') {
    return { httpStatus: 504, message: raw };
  }

  if (name === 'APIConnectionTimeoutError' || /timed?\s*out/i.test(raw)) {
    return {
      httpStatus: 504,
      message:
        'AI 生成超时（' +
        Math.round(getAiConfig(userId).timeoutMs / 1000) +
        '秒）。可稍后重试，或把 reasoning_effort 调为 none 以加快速度。',
    };
  }

  if (name === 'APIConnectionError') {
    return {
      httpStatus: 502,
      message: '无法连接到 AI 服务，请检查服务器网络或 BASE_URL 配置。',
    };
  }

  if (status === 401 || status === 403) {
    return {
      httpStatus: 502,
      message: 'API Key 无效或无权限，请在设置页中检查。',
    };
  }

  if (status === 429) {
    return {
      httpStatus: 429,
      message: '请求过于频繁或额度不足，请稍后重试。',
    };
  }

  if (status === 400) {
    return { httpStatus: 502, message: '请求被模型拒绝：' + raw };
  }

  if (typeof status === 'number' && status >= 500) {
    return {
      httpStatus: 502,
      message: 'AI 服务暂时不可用（HTTP ' + status + '），请稍后重试。',
    };
  }

  if (/API_KEY 未配置/.test(raw)) {
    return { httpStatus: 500, message: raw };
  }

  return { httpStatus: 500, message: raw || '未知错误' };
}
