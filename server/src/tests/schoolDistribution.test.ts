import './setup.js';
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { startServer, stopServer, req, createUser, userIdOf } from './helpers.js';
import { db } from '../config/database.js';
import { renewalDb } from '../renewal/db.js';
import { normalizeSchoolName, getSchoolDistribution, parseRosterWorkbook } from '../operations/schoolDistribution.js';

before(async () => {
  await startServer();
});
after(async () => {
  await stopServer();
});

function seedReport(userId: number, month: string): number {
  const result = renewalDb
    .prepare('INSERT INTO renewal_report (file_name, file_hash, stat_month, uploaded_by) VALUES (?, ?, ?, ?)')
    .run('school ' + month, 'school:' + month, month, userId);
  return Number(result.lastInsertRowid);
}

function seedStudent(
  reportId: number,
  id: string,
  name: string,
  school: string,
  grade: string,
  status: string,
  manager: string,
) {
  renewalDb
    .prepare(
      'INSERT INTO renewal_student_register (report_id, snapshot_dt, student_id, student_name, school, grade, student_status, manager) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(reportId, '2026-12-18', id, name, school, grade, status, manager);
}

function seedStatus(ownerId: number, studentId: string, productType: string) {
  renewalDb
    .prepare(
      "INSERT INTO renewal_subject_status_month (owner_id, stat_month, student_id, subject, product_type) VALUES (?, '2026-12', ?, '数学', ?)",
    )
    .run(ownerId, studentId, productType);
}

function seedPerf(
  reportId: number,
  uploadedBy: number,
  student: string,
  newAmount: number,
  renewAmount: number,
  refund: number,
) {
  renewalDb
    .prepare(
      "INSERT INTO renewal_live_perf (report_id, uploaded_by, stat_month, student, new_amount, renew_amount, refund_amount) VALUES (?, ?, '2026-12', ?, ?, ?, ?)",
    )
    .run(reportId, uploadedBy, student, newAmount, renewAmount, refund);
}

function seedRoster(ownerId: number, school: string, counts: Record<number, number>) {
  const ins = renewalDb.prepare(
    "INSERT OR REPLACE INTO renewal_school_roster (owner_id, school, grade_index, count, source_file) VALUES (?, ?, ?, ?, 'test.xlsx')",
  );
  for (const [index, count] of Object.entries(counts)) ins.run(ownerId, school, Number(index), count);
}

/** BOSS 学生名单（在读学校分布的唯一学生来源）：personalized = 个性化在读，classActive = 班课在读。 */
function seedBossStudent(
  ownerId: number,
  studentId: string,
  name: string,
  school: string,
  grade: string,
  status: string,
  manager: string,
  personalized: boolean,
  classActive: boolean,
) {
  renewalDb
    .prepare(
      "INSERT INTO renewal_boss_student (owner_id, student_id, student_name, school_name, grade_name, manager, status, status_label, personalized, class_active, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '2027-01-01T00:00:00.000Z')",
    )
    .run(ownerId, studentId, name, school, grade, manager, status, status, personalized ? 1 : 0, classActive ? 1 : 0);
}

function makeXlsx(rows: Array<[string, number | string, number | string]>): Promise<Uint8Array> {
  return (async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sheet1');
    ws.addRow(['在校学生人数']);
    ws.addRow(['2026-2027 学年']);
    ws.addRow(['学校', '一年级', '二年级']);
    for (const row of rows) ws.addRow(row);
    return new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);
  })();
}

