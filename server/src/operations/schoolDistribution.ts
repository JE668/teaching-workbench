import ExcelJS from 'exceljs';
import { renewalDb } from '../renewal/db.js';

/**
 * 在读学校分布：独立看板，回答「我们的学生在哪些学校、哪些年级、哪个学段」。
 *
 * 口径（用户确认）：
 * - 学生与学校信息只来自 BI 在册学生明细（renewal_student_register），按 student_id 关联；
 * - 产品结构来自 BI 科目状态月快照（renewal_subject_status_month），按 student_id 关联；
 * - 业绩来自 BOSS 个人业绩（renewal_live_perf），BOSS 只有学生姓名没有学号，
 *   所以只能按姓名与在册学生对上，匹配率单独标注；
 * - 学校在校生人数（渗透率分母）来自用户上传的 Excel，存 renewal_school_roster，
 *   是本页唯一非 BI/BOSS 的数据源。
 */

export const GRADE_NAMES = [
  '一年级',
  '二年级',
  '三年级',
  '四年级',
  '五年级',
  '六年级',
  '初一',
  '初二',
  '初三',
  '高一',
  '高二',
  '高三',
] as const;

export type Segment = '小学' | '初中' | '高中';

export const GRADE_SEGMENT: Record<string, Segment> = {
  一年级: '小学',
  二年级: '小学',
  三年级: '小学',
  四年级: '小学',
  五年级: '小学',
  六年级: '小学',
  初一: '初中',
  初二: '初中',
  初三: '初中',
  高一: '高中',
  高二: '高中',
  高三: '高中',
};

export interface GradeRow {
  grade: string;
  students: number;
  roster: number | null;
  rate: number | null;
}

export interface SegmentRow {
  segment: Segment;
  students: number;
  roster: number | null;
  rate: number | null;
}

export interface ProductRow {
  product: string;
  students: number;
  share: number;
}

export interface TierRow {
  tier: string;
  schools: number;
  students: number;
}

export interface ParetoPoint {
  school: string;
  students: number;
  cumulative: number;
  cumulativeShare: number;
}

export interface SchoolRow {
  school: string;
  /** 在读学生数（去重学生） */
  students: number;
  /** 全部在册学生数（含停课/待开课） */
  enrolled: number;
  byGrade: number[];
  segment: Record<Segment, number>;
  product: { oneOnOne: number; oneToMany: number; both: number; classOnly: number; personalizedAndClass: number };
  managers: number;
  roster: number | null;
  rosterByGrade: number[] | null;
  penetration: number | null;
  share: number;
  tier: string;
  /** BOSS 业绩（按姓名匹配） */
  newAmount: number;
  renewAmount: number;
  refundAmount: number;
  netAmount: number;
}

export interface RosterInfo {
  importedAt: string | null;
  file: string | null;
  schools: number;
  /** 在册学生里学校名在 Excel 中找不到的学校 */
  missingSchools: string[];
}

export interface SchoolDistribution {
  month: string | null;
  snapshotDate: string | null;
  reportId: number | null;
  generatedAt: string;
  totals: {
    students: number;
    enrolled: number;
    schools: number;
    managers: number;
    peakGrade: { grade: string; students: number } | null;
    /** 头部集中度：前 10% 学校的学生占比 */
    topShare: number;
    /** 长尾学校：在读 <= 9 人的学校数 */
    longTail: number;
    largest: { school: string; students: number } | null;
    rosterTotal: number | null;
    penetration: number | null;
    product: { oneOnOne: number; oneToMany: number; both: number; classOnly: number; personalizedAndClass: number };
    status: { active: number; paused: number; pending: number };
  };
  byGrade: GradeRow[];
  bySegment: SegmentRow[];
  byProduct: ProductRow[];
  byTier: TierRow[];
  pareto: ParetoPoint[];
  schools: SchoolRow[];
  roster: RosterInfo;
  boss: { matched: number; total: number; syncedAt: string | null };
  source: { register: boolean; status: boolean; boss: boolean; miniClass?: boolean };
}

