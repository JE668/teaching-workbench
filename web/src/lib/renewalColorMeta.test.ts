import { describe, expect, it } from 'vitest';
import { SUBJECT_COLOR_META, subjectColorMeta } from './renewal';

describe('续科率染色元数据', () => {
  it('三种颜色各有标签和十六进制色', () => {
    expect(subjectColorMeta('purple').hex).toBe('#8b5cf6');
    expect(subjectColorMeta('green').hex).toBe('#16a34a');
    expect(subjectColorMeta('none').label).toBe('未续');
  });

  it('字段缺失或未知值回落到「未续」，不抛错', () => {
    expect(subjectColorMeta(undefined)).toEqual(SUBJECT_COLOR_META.none);
    expect(subjectColorMeta(null)).toEqual(SUBJECT_COLOR_META.none);
    expect(subjectColorMeta('violet')).toEqual(SUBJECT_COLOR_META.none);
  });
  it('正常值原样返回', () => {
    expect(subjectColorMeta('purple')).toEqual(SUBJECT_COLOR_META.purple);
  });
});
