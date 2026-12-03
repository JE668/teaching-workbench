import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import SubjectRenewalTable from './SubjectRenewalTable';
import type { SubjectRenewalOverview, SubjectRenewalRow } from '../../lib/renewal';

function makeRow(overrides: Partial<SubjectRenewalRow> = {}): SubjectRenewalRow {
  return {
    studentId: 'S001',
    studentName: '学生A',
    teacher: '张老师',
    teacherNo: 'T001',
    manager: '李学管',
    grade: '初二',
    subjectGroup: '数学组',
    subject: '数学',
    remainingHours: 12,
    remainingSegment: '12-24小时',
    lastMonthSubjectStatus: '在读',
    courseProduct: '1对1',
    subjectRenewed: 0,
    studentRenewed: 0,
    renewProduct: '未知',
    renewHours: 0,
    color: 'none',
    matchedStudent: true,
    sourceRow: 2,
    ...overrides,
  };
}

function makeOverview(rows: SubjectRenewalRow[]): SubjectRenewalOverview {
  const students = new Set(rows.map(r => r.studentId));
  return {
    reportId: 1,
    rows,
    summary: {
      rows: rows.length,
      students: students.size,
      multiSubjectStudents: 1,
      purpleRows: rows.filter(r => r.color === 'purple').length,
      purpleStudents: new Set(rows.filter(r => r.color === 'purple').map(r => r.studentId)).size,
      greenRows: rows.filter(r => r.color === 'green').length,
      greenStudents: new Set(rows.filter(r => r.color === 'green').map(r => r.studentId)).size,
      noneRows: rows.filter(r => r.color === 'none').length,
      unknownRows: rows.filter(r => r.subjectRenewed === null).length,
      renewedStudents: 1,
      matchedStudents: new Set(rows.filter(r => r.matchedStudent).map(r => r.studentId)).size,
    },
    bySubject: [{ subject: '数学', rows: rows.length, purple: 1, green: 1, none: 1 }],
  };
}

const ROWS = [
  makeRow({ subject: '数学', subjectRenewed: 1, studentRenewed: 1, color: 'purple', sourceRow: 2 }),
  makeRow({ subject: '英语', subjectRenewed: 0, studentRenewed: 1, color: 'green', sourceRow: 3 }),
  makeRow({ studentId: 'S002', studentName: '学生B', subject: '物理', subjectRenewed: null, studentRenewed: null, color: 'none', matchedStudent: false, sourceRow: 4 }),
];

const FOOTER_COURSE = '显示 1–3 / 3 个科次 · 紫色优先于绿色，两色互斥';
// 单条结果时页脚附带「已筛选」注记
/** 单条结果时页脚附带「已筛选」注记，用正则匹配避开文本节点拼接 */
const FOOTER_SINGLE = /\u663e\u793a 1\u20131 \/ 1 \u4e2a\u79d1\u6b21.*\u5df2\u7b5b\u9009.*\u4e92\u65a5/;

function toCourseMode() {
  return screen.getByRole('button', { name: '按科次' });
}

describe('续科率染色表', () => {
  it('分段条给出科次构成与按人计的口径', () => {
    render(<SubjectRenewalTable overview={makeOverview(ROWS)} />);
    expect(screen.getByText('续科率 · 科次构成')).toBeInTheDocument();
    expect(screen.getAllByText('紫 · 该科已续').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('各科目染色分布')).toBeInTheDocument();
  });

  it('默认学生聚合：一人一行，多科收成科目 chips', () => {
    render(<SubjectRenewalTable overview={makeOverview(ROWS)} />);
    expect(screen.getAllByText('学生A')).toHaveLength(1);
    expect(screen.getByTitle('数学 · 张老师 · 12 课时')).toBeInTheDocument();
    expect(screen.getByTitle('英语 · 张老师 · 12 课时')).toBeInTheDocument();
    expect(screen.getByText('显示 1–2 / 2 名学生 · 紫色优先于绿色，两色互斥')).toBeInTheDocument();
  });

  it('切到按科次后逐行展示并给出整生续费列', async () => {
    const user = userEvent.setup();
    render(<SubjectRenewalTable overview={makeOverview(ROWS)} />);
    await user.click(toCourseMode());
    expect(screen.getAllByText('学生A')).toHaveLength(2);
    expect(screen.getByText('整生续费')).toBeInTheDocument();
    expect(screen.getByText(FOOTER_COURSE)).toBeInTheDocument();
  });

  it('续科未知的那一行显式提示未匹配，不给它染绿', async () => {
    const user = userEvent.setup();
    render(<SubjectRenewalTable overview={makeOverview(ROWS)} />);
    await user.click(toCourseMode());
    // 未匹配的科次在「整生续费」列显式说明，不借用「否」也不染绿
    expect(screen.getByText(/\u7eed\u751f\u7387\u672a\u5339\u914d/)).toBeInTheDocument();
    // 「未知」既出现在筛选 chip，也出现在该行的「续科」列
    expect(screen.getAllByText(/\u672a\u77e5/).length).toBeGreaterThanOrEqual(2);
  });

  it('按紫色筛选取交集，学生聚合下只剩学生A', async () => {
    const user = userEvent.setup();
    render(<SubjectRenewalTable overview={makeOverview(ROWS)} />);
    await user.click(screen.getByRole('button', { name: /^紫 · 该科已续/ }));
    expect(screen.getByText('学生A')).toBeInTheDocument();
    expect(screen.queryByText('学生B')).not.toBeInTheDocument();
    expect(screen.queryByTitle('英语 · 张老师 · 12 课时')).not.toBeInTheDocument();
  });

  it('按未知筛选只剩续科未知行', async () => {
    const user = userEvent.setup();
    render(<SubjectRenewalTable overview={makeOverview(ROWS)} />);
    await user.click(screen.getByRole('button', { name: /^续科未知/ }));
    await user.click(toCourseMode());
    expect(screen.getByText(FOOTER_SINGLE)).toBeInTheDocument();
  });

  it('关键词搜索按学生过滤', async () => {
    const user = userEvent.setup();
    render(<SubjectRenewalTable overview={makeOverview(ROWS)} />);
    await user.type(screen.getByLabelText('搜索学生或老师'), '学生B');
    await user.click(toCourseMode());
    expect(screen.getByText(FOOTER_SINGLE)).toBeInTheDocument();
  });

  it('空数据给出可读空态而不是白屏', () => {
    render(<SubjectRenewalTable overview={makeOverview([])} />);
    expect(screen.getByText('本批次没有续科率科次明细')).toBeInTheDocument();
    expect(screen.queryByText(FOOTER_COURSE)).not.toBeInTheDocument();
  });
});