function clean(value: string | null | undefined): string {
  return (value ?? '').replace(/[\u3000\s]+/g, ' ').trim();
}

/**
 * 学校名归一：去掉「（作废）」「（-）」「(无效)」这类占位后缀与空白，
 * 用于和 Excel 在校生人数表对齐。BI 里作废/未登记学校常带这些后缀，
 * 而 Excel 表里同一所学校可能写成「江门广雅学校（-）」。
 */
export function normalizeSchoolName(name: string | null | undefined): string {
  return clean(name)
    .replace(/（作废）/g, '')
    .replace(/\(作废\)/g, '')
    .replace(/（-）/g, '')
    .replace(/\(-\)/g, '')
    .replace(/（无效）/g, '')
    .replace(/\(无效\)/g, '')
    .replace(/\s+/g, '')
    .trim();
}

export function segmentOfGrade(grade: string | null | undefined): Segment | null {
  const g = clean(grade);
  return GRADE_SEGMENT[g] ?? null;
}

export function tierOf(students: number): string {
  if (students >= 1000) return '1000+人';
  if (students >= 300) return '300-999人';
  if (students >= 100) return '100-299人';
  if (students >= 50) return '50-99人';
  if (students >= 10) return '10-49人';
  if (students >= 2) return '2-9人';
  return '1人';
}

const TIER_ORDER = ['1人', '2-9人', '10-49人', '50-99人', '100-299人', '300-999人', '1000+人'];

interface RegisterRow {
  student_id: string;
  student_name: string | null;
  grade: string | null;
  manager: string | null;
  school: string | null;
  student_status: string | null;
}

function latestReportWithRegister(
  userId: number,
  requestedReportId?: number | null,
): { id: number; stat_month: string | null } | null {
  const row = (
    requestedReportId
      ? renewalDb
          .prepare(
            `SELECT rt.id, rt.stat_month FROM renewal_report rt
             WHERE rt.id = ? AND rt.uploaded_by = ?
               AND EXISTS (SELECT 1 FROM renewal_student_register r WHERE r.report_id = rt.id)
             LIMIT 1`,
          )
          .get(requestedReportId, userId)
      : renewalDb
          .prepare(
            `SELECT rt.id, rt.stat_month FROM renewal_report rt
             WHERE rt.uploaded_by = ?
               AND EXISTS (SELECT 1 FROM renewal_student_register r WHERE r.report_id = rt.id)
             ORDER BY rt.stat_month DESC, rt.uploaded_at DESC, rt.id DESC LIMIT 1`,
          )
          .get(userId)
  ) as { id: number; stat_month: string | null } | undefined;
  return row ?? null;
}

interface RosterCell {
  school: string;
  counts: number[];
}

function loadRoster(userId: number): {
  cells: Map<string, number[]>;
  importedAt: string | null;
  file: string | null;
  schools: number;
} {
  const rows = renewalDb
    .prepare(
      'SELECT school, grade_index, count, source_file, imported_at FROM renewal_school_roster WHERE owner_id = ?',
    )
    .all(userId) as Array<{
    school: string;
    grade_index: number;
    count: number | null;
    source_file: string | null;
    imported_at: string | null;
  }>;
  const cells = new Map<string, number[]>();
  let importedAt: string | null = null;
  let file: string | null = null;
  for (const row of rows) {
    const key = normalizeSchoolName(row.school);
    if (!key) continue;
    let arr = cells.get(key);
    if (!arr) {
      arr = new Array(GRADE_NAMES.length).fill(0);
      cells.set(key, arr);
    }
    if (row.grade_index >= 0 && row.grade_index < GRADE_NAMES.length) {
      arr[row.grade_index] = row.count ?? 0;
    }
    if (row.imported_at && (!importedAt || row.imported_at > importedAt)) importedAt = row.imported_at;
    if (row.source_file) file = row.source_file;
  }
  return { cells, importedAt, file, schools: cells.size };
}