describe('在读学校分布', () => {
  test('学校名归一去掉作废/缺省/空白等占位后缀', () => {
    assert.equal(normalizeSchoolName('中港英文学校（作废）（作废）'), '中港英文学校');
    assert.equal(normalizeSchoolName('江门广雅学校（-）'), '江门广雅学校');
    assert.equal(normalizeSchoolName(' 中山市第一中学（-） '), '中山市第一中学');
    assert.equal(normalizeSchoolName(null), '');
  });

  test('按学生 ID 聚合在读/停课/结课，产品与业绩只算在读学生', () => {
    const ownerId = 9001;
    const reportId = seedReport(ownerId, '2026-12');
    // 学生名单来自 BOSS（renewal_boss_student），不再使用 BI 在册明细
    seedBossStudent(ownerId, 'S1', '学生甲', '示例中学（作废）', '初一', '上课中', '学管甲', true, false);
    seedBossStudent(ownerId, 'S2', '学生乙', '示例中学', '初二', '上课中', '学管乙', true, false);
    seedBossStudent(ownerId, 'S3', '学生丙', '示例中学', '初一', '停课', '学管甲', true, false);
    seedBossStudent(ownerId, 'S4', '学生丁', '另一中学', '高一', '结课', '学管甲', true, false);
    seedBossStudent(ownerId, 'S5', '学生戊', '示例中学', '初二', '上课中', '学管甲', true, false);
    seedStatus(ownerId, 'S1', '1对1');
    seedStatus(ownerId, 'S2', '1对多');
    seedStatus(ownerId, 'S3', '1对1');
    seedStatus(ownerId, 'S5', '1对1');
    seedStatus(ownerId, 'S5', '1对多');
    seedPerf(reportId, ownerId, '学生甲', 1000, 200, 100);
    seedPerf(reportId, ownerId, '学生丙', 9999, 0, 0);
    seedRoster(ownerId, '示例中学', { 6: 100, 7: 50 });

    const dist = getSchoolDistribution(ownerId);
    assert.equal(dist.totals.enrolled, 5);
    assert.equal(dist.totals.status.active, 3);
    assert.equal(dist.totals.status.paused, 1);
    assert.equal(dist.totals.status.finished, 1);
    assert.equal(dist.totals.students, 3);
    const school = dist.schools.find((row) => row.school === '示例中学')!;
    assert.equal(school.students, 3);
    assert.equal(school.enrolled, 4);
    assert.equal(school.product.oneOnOne, 1);
    assert.equal(school.product.oneToMany, 1);
    assert.equal(school.product.both, 1);
    assert.equal(school.managers, 2);
    assert.equal(school.newAmount, 1000);
    assert.equal(school.renewAmount, 200);
    assert.equal(school.refundAmount, 100);
    assert.equal(school.netAmount, 1100);
    // 分母只统计有在读学生的年级：初一 100 + 初二 50
    assert.equal(school.roster, 150);
    assert.equal(dist.totals.rosterTotal, 150);
    assert.equal(dist.totals.penetration, Math.round((3 / 150) * 10000) / 10000);
    assert.equal(dist.byProduct.find((row) => row.product === '1对1')!.students, 1);
    assert.equal(dist.byProduct.find((row) => row.product === '1对多')!.students, 1);
    assert.equal(dist.byProduct.find((row) => row.product === '两者都有')!.students, 1);
    assert.equal(dist.boss.matched, 1);
    assert.equal(dist.boss.total, 2);
  });

  test('头部集中度与规模分层按在读学生计算', () => {
    const ownerId = 9002;
    for (let i = 0; i < 8; i++)
      seedBossStudent(ownerId, 'S' + i, '学生' + i, '学校' + i, '高一', '上课中', '学管甲', true, false);
    for (let i = 0; i < 3; i++)
      seedBossStudent(ownerId, 'T' + i, '其他' + i, '学校' + i, '高一', '上课中', '学管甲', true, false);
    seedBossStudent(ownerId, 'Z1', '单校', '长尾学校', '高一', '上课中', '学管甲', true, false);

    const dist = getSchoolDistribution(ownerId);
    assert.equal(dist.totals.schools, 9);
    // 所有学校在读都不超过 9 人，长尾学校数就是学校总数
    assert.equal(dist.totals.longTail, 9);
    // 9 所学校前 10% 取 1 所，最大单校 2 人，在读合计 12 人：2 / 12
    assert.equal(dist.totals.topShare, Math.round((2 / 12) * 10000) / 10000);
    const tierNames = dist.byTier.map((row) => row.tier);
    assert.deepEqual(tierNames, ['1人', '2-9人']);
    assert.equal(dist.byTier[0].schools, 6);
    assert.equal(dist.byTier[0].students, 6);
    assert.equal(dist.byTier[1].schools, 3);
    assert.equal(dist.byTier[1].students, 6);
  });

  test('parseRosterWorkbook 解析表头、缺省 - 记 0，并归一学校名', async () => {
    const cells = await parseRosterWorkbook(
      await makeXlsx([
        ['示例中学（-）', 120, 80],
        ['另一中学', '-', 45],
      ]),
    );
    assert.equal(cells.length, 2);
    assert.equal(cells[0].school, '示例中学');
    assert.deepEqual(cells[0].counts.slice(0, 3), [120, 80, 0]);
    assert.equal(cells[1].school, '另一中学');
    assert.equal(cells[1].counts[0], 0);
    assert.equal(cells[1].counts[1], 45);
  });
});

