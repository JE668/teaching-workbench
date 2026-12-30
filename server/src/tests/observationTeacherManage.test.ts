import './setup.js';
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, req, createUser } from './helpers.js';
let token = '';
let otherToken = '';
before(async () => {
  await startServer();
  token = await createUser('teacher-manage');
  otherToken = await createUser('teacher-manage-other');
});
after(async () => {
  await stopServer();
});
async function createTeacher(name: string) {
  const r = await req('POST', '/api/teachers', { token, body: { name } });
  assert.equal(r.status, 200);
  return r.body.teacher.id as number;
}
describe('听评课老师档案维护', () => {
  test('改名后档案与已有关联听评课记录一起显示新姓名，重名被拒绝', async () => {
    const id = await createTeacher('原名老师');
    await createTeacher('已有同名老师');
    const obs = await req('POST', '/api/observations', {
      token,
      body: {
        teacherId: id,
        topic: '函数',
        lessonType: 'new',
        observedAt: '2026-12-20',
        grade: '初二',
        subject: '数学',
        classNotes: '记录',
      },
    });
    assert.equal(obs.status, 200);
    assert.equal(obs.body.observation.teacherName, '原名老师');
    const renamed = await req('PATCH', '/api/teachers/' + id, { token, body: { name: ' 更正后老师 ' } });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.body.teacher.name, '更正后老师');
    const list = await req('GET', '/api/observations?page=1', { token });
    assert.equal(list.status, 200);
    assert.equal(list.body.observations[0].teacherName, '更正后老师');
    const duplicate = await req('PATCH', '/api/teachers/' + id, { token, body: { name: '已有同名老师' } });
    assert.equal(duplicate.status, 409);
    assert.match(duplicate.body.error, /同名/);
    assert.equal((await req('PATCH', '/api/teachers/' + id, { token, body: { name: '   ' } })).status, 400);
  });
  test('已有听评课引用的老师不可删除，未引用的错误档案可删', async () => {
    const used = await createTeacher('有记录老师');
    const empty = await createTeacher('重复档案');
    const obs = await req('POST', '/api/observations', {
      token,
      body: {
        teacherId: used,
        topic: '几何',
        lessonType: 'new',
        observedAt: '2026-12-20',
        grade: '初二',
        subject: '数学',
        classNotes: '记录',
      },
    });
    assert.equal(obs.status, 200);
    const blocked = await req('DELETE', '/api/teachers/' + used, { token });
    assert.equal(blocked.status, 409);
    assert.match(blocked.body.error, /还有 1 条听评课记录/);
    assert.equal(
      (await req('GET', '/api/teachers', { token })).body.teachers.some((t: { id: number }) => t.id === used),
      true,
    );
    const removed = await req('DELETE', '/api/teachers/' + empty, { token });
    assert.equal(removed.status, 200);
    assert.equal(removed.body.success, true);
    assert.equal(
      (await req('GET', '/api/teachers', { token })).body.teachers.some((t: { id: number }) => t.id === empty),
      false,
    );
  });
  test('不能改名、删除或复用其他账号的同名老师', async () => {
    const id = await createTeacher('跨账号老师');
    assert.equal(
      (await req('PATCH', '/api/teachers/' + id, { token: otherToken, body: { name: '冒改' } })).status,
      404,
    );
    assert.equal((await req('DELETE', '/api/teachers/' + id, { token: otherToken })).status, 404);
    assert.equal((await req('PATCH', '/api/teachers/' + id, { token, body: { name: '合法姓名' } })).status, 200);
    assert.equal(
      (await req('GET', '/api/teachers', { token: otherToken })).body.teachers.some(
        (t: { name: string }) => t.name === '合法姓名',
      ),
      false,
    );
  });
});
