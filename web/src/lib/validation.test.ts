import { describe, it, expect } from 'vitest';
import { validatePayload } from './validation';
import { settingsPatchSchema, observationCreateSchema } from '@shared/schemas.js';

describe('前端提交前校验（与后端共用 shared/schemas.ts）', () => {
  it('合法设置通过，且保留白名单外的额外键', () => {
    const r = validatePayload(settingsPatchSchema, {
      'ai.provider': 'gemini-proxy',
      'ai.timeoutMs': '45000',
      'ai.prompt.style': '温和一点',
      somethingElse: 1,
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect((r.data as Record<string, unknown>).somethingElse).toBe(1);
  });

  it('非法思考等级当场被拦，文案与后端一致', () => {
    const r = validatePayload(settingsPatchSchema, { 'ai.reasoningEffort': 'ultra-max' });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.message).toMatch(/思考等级/);
      expect(r.field).toBe('ai.reasoningEffort');
    }
  });

  it('超时越界被拦：100ms 与 999999ms', () => {
    expect(validatePayload(settingsPatchSchema, { 'ai.timeoutMs': '100' }).ok).toBe(false);
    expect(validatePayload(settingsPatchSchema, { 'ai.timeoutMs': '999999' }).ok).toBe(false);
    expect(validatePayload(settingsPatchSchema, { 'ai.timeoutMs': '300000' }).ok).toBe(true);
    expect(validatePayload(settingsPatchSchema, { 'ai.timeoutMs': '5000' }).ok).toBe(true);
  });

  it('空串表示「清掉覆盖」，不触发数值/枚举约束', () => {
    const r = validatePayload(settingsPatchSchema, {
      'ai.timeoutMs': '',
      'ai.provider': '',
      'ai.reasoningEffort': '',
    });
    expect(r.ok).toBe(true);
  });

  it('数字型入参也接受（表单有时直接给 number）', () => {
    expect(validatePayload(settingsPatchSchema, { 'ai.timeoutMs': 60000 }).ok).toBe(true);
  });

  it('模型名过长被拦', () => {
    const r = validatePayload(settingsPatchSchema, { 'ai.model': 'x'.repeat(101) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/模型名过长/);
  });

  it('风格偏好超过 500 字被拦', () => {
    const r = validatePayload(settingsPatchSchema, { 'ai.prompt.style': '字'.repeat(501) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/500/);
  });

  it('听评课缺少课题时给出中文提示与字段名', () => {
    const r = validatePayload(observationCreateSchema, { topic: '   ' });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.message).toBe('请填写课题');
      expect(r.field).toBe('topic');
    }
  });

  it('听评课合法载荷通过，courseId 允许 null', () => {
    const r = validatePayload(observationCreateSchema, {
      topic: '二次函数复习',
      courseId: null,
      teacherId: 3,
      status: 'draft',
    });
    expect(r.ok).toBe(true);
  });
});