describe('班课学生合并与产品筛选', () => {
  test('班课在读学生按学生 ID 并入，支持全部/个性化/班课/个性化+班课筛选', () => {
    const ownerId = 9003;
    // P1 只个性化；X1 个性化 + 班课；B1 纯班课；B2 班课已结课（不计入在读）
    seedBossStudent(ownerId, 'P1', '个性化甲', '示例中学', '初一', '上课中', '学管甲', true, false);
    seedBossStudent(ownerId, 'X1', '双修丙', '另一中学', '高一', '上课中', '学管乙', true, true);
    seedBossStudent(ownerId, 'B1', '班课乙', '示例中学', '初二', '上课中', '学管甲', false, true);
    seedBossStudent(ownerId, 'B2', '历史班课丁', '示例中学', '初二', '结课', '学管甲', false, true);
    seedStatus(ownerId, 'P1', '1对1');
    seedStatus(ownerId, 'X1', '1对1');

    const all = getSchoolDistribution(ownerId, null, 'all');
    assert.equal(all.totals.students, 3);
    assert.equal(all.totals.product.classOnly, 1);
    assert.equal(all.totals.product.personalizedAndClass, 1);
    assert.equal(all.totals.product.oneOnOne, 1);
    assert.equal(all.source.bossStudent, true);
    const productNames = all.byProduct.map((row) => row.product);
    assert.ok(productNames.includes('班课'));
    assert.ok(productNames.includes('个性化+班课'));

    const personalized = getSchoolDistribution(ownerId, null, 'personalized');
    assert.equal(personalized.totals.students, 2);
    const classOnly = getSchoolDistribution(ownerId, null, 'class');
    assert.equal(classOnly.totals.students, 2);
    const both = getSchoolDistribution(ownerId, null, 'both');
    assert.equal(both.totals.students, 1);
    assert.equal(both.schools[0].school, '另一中学');
  });
});
describe('在读学校分布接口', () => {
  test('未登录访问返回 401', async () => {
    const res = await req('GET', '/api/operations/school-distribution');
    assert.equal(res.status, 401);
  });

  test('上传在校生 Excel 后渗透率出现，普通用户不能上传/清空', async () => {
    const token = await createUser('school-admin');
    const userId = userIdOf(token);
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(userId);
    seedBossStudent(userId, 'A1', '学生甲', '示例中学', '一年级', '上课中', '学管甲', true, false);
    seedBossStudent(userId, 'A2', '学生乙', '示例中学', '二年级', '上课中', '学管甲', true, false);

    const empty = await req('GET', '/api/operations/school-distribution', { token });
    assert.equal(empty.status, 200);
    assert.equal(empty.body.totals.students, 2);
    assert.equal(empty.body.totals.penetration, null);
    assert.equal(empty.body.roster.importedAt, null);

    const other = await createUser('school-normal');
    const upload = await req('POST', '/api/operations/school-distribution/roster', {
      token: other,
      raw: (() => {
        const fd = new FormData();
        fd.append('file', new Blob([new Uint8Array([0x50, 0x4b])], { type: '' }), 'x.xlsx');
        return fd;
      })(),
    });
    assert.equal(upload.status, 403);

    const bytes = await makeXlsx([['示例中学', 10, 20]]);
    const fd = new FormData();
    fd.append(
      'file',
      new Blob([bytes as any], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      '在校生人数.xlsx',
    );
    const uploaded = await req('POST', '/api/operations/school-distribution/roster', { token, raw: fd });
    assert.equal(uploaded.status, 200);
    assert.equal(uploaded.body.ok, true);
    assert.equal(uploaded.body.schools, 1);

    const after = await req('GET', '/api/operations/school-distribution', { token });
    assert.equal(after.status, 200);
    assert.equal(after.body.totals.rosterTotal, 30);
    assert.equal(after.body.totals.penetration, Math.round((2 / 30) * 10000) / 10000);
    assert.equal(after.body.schools[0].roster, 30);
    assert.deepEqual(after.body.roster.missingSchools, []);

    const cleared = await req('DELETE', '/api/operations/school-distribution/roster', { token });
    assert.equal(cleared.status, 200);
    const final = await req('GET', '/api/operations/school-distribution', { token });
    assert.equal(final.body.totals.penetration, null);
  });
});