/** 解析在校生人数 Excel：第 3 行表头，第 4 行起数据，A 列学校，B..M 十二个年级，'-' 视为缺数 */
export async function parseRosterWorkbook(buffer: Uint8Array): Promise<RosterCell[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as Parameters<ExcelJS.Xlsx['load']>[0]);
  const ws = wb.getWorksheet('Sheet1') ?? wb.worksheets[0];
  if (!ws) throw new Error('Excel 里没有工作表');
  const header = ws.getRow(3).values as unknown[];
  const gradeCols: number[] = [];
  for (let c = 2; c < header.length; c++) {
    const text = clean(String(header[c] ?? ''));
    if ((GRADE_NAMES as readonly string[]).includes(text)) gradeCols.push(c);
  }
  if (gradeCols.length === 0) throw new Error('表头里没有找到年级列（一年级…高三）');
  const out: RosterCell[] = [];
  ws.eachRow((row, rowNumber) => {
    if (rowNumber < 4) return;
    const raw = row.getCell(1).value;
    const school = normalizeSchoolName(typeof raw === 'string' ? raw : ((raw as { text?: string } | null)?.text ?? ''));
    if (!school) return;
    const counts = new Array(GRADE_NAMES.length).fill(0);
    gradeCols.forEach((col, i) => {
      const v = row.getCell(col).value;
      const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[,\s]/g, ''));
      if (Number.isFinite(n) && n > 0) counts[i] = n;
    });
    out.push({ school, counts });
  });
  return out;
}

