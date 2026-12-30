import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import { getSubjectRenewal } from '../renewal/analytics.js';

/**
 * 续科率染色聚合：紫=该科已续，绿=该科未续但整生已续，未知不染色。
 * 这些用例锁的是「读 + 联表 + 排序」这三件事，不重算任何业务口径。
 */

initRenewalDb();

let seq = 0;
function freshReport(): number {
  seq += 1;
  const r = renewalDb.prepare('INSERT INTO renewal_report (file_name) VALUES (?)').run('t-' + seq);
  return Number(r.lastInsertRowid);
}

function addSubject(
  reportId: number,
  row: {
    studentId: string;
    studentName: string;
    subject?: string;
    subjectRenewed?: number | null;
    teacher?: string;
    remainingHours?: number | null;
    sourceRow: number;
  },
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_subject_detail (
      report_id, student_id, student_name, teacher, teacher_no, manager, grade,
      subject_group, subject, remaining_hours, remaining_segment, last_month_subject_status,
      course_product, subject_renewed, renew_product, renew_hours, source_row
    ) VALUES (?, ?, ?, ?, 'T1', '李学管', '初二', '数学组', ?, ?, '0-12', '在读', '1对1', ?, '未知', 0, ?)
  `,
    )
    .run(
      reportId,
      row.studentId,
      row.studentName,
      row.teacher ?? '张老师',
      row.subject ?? '数学',
      row.remainingHours ?? 10,
      row.subjectRenewed ?? null,
      row.sourceRow,
    );
}

function addStudentDetail(
  reportId: number,
  row: {
    studentId: string;
    studentName: string;
    renewed: number | null;
    sourceRow?: number;
  },
): void {
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_student_detail (
      report_id, student_id, student_name, manager, grade, first_enroll_date,
      enroll_days, coef, type, course_product, class_last1, class_last2, renewed, renew_time, source_row
    ) VALUES (?, ?, ?, '李学管', '初二', '2025-09-01', 400, 1, '个性化', '1对1', 1, 1, ?, NULL, ?)
  `,
    )
    .run(reportId, row.studentId, row.studentName, row.renewed, row.sourceRow ?? 1);
}

test('紫压绿：同一学生数学已续、英语未续但整生已续 → 数学紫、英语绿', () => {
  const id = freshReport();
  addStudentDetail(id, { studentId: 'S1', studentName: '甲', renewed: 1 });
  addSubject(id, { studentId: 'S1', studentName: '甲', subject: '数学', subjectRenewed: 1, sourceRow: 2 });
  addSubject(id, { studentId: 'S1', studentName: '甲', subject: '英语', subjectRenewed: 0, sourceRow: 3 });

  const overview = getSubjectRenewal(id);
  const bySubject = new Map(overview.rows.map((r) => [r.subject, r.color]));
  assert.equal(bySubject.get('数学'), 'purple');
  assert.equal(bySubject.get('英语'), 'green');
  assert.equal(overview.summary.purpleRows, 1);
  assert.equal(overview.summary.greenRows, 1);
  // 整人记紫：一个学生只要一科紫，这名学生不再计绿
  assert.equal(overview.summary.purpleStudents, 1);
  assert.equal(overview.summary.greenStudents, 0);
});

test('续科未知不染色：未知按无色处理并单列计数', () => {
  const id = freshReport();
  addStudentDetail(id, { studentId: 'S2', studentName: '乙', renewed: 1 });
  addSubject(id, { studentId: 'S2', studentName: '乙', subject: '物理', subjectRenewed: null, sourceRow: 2 });

  const overview = getSubjectRenewal(id);
  assert.equal(overview.rows[0].color, 'none', '未知不能当「否」染绿');
  assert.equal(overview.summary.unknownRows, 1);
  assert.equal(overview.summary.greenRows, 0);
});

test('只按学生ID联表：同名不同ID不互相染色', () => {
  const id = freshReport();
  addStudentDetail(id, { studentId: 'S10', studentName: '王伟', renewed: 1 });
  // 续科率里另有一个同名但不同 ID 的学生，续生率里没有他
  addSubject(id, { studentId: 'S99', studentName: '王伟', subject: '数学', subjectRenewed: 0, sourceRow: 2 });

  const overview = getSubjectRenewal(id);
  assert.equal(overview.rows[0].color, 'none', 'ID 不同不能借同名的续费记录染绿');
  assert.equal(overview.rows[0].matchedStudent, false);
  assert.equal(overview.summary.matchedStudents, 0);
});

test('续生率缺行时整批不报错，只标记未匹配', () => {
  const id = freshReport();
  addSubject(id, { studentId: 'S3', studentName: '丙', subject: '语文', subjectRenewed: 0, sourceRow: 2 });

  const overview = getSubjectRenewal(id);
  assert.equal(overview.rows.length, 1);
  assert.equal(overview.rows[0].matchedStudent, false);
  assert.equal(overview.rows[0].color, 'none');
  assert.equal(overview.summary.renewedStudents, 0);
});

test('空报表返回空结构，不抛错', () => {
  const id = freshReport();
  const overview = getSubjectRenewal(id);
  assert.equal(overview.rows.length, 0);
  assert.equal(overview.summary.rows, 0);
  assert.equal(overview.summary.students, 0);
  assert.deepEqual(overview.bySubject, []);
});

test('科目分布按科次降序，且紫绿未续三段之和等于科次数', () => {
  const id = freshReport();
  addStudentDetail(id, { studentId: 'S4', studentName: '丁', renewed: 1 });
  addStudentDetail(id, { studentId: 'S5', studentName: '戊', renewed: 0 });
  addSubject(id, { studentId: 'S4', studentName: '丁', subject: '数学', subjectRenewed: 1, sourceRow: 2 });
  addSubject(id, { studentId: 'S5', studentName: '戊', subject: '数学', subjectRenewed: 0, sourceRow: 3 });
  addSubject(id, { studentId: 'S5', studentName: '戊', subject: '英语', subjectRenewed: 0, sourceRow: 4 });

  const overview = getSubjectRenewal(id);
  assert.equal(overview.bySubject[0].subject, '数学');
  for (const item of overview.bySubject) {
    assert.equal(item.purple + item.green + item.none, item.rows);
  }
});
