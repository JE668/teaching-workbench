import './setup.js';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeBossStudentRow, isBossStudentActive } from '../operations/schoolBossStudent.js';

describe('BOSS 学生名单归一', () => {
  test('在读状态：上课中 / 新签 算在读，停课 / 结课不算', () => {
    assert.equal(isBossStudentActive({ status: 'CLASSING' }), true);
    assert.equal(isBossStudentActive({ status: 'NEW' }), true);
    assert.equal(isBossStudentActive({ status: 'STOP_CLASS' }), false);
    assert.equal(isBossStudentActive({ status: 'FINISH_CLASS' }), false);
    assert.equal(isBossStudentActive({ statusLabel: '上课中' }), true);
  });

  test('1对多剩余课时在 studentAccount 里，顶层为 0 时也能判定个性化', () => {
    const row = normalizeBossStudentRow(
      {
        id: 'STU1',
        name: '学生甲',
        schoolName: '示例中学',
        gradeName: '高一',
        status: 'CLASSING',
        oneOnOneStatus: 'CLASSING',
        oneOnOneStatusName: '上课中',
        oneOnOneRemainingHour: 0,
        miniRemainingHour: 0,
        studentAccount: { otmRemainingHour: 12, miniRemainingHour: 0 },
      },
      new Set<string>(),
    )!;
    assert.equal(row.personalized, true);
    assert.equal(row.classActive, false);
    assert.equal(row.otmRemainingHour, 12);
    assert.equal(row.statusLabel, '上课中');
  });

  test('班课在读：小班在读名单或小班剩余课时任一命中', () => {
    const inMini = normalizeBossStudentRow(
      { id: 'STU2', name: '学生乙', status: 'CLASSING', schoolName: '示例中学', gradeName: '初一' },
      new Set(['STU2']),
    )!;
    assert.equal(inMini.classActive, true);
    const hourOnly = normalizeBossStudentRow(
      {
        id: 'STU3',
        name: '学生丙',
        status: 'CLASSING',
        miniRemainingHour: 3,
        schoolName: '示例中学',
        gradeName: '初二',
      },
      new Set<string>(),
    )!;
    assert.equal(hourOnly.classActive, true);
  });

  test('缺学生 ID 或姓名的行被丢弃', () => {
    assert.equal(normalizeBossStudentRow({ name: '无学号', status: 'CLASSING' }, new Set()), null);
    assert.equal(normalizeBossStudentRow({ id: 'STU4', status: 'CLASSING' }, new Set()), null);
  });
});