export function saveRoster(userId: number, cells: RosterCell[], sourceFile: string): number {
  const del = renewalDb.prepare('DELETE FROM renewal_school_roster WHERE owner_id = ?');
  const ins = renewalDb.prepare(
    'INSERT OR REPLACE INTO renewal_school_roster (owner_id, school, grade_index, count, source_file, imported_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const now = new Date().toISOString();
  const tx = renewalDb.transaction(() => {
    del.run(userId);
    for (const cell of cells) {
      for (let i = 0; i < GRADE_NAMES.length; i++) {
        ins.run(userId, cell.school, i, cell.counts[i] ?? 0, sourceFile, now);
      }
    }
  });
  tx();
  return cells.length;
}

export function getRosterInfo(userId: number): RosterInfo {
  const { importedAt, file, schools } = loadRoster(userId);
  return { importedAt, file, schools, missingSchools: [] };
}

export function clearRoster(userId: number): void {
  renewalDb.prepare('DELETE FROM renewal_school_roster WHERE owner_id = ?').run(userId);
}

function round(value: number, digits = 4): number {
  const f = Math.pow(10, digits);
  return Math.round(value * f) / f;
}

export type ProductFilter = 'all' | 'personalized' | 'class' | 'both';

export function getSchoolDistribution(
  userId: number,
  requestedReportId?: number | null,
  productFilter: ProductFilter = 'all',
): SchoolDistribution {
  const report = latestReportWithRegister(userId, requestedReportId);
  const register: RegisterRow[] = report
    ? (renewalDb
        .prepare(
          'SELECT student_id, student_name, grade, manager, school, student_status FROM renewal_student_register WHERE report_id = ? ORDER BY id',
        )
        .all(report.id) as RegisterRow[])
    : [];
  const snapshotDate = report
    ? ((
        renewalDb
          .prepare('SELECT MAX(snapshot_dt) AS d FROM renewal_student_register WHERE report_id = ?')
          .get(report.id) as { d: string | null }
      ).d ?? null)
    : null;

  const roster = loadRoster(userId);
  const rosterSchools = new Set(roster.cells.keys());

  // BOSS 小班（班课）在读学生：BI 在册学生明细只含个性化学生，班课学生单独从 BOSS 拉取。
  const miniClassRows = userId
    ? (renewalDb
        .prepare(
          "SELECT student_id, student_name, school_name, grade_name, student_status, manager FROM renewal_boss_mini_class_student WHERE owner_id = ? AND TRIM(COALESCE(student_status, '')) IN ('上课中', '新签', '在读')",
        )
        .all(userId) as Array<{
        student_id: string;
        student_name: string | null;
        school_name: string | null;
        grade_name: string | null;
        student_status: string | null;
        manager: string | null;
      }>)
    : [];
  const miniClassIds = new Set(miniClassRows.map((r) => clean(r.student_id)).filter(Boolean));

  // 产品结构：BI 科目状态月快照（按学生 ID），取有数据的最近一个月
  const statusMonth =
    (
      renewalDb
        .prepare('SELECT MAX(stat_month) AS m FROM renewal_subject_status_month WHERE owner_id = ?')
        .get(userId) as { m: string | null } | undefined
    )?.m ?? null;
  const statusRows: Array<{ student_id: string; product_type: string }> = statusMonth
    ? (renewalDb
        .prepare(
          'SELECT student_id, product_type FROM renewal_subject_status_month WHERE owner_id = ? AND stat_month = ?',
        )
        .all(userId, statusMonth) as Array<{ student_id: string; product_type: string }>)
    : [];
  const productByStudent = new Map<string, Set<string>>();
  for (const row of statusRows) {
    const pid = clean(row.student_id);
    if (!pid) continue;
    const set = productByStudent.get(pid) ?? new Set<string>();
    const type = clean(row.product_type);
    if (type) set.add(type.includes('多') || type.includes('1对多') ? '1对多' : '1对1');
    productByStudent.set(pid, set);
  }

  // BOSS 业绩：按学生姓名与在册学生对上（BOSS 只有姓名）
  const perfMonth =
    (
      renewalDb.prepare('SELECT MAX(stat_month) AS m FROM renewal_live_perf WHERE uploaded_by = ?').get(userId) as
        { m: string | null } | undefined
    )?.m ?? null;
  const perfRows: Array<{
    student: string | null;
    stat_month: string | null;
    new_amount: number | null;
    renew_amount: number | null;
    refund_amount: number | null;
  }> = perfMonth
    ? (renewalDb
        .prepare(
          'SELECT student, stat_month, new_amount, renew_amount, refund_amount FROM renewal_live_perf WHERE uploaded_by = ? AND stat_month = ?',
        )
        .all(userId, perfMonth) as Array<{
        student: string | null;
        stat_month: string | null;
        new_amount: number | null;
        renew_amount: number | null;
        refund_amount: number | null;
      }>)
    : [];
  const perfSyncedAt =
    (
      renewalDb.prepare('SELECT MAX(fetched_at) AS t FROM renewal_live_perf WHERE uploaded_by = ?').get(userId) as
        { t: string | null } | undefined
    )?.t ?? null;
  const perfByStudent = new Map<string, { new: number; renew: number; refund: number }>();
  for (const row of perfRows) {
    const name = clean(row.student);
    if (!name) continue;
    const acc = perfByStudent.get(name) ?? { new: 0, renew: 0, refund: 0 };
    acc.new += Number(row.new_amount ?? 0);
    acc.renew += Number(row.renew_amount ?? 0);
    acc.refund += Math.abs(Number(row.refund_amount ?? 0));
    perfByStudent.set(name, acc);
  }

  // 按学校聚合：个性化（BI 在册明细）+ 班课（BOSS 小班在读）按学生 ID 合并去重
  interface Acc {
    school: string;
    students: number;
    enrolled: number;
    byGrade: number[];
    product: { oneOnOne: number; oneToMany: number; both: number; classOnly: number; personalizedAndClass: number };
    managers: Set<string>;
    newAmount: number;
    renewAmount: number;
    refundAmount: number;
    matchedPerf: Set<string>;
  }
  interface MergedStudent {
    id: string;
    name: string;
    school: string;
    grade: string;
    manager: string;
    status: string;
    personalized: boolean;
    classActive: boolean;
    products: Set<string>;
  }
  const bySchool = new Map<string, Acc>();
  const gradeTotal = new Array(GRADE_NAMES.length).fill(0);
  const gradeRoster = new Array(GRADE_NAMES.length).fill(0);
  const segmentTotal: Record<Segment, number> = { 小学: 0, 初中: 0, 高中: 0 };
  const segmentRoster: Record<Segment, number> = { 小学: 0, 初中: 0, 高中: 0 };
  const statusCount = { active: 0, paused: 0, pending: 0 };
  const managersAll = new Set<string>();
  const matchedNames = new Set<string>();
  const seenSchoolGrade = new Set<string>();

  const merged = new Map<string, MergedStudent>();
  for (const row of register) {
    const sid = clean(row.student_id);
    if (!sid || merged.has(sid)) continue;
    merged.set(sid, {
      id: sid,
      name: clean(row.student_name),
      school: normalizeSchoolName(row.school) || '未登记学校',
      grade: clean(row.grade),
      manager: clean(row.manager),
      status: clean(row.student_status),
      personalized: true,
      classActive: miniClassIds.has(sid),
      products: new Set(productByStudent.get(sid) ?? []),
    });
  }
  for (const row of miniClassRows) {
    const sid = clean(row.student_id);
    if (!sid) continue;
    const existing = merged.get(sid);
    if (existing) {
      existing.classActive = true;
      if (!existing.school) existing.school = normalizeSchoolName(row.school_name) || '未登记学校';
      if (!existing.grade) existing.grade = clean(row.grade_name);
      if (!existing.manager) existing.manager = clean(row.manager);
      if (!existing.name) existing.name = clean(row.student_name);
    } else {
      merged.set(sid, {
        id: sid,
        name: clean(row.student_name),
        school: normalizeSchoolName(row.school_name) || '未登记学校',
        grade: clean(row.grade_name),
        manager: clean(row.manager),
        status: clean(row.student_status) || '上课中',
        personalized: false,
        classActive: true,
        products: new Set(),
      });
    }
  }

  for (const student of merged.values()) {
    const inFilter =
      productFilter === 'all' ||
      (productFilter === 'personalized' && student.personalized) ||
      (productFilter === 'class' && student.classActive) ||
      (productFilter === 'both' && student.personalized && student.classActive);
    if (!inFilter) continue;
    const active = (student.personalized && student.status === '在读') || student.classActive;
    if (active) statusCount.active++;
    else if (student.status === '停课') statusCount.paused++;
    else statusCount.pending++;
    const schoolKey = student.school || '未登记学校';
    let acc = bySchool.get(schoolKey);
    if (!acc) {
      acc = {
        school: schoolKey,
        students: 0,
        enrolled: 0,
        byGrade: new Array(GRADE_NAMES.length).fill(0),
        product: { oneOnOne: 0, oneToMany: 0, both: 0, classOnly: 0, personalizedAndClass: 0 },
        managers: new Set<string>(),
        newAmount: 0,
        renewAmount: 0,
        refundAmount: 0,
        matchedPerf: new Set<string>(),
      };
      bySchool.set(schoolKey, acc);
    }
    acc.enrolled++;
    const grade = student.grade;
    const gi = (GRADE_NAMES as readonly string[]).indexOf(grade);
    const seg = segmentOfGrade(grade);
    if (active) {
      acc.students++;
      if (gi >= 0) acc.byGrade[gi]++;
      if (gi >= 0) gradeTotal[gi]++;
      if (seg) segmentTotal[seg]++;
    }
    const manager = student.manager;
    if (manager) {
      acc.managers.add(manager);
      managersAll.add(manager);
    }
    if (active) {
      const hasProducts = student.products.size > 0;
      if (student.personalized && student.classActive && hasProducts) acc.product.personalizedAndClass++;
      else if (student.classActive && !student.personalized) acc.product.classOnly++;
      else if (hasProducts) {
        if (student.products.size > 1) acc.product.both++;
        else if (student.products.has('1对多')) acc.product.oneToMany++;
        else acc.product.oneOnOne++;
      }
    }
    const perf = perfByStudent.get(student.name);
    // 业绩与产品结构都只统计在读学生，避免把停课/待开课算进学校分布口径
    if (active && perf) {
      acc.newAmount += perf.new;
      acc.renewAmount += perf.renew;
      acc.refundAmount += perf.refund;
      acc.matchedPerf.add(student.name);
      matchedNames.add(student.name);
    }
  }

  // 在校生分母
  // 只统计「有在读学生的 学校×年级」对应的在校生人数，按 (学校,年级) 去重避免重复累加。
  for (const [schoolKey, acc] of bySchool) {
    const counts = roster.cells.get(schoolKey);
    if (!counts) continue;
    acc.byGrade.forEach((n, i) => {
      const r = counts[i] ?? 0;
      if (r > 0 && n > 0) {
        gradeRoster[i] += r;
        const seg = GRADE_SEGMENT[GRADE_NAMES[i]];
        if (seg) segmentRoster[seg] += r;
        seenSchoolGrade.add(schoolKey + '#' + i);
      }
    });
  }

  const schools: SchoolRow[] = [...bySchool.values()]
    .map((acc) => {
      const counts = roster.cells.get(acc.school);
      const rosterTotal = counts ? counts.reduce((s, n) => s + n, 0) : null;
      const segment = { 小学: 0, 初中: 0, 高中: 0 } as Record<Segment, number>;
      acc.byGrade.forEach((n, i) => {
        const seg = GRADE_SEGMENT[GRADE_NAMES[i]];
        if (seg) segment[seg] += n;
      });
      return {
        school: acc.school,
        students: acc.students,
        enrolled: acc.enrolled,
        byGrade: acc.byGrade,
        segment,
        product: acc.product,
        managers: acc.managers.size,
        roster: rosterTotal,
        rosterByGrade: counts ?? null,
        penetration: rosterTotal && rosterTotal > 0 ? round(acc.students / rosterTotal) : null,
        share: 0,
        tier: tierOf(acc.students),
        newAmount: acc.newAmount,
        renewAmount: acc.renewAmount,
        refundAmount: acc.refundAmount,
        netAmount: acc.newAmount + acc.renewAmount - acc.refundAmount,
      };
    })
    .sort((a, b) => b.students - a.students || a.school.localeCompare(b.school));

  const totalStudents = schools.reduce((s, r) => s + r.students, 0);
  const totalEnrolled = schools.reduce((s, r) => s + r.enrolled, 0);
  for (const row of schools) row.share = totalStudents > 0 ? round(row.students / totalStudents) : 0;

  const byGrade: GradeRow[] = GRADE_NAMES.map((grade, i) => ({
    grade,
    students: gradeTotal[i],
    roster: gradeRoster[i] > 0 ? gradeRoster[i] : null,
    rate: gradeRoster[i] > 0 && gradeTotal[i] > 0 ? round(gradeTotal[i] / gradeRoster[i]) : null,
  }));

  const bySegment: SegmentRow[] = (['小学', '初中', '高中'] as Segment[]).map((segment) => ({
    segment,
    students: segmentTotal[segment],
    roster: segmentRoster[segment] > 0 ? segmentRoster[segment] : null,
    rate:
      segmentRoster[segment] > 0 && segmentTotal[segment] > 0
        ? round(segmentTotal[segment] / segmentRoster[segment])
        : null,
  }));

  // 产品结构：1对1 / 1对多 / 个性化（1对1与1对多都有）/ 班课 / 个性化+班课，按学生去重
  const productTotalsReal = { oneOnOne: 0, oneToMany: 0, both: 0, classOnly: 0, personalizedAndClass: 0 };
  for (const row of schools) {
    productTotalsReal.oneOnOne += row.product.oneOnOne;
    productTotalsReal.oneToMany += row.product.oneToMany;
    productTotalsReal.both += row.product.both;
    productTotalsReal.classOnly += row.product.classOnly;
    productTotalsReal.personalizedAndClass += row.product.personalizedAndClass;
  }
  const productTotal =
    productTotalsReal.oneOnOne +
    productTotalsReal.oneToMany +
    productTotalsReal.both +
    productTotalsReal.classOnly +
    productTotalsReal.personalizedAndClass;
  const byProduct: ProductRow[] = [
    { product: '1对1', students: productTotalsReal.oneOnOne, share: 0 },
    { product: '1对多', students: productTotalsReal.oneToMany, share: 0 },
    { product: '两者都有', students: productTotalsReal.both, share: 0 },
    { product: '班课', students: productTotalsReal.classOnly, share: 0 },
    { product: '个性化+班课', students: productTotalsReal.personalizedAndClass, share: 0 },
  ];
  for (const row of byProduct) row.share = productTotal > 0 ? round(row.students / productTotal) : 0;

  const tierMap = new Map<string, { schools: number; students: number }>();
  for (const row of schools) {
    const t = tierMap.get(row.tier) ?? { schools: 0, students: 0 };
    t.schools++;
    t.students += row.students;
    tierMap.set(row.tier, t);
  }
  const byTier: TierRow[] = TIER_ORDER.filter((t) => tierMap.has(t)).map((tier) => ({
    tier,
    schools: tierMap.get(tier)!.schools,
    students: tierMap.get(tier)!.students,
  }));

  let cumulative = 0;
  const pareto: ParetoPoint[] = schools.map((row) => {
    cumulative += row.students;
    return {
      school: row.school,
      students: row.students,
      cumulative,
      cumulativeShare: totalStudents > 0 ? round(cumulative / totalStudents) : 0,
    };
  });

  const peak = byGrade.reduce<{ grade: string; students: number } | null>((best, row) => {
    if (!best || row.students > best.students) return { grade: row.grade, students: row.students };
    return best;
  }, null);

  const topCount = Math.max(1, Math.round(schools.length * 0.1));
  const topShare =
    totalStudents > 0 ? round(schools.slice(0, topCount).reduce((s, r) => s + r.students, 0) / totalStudents) : 0;
  const longTail = schools.filter((r) => r.students > 0 && r.students <= 9).length;

  // 总体渗透率只用「有在读学生的学校×年级」的分母，避免把整张 Excel 全量在校生算进分子分母
  const rosterTotal = gradeRoster.reduce((s, n) => s + n, 0);
  const rosterMatched = rosterTotal > 0 ? rosterTotal : null;
  const missingSchools = [...new Set(schools.map((r) => r.school).filter((name) => !rosterSchools.has(name)))];

  return {
    month: report?.stat_month ?? null,
    snapshotDate,
    reportId: report?.id ?? null,
    generatedAt: new Date().toISOString(),
    totals: {
      students: totalStudents,
      enrolled: totalEnrolled,
      schools: schools.length,
      managers: managersAll.size,
      peakGrade: peak,
      topShare,
      longTail,
      largest: schools[0] ? { school: schools[0].school, students: schools[0].students } : null,
      rosterTotal: rosterMatched,
      penetration: rosterMatched ? round(totalStudents / rosterMatched) : null,
      product: productTotalsReal,
      status: statusCount,
    },
    byGrade,
    bySegment,
    byProduct,
    byTier,
    pareto,
    schools,
    roster: {
      importedAt: roster.importedAt,
      file: roster.file,
      schools: roster.schools,
      missingSchools,
    },
    boss: {
      matched: matchedNames.size,
      total: perfByStudent.size,
      syncedAt: perfSyncedAt,
    },
    source: {
      register: register.length > 0,
      status: statusRows.length > 0,
      boss: perfRows.length > 0,
      miniClass: miniClassRows.length > 0,
    },
  };
}
