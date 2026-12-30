import { renewalDb } from './db.js';

/** 看板上的部门筛选顺序：学管在最前，因为首页默认看学管的个性化业绩。 */
export const DEPARTMENT_NAMES = ['学习管理部', '个性化教学部', '学习规划部', '精品课堂部', '其他'] as const;
export type DepartmentSource = 'manual' | 'organization' | 'role' | 'none';

/** 人事主岗位 → 部门。运营主任按合同类型分，见 departmentForRole。 */
export const ROLE_DEPARTMENTS: Record<string, string> = {
  学管师: '学习管理部',
  学管组长: '学习管理部',
  授课老师: '个性化教学部',
  学规师: '学习规划部',
  学规组长: '学习规划部',
  班主任: '精品课堂部',
  班主任组长: '精品课堂部',
  班课负责人: '精品课堂部',
};

export interface DepartmentContext {
  /** 人工设定的覆盖值，优先级最高 */
  manual: Map<string, string>;
  /** BI 续生率里的学管（人事主岗位=学习管理师） */
  managers: Set<string>;
  /** 续科率明细里的授课老师（人事主岗位=教师） */
  teachers: Set<string>;
  /** 人事主岗位原文（如果有）；比学管/老师集合更精确，运营主任要靠它分合同类型 */
  roles?: Map<string, string>;
  /** BOSS 业绩行里的 signStaffOrganization；只有不是学习中心/校区时才当部门用 */
  organizations: Map<string, string>;
}

/** 机构名一律不算部门：BOSS 在 USER 视角把 signStaffOrganization 回成了学习中心。 */
function isOrgName(value: string): boolean {
  return /(学习中心|校区|分公司|集团|事业部|部门)$/.test(value);
}

/** 运营主任续费合同归学管、新签合同归学规；其它岗位一张表查完。 */
export function departmentForRole(role: string, contractType = ''): string {
  const clean = role.trim();
  if (clean === '运营主任') return /新签/.test(contractType) ? '学习规划部' : '学习管理部';
  return ROLE_DEPARTMENTS[clean] ?? '';
}

export function departmentOf(
  person: string,
  ctx: DepartmentContext,
  contractType = '',
): { department: string; source: DepartmentSource } {
  const name = person.trim();
  if (name === '') return { department: '', source: 'none' };
  const manual = ctx.manual.get(name);
  if (manual) return { department: manual, source: 'manual' };
  const org = (ctx.organizations.get(name) ?? '').trim();
  if (org !== '' && !isOrgName(org)) return { department: org, source: 'organization' };
  // 有岗位原文时优先按岗位表：运营主任续费合同归学管、新签合同归学规。
  const roleDept = departmentForRole(ctx.roles?.get(name) ?? '', contractType);
  if (roleDept !== '') return { department: roleDept, source: 'role' };
  // BOSS 没有部门字段、也没有岗位原文时，用两张明细表兜底：
  // 学管师→学习管理部，授课老师→个性化教学部，其余签单人员→学习规划部。
  // 班主任/班课负责人不在 BOSS 字段里，需要在「设置归属」手动设到精品课堂部。
  if (ctx.managers.has(name)) return { department: '学习管理部', source: 'role' };
  if (ctx.teachers.has(name)) return { department: '个性化教学部', source: 'role' };
  return { department: '学习规划部', source: 'role' };
}

export function loadManualDepartments(userId: number): Map<string, string> {
  const rows = renewalDb
    .prepare('SELECT person, department FROM renewal_person_department WHERE user_id = ?')
    .all(userId) as Array<{ person: string; department: string }>;
  return new Map(rows.map((row) => [row.person, row.department]));
}

/** 空字符串 = 删除人工覆盖，回到按岗位推断。返回实际写入的行数。 */
export function savePersonDepartments(
  userId: number,
  rows: Array<{ person: string; department: string | null }>,
): number {
  const upsert = renewalDb.prepare(`
    INSERT INTO renewal_person_department (user_id, person, department)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id, person) DO UPDATE SET department = excluded.department,
      updated_at = datetime('now', '+8 hours')
  `);
  const remove = renewalDb.prepare('DELETE FROM renewal_person_department WHERE user_id = ? AND person = ?');
  let touched = 0;
  const run = renewalDb.transaction(() => {
    for (const row of rows) {
      const person = row.person.trim();
      if (person === '') continue;
      const department = (row.department ?? '').trim();
      if (department === '') {
        remove.run(userId, person);
      } else {
        if (!(DEPARTMENT_NAMES as readonly string[]).includes(department)) {
          throw new Error('未知部门：' + department);
        }
        upsert.run(userId, person, department);
      }
      touched += 1;
    }
  });
  run();
  return touched;
}
