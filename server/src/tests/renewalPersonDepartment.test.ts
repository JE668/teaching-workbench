import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb, renewalDb } from '../renewal/db.js';
import {
  DEPARTMENT_NAMES,
  departmentForRole,
  departmentOf,
  loadManualDepartments,
  savePersonDepartments,
  type DepartmentContext,
} from '../renewal/personDepartment.js';

initRenewalDb();

/** 部门归属三层：人工 > 组织名 > 人事主岗位；BOSS 只回学习中心时不能当部门用。 */
const CTX: DepartmentContext = {
  manual: new Map([['甲', '精品课堂部']]),
  managers: new Set(['乙']),
  teachers: new Set(['戊']),
  organizations: new Map([
    ['甲', '学习管理部'],
    ['乙', '小榄龙山学习中心'],
    ['丙', '学习规划部'],
  ]),
};

test('归属优先级：人工 > 组织名 > 学管/老师岗位 > 默认规划部', () => {
  assert.deepEqual(departmentOf('甲', CTX), { department: '精品课堂部', source: 'manual' });
  assert.deepEqual(
    departmentOf('乙', CTX),
    { department: '学习管理部', source: 'role' },
    '学习中心不是部门，继续按学管岗位推断',
  );
  assert.deepEqual(departmentOf('丙', CTX), { department: '学习规划部', source: 'organization' });
  assert.deepEqual(departmentOf('戊', CTX), { department: '个性化教学部', source: 'role' });
  assert.deepEqual(departmentOf('己', CTX), { department: '学习规划部', source: 'role' });
  assert.deepEqual(departmentOf('  ', CTX), { department: '', source: 'none' });
});

test('人事主岗位表：学管/学规/授课/班主任各自归口', () => {
  assert.equal(departmentForRole('学管师'), '学习管理部');
  assert.equal(departmentForRole('学管组长'), '学习管理部');
  assert.equal(departmentForRole('授课老师'), '个性化教学部');
  assert.equal(departmentForRole('学规师'), '学习规划部');
  assert.equal(departmentForRole('学规组长'), '学习规划部');
  assert.equal(departmentForRole('班主任'), '精品课堂部');
  assert.equal(departmentForRole('班主任组长'), '精品课堂部');
  assert.equal(departmentForRole('班课负责人'), '精品课堂部');
  assert.equal(departmentForRole('运营主任', '续费合同'), '学习管理部');
  assert.equal(departmentForRole('运营主任', '新签合同'), '学习规划部');
  assert.equal(departmentForRole('运营主任'), '学习管理部', '没有合同类型时按续费主业务兜底');
  assert.equal(departmentForRole('其他岗位'), '', '不认识的岗位不硬塞部门');
  assert.ok((DEPARTMENT_NAMES as readonly string[]).includes('个性化教学部'));
});

test('岗位原文优先于学管/老师集合，运营主任按合同类型分', () => {
  const ctx: DepartmentContext = {
    manual: new Map(),
    managers: new Set(),
    teachers: new Set(),
    roles: new Map([
      ['甲', '学管组长'],
      ['乙', '授课老师'],
      ['丙', '班主任'],
      ['丁', '运营主任'],
    ]),
    organizations: new Map([['甲', '小榄龙山学习中心']]),
  };
  assert.deepEqual(departmentOf('甲', ctx), { department: '学习管理部', source: 'role' });
  assert.deepEqual(departmentOf('乙', ctx), { department: '个性化教学部', source: 'role' });
  assert.deepEqual(departmentOf('丙', ctx), { department: '精品课堂部', source: 'role' });
  assert.deepEqual(departmentOf('丁', ctx, '续费合同'), { department: '学习管理部', source: 'role' });
  assert.deepEqual(departmentOf('丁', ctx, '新签合同'), { department: '学习规划部', source: 'role' });
});

test('人工设定可保存、清空，并按用户隔离', () => {
  const userA = 99001;
  const userB = 99002;
  renewalDb.prepare('DELETE FROM renewal_person_department WHERE user_id IN (?, ?)').run(userA, userB);
  assert.equal(
    savePersonDepartments(userA, [
      { person: '甲', department: '学习管理部' },
      { person: '乙', department: null },
    ]),
    2,
  );
  const saved = loadManualDepartments(userA);
  assert.equal(saved.get('甲'), '学习管理部');
  assert.equal(saved.has('乙'), false, '空值 = 删除覆盖');
  assert.equal(loadManualDepartments(userB).size, 0, '不同用户互不影响');
  assert.throws(() => savePersonDepartments(userA, [{ person: '丙', department: '不存在部' }]), /未知部门/);
  assert.equal(loadManualDepartments(userA).get('甲'), '学习管理部', '未知部门不落库');
  renewalDb.prepare('DELETE FROM renewal_person_department WHERE user_id IN (?, ?)').run(userA, userB);
});
