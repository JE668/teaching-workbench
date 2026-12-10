import { describe, it, expect } from 'vitest';
import { wan2, yuanSmall } from './money';
import { money, money2 } from './renewal';

describe('看板金额统一两位小数', () => {
  it('万元固定两位，千元级差额不被抹平', () => {
    expect(wan2(3502319.5)).toBe('350.23 万');
    expect(wan2(300000)).toBe('30.00 万');
    expect(wan2(293500)).toBe('29.35 万');
    // 一位小数会把 32.00 / 31.94 都印成 32.0 / 31.9，缺口看上去差了上千
    expect(wan2(319400)).not.toBe(wan2(320000));
  });

  it('百万级不用千分位分隔，避免和表格里的原值混淆', () => {
    expect(wan2(12315800)).toBe('1231.58 万');
  });

  it('缺失与 NaN 一律显示破折号', () => {
    expect(wan2(null)).toBe('—');
    expect(wan2(undefined)).toBe('—');
    expect(wan2(Number.NaN)).toBe('—');
  });

  it('小额回落成元：几百块的代签单不印成 −0.03 万', () => {
    expect(yuanSmall(-320)).toBe('-320 元');
    expect(yuanSmall(5998)).toBe('5,998 元');
    expect(yuanSmall(10000)).toBe('1.00 万');
    expect(yuanSmall(170086.92)).toBe('17.01 万');
  });

  it('续费看板的 money / money2 与经营看板共用同一把尺', () => {
    expect(money(3502319.5)).toBe(wan2(3502319.5));
    expect(money2(3502319.5)).toBe(wan2(3502319.5));
  });
});
