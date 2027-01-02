import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { env } from '../config/env.js';
import { log } from '../utils/logger.js';
import { mergeMonthReports } from './monthReport.js';

/**
 * 续费看板数据库（renewal.db）—— 独立于业务库 teaching.db。
 *
 * 设计（2026-11 重构，替代旧 bi.db 多表底座）：
 *   - 数据源收敛为单一 xlsx（用户在 Excel 里已做好的续费统计汇总表）
 *   - 上传一次 = 一个 report 批次，可整批删除重传
 *   - 学生网格颜色状态在上传解析时用 TS 复刻 Excel 条件格式算好存库
 *   - 与 teaching.db 分库：整表重建写入量大，避免业务库写锁竞争
 */

const renewalDbPath = path.join(env.DATA_DIR, 'renewal.db');

const dbDir = path.dirname(renewalDbPath);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

export const renewalDb = new Database(renewalDbPath);

renewalDb.pragma('journal_mode = WAL');
renewalDb.pragma('foreign_keys = ON');
renewalDb.pragma('busy_timeout = 5000');
renewalDb.pragma('synchronous = NORMAL');
renewalDb.pragma('cache_size = -16000');

log.info({ path: renewalDbPath }, '续费看板数据库已连接');

/** 上传文件临时目录 */
export const RENEWAL_UPLOAD_DIR = path.join(env.DATA_DIR, 'renewal_uploads');
if (!fs.existsSync(RENEWAL_UPLOAD_DIR)) {
  fs.mkdirSync(RENEWAL_UPLOAD_DIR, { recursive: true });
}

/**
 * 时间戳统一用 UTC+8（与主库 migrate 约定一致，避免容器时区差异）。
 *
 * 注意：作为列默认值使用时必须再用一层圆括号包裹，即 DEFAULT (datetime('now', '+8 hours'))。
 * SQLite 对非字面量的列默认值强制要求括号，裸写会直接报 near "(": syntax error，
 * 且错误只在 CREATE TABLE 执行时暴露 —— 表现为 initRenewalDb 一调就打崩整个 createApp。
 */
export const SQL_NOW = "datetime('now', '+8 hours')";

/**
 * 幂等初始化续费看板表结构。服务启动时调用。
 */
export function initRenewalDb(database: Database.Database = renewalDb): void {
  const sql = `
  -- 上传批次（一次上传一份汇总表 xlsx）
  CREATE TABLE IF NOT EXISTS renewal_report (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_name TEXT NOT NULL,
    file_hash TEXT,
    file_size INTEGER NOT NULL DEFAULT 0,
    stat_month TEXT,
    center_name TEXT,
    uploaded_by INTEGER,
    uploaded_at TEXT NOT NULL DEFAULT (${SQL_NOW}),
    row_count INTEGER,
    error_count INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'processing',
    note TEXT
  );

  -- 教师统计表系列（4 个 tab 共用一张表，tab 区分）
  -- tab: incentive(激励) | stage(学段) | mentor(学管) | hours(课时)
  CREATE TABLE IF NOT EXISTS teacher_stats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    tab TEXT NOT NULL,
    teacher_name TEXT,
    teacher_no TEXT,
    subject_group TEXT,
    base_count INTEGER,
    prepaid_count INTEGER,
    prepaid_rate REAL,
    renewed_count INTEGER,
    renew_rate REAL,
    incentive_gap INTEGER,
    extra_json TEXT,
    student_count INTEGER,
    sort_order INTEGER DEFAULT 0,
    source_row INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_teacher_stats_report ON teacher_stats(report_id, tab);
  CREATE INDEX IF NOT EXISTS idx_teacher_stats_group ON teacher_stats(report_id, subject_group);

  -- 学生网格明细（每个老师的学生 + 颜色状态）
  -- status: renewed(绿/已续费) | prepaid(紫/已预存) | stopped(橙/停课)
  --       | closed(红/结课) | grade3(高三) | normal(无标记)
  CREATE TABLE IF NOT EXISTS grid_students (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    tab TEXT NOT NULL,
    teacher_name TEXT,
    subject_group TEXT,
    teacher_stat_id INTEGER,
    student_id TEXT,
    student_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'normal',
    slot_index INTEGER,
    source_row INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_grid_students_report ON grid_students(report_id, tab);
  CREATE INDEX IF NOT EXISTS idx_grid_students_teacher ON grid_students(report_id, teacher_name);

  -- 学管业绩统计表
  CREATE TABLE IF NOT EXISTS manager_perf (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    manager_name TEXT,
    renew_1v1 REAL, renew_1vN REAL, renew_small REAL, renew_other REAL, renew_total REAL,
    newsign_1v1 REAL, newsign_1vN REAL, newsign_small REAL, newsign_other REAL, newsign_total REAL,
    renewed_count REAL,
    tutored_count REAL,
    renew_rate REAL,
    task_amount REAL,
    cashflow_total REAL,
    completion_rate REAL,
    actual_students REAL,
    per_student REAL,
    avg_order REAL,
    gap_80 REAL,
    source_row INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_manager_perf_report ON manager_perf(report_id);

  -- 学管任务的人工覆盖值；NULL 表示该字段沿用 Excel 或保持未设置。
  -- user_id 是隔离键的一部分，同一报表被不同用户访问时也绝不会串用任务设置。
  CREATE TABLE IF NOT EXISTS renewal_manager_target (
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL,
    manager_name TEXT NOT NULL,
    target_amount REAL,
    one2one_target REAL,
    one2many_target REAL,
    small_target REAL,
    other_target REAL,
    created_at TEXT NOT NULL DEFAULT (${SQL_NOW}),
    updated_at TEXT NOT NULL DEFAULT (${SQL_NOW}),
    PRIMARY KEY (report_id, user_id, manager_name)
  );
  CREATE INDEX IF NOT EXISTS idx_renewal_manager_target_user
    ON renewal_manager_target(user_id, report_id);

  -- 业绩人员的归属部门：BOSS 只回学习中心时，按「人事主岗位」推断，再允许人工改。
  -- user_id 隔离，同一台机器多个账号看同一批数据也互不影响。
  CREATE TABLE IF NOT EXISTS renewal_person_department (
    user_id INTEGER NOT NULL,
    person TEXT NOT NULL,
    department TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (${SQL_NOW}),
    PRIMARY KEY (user_id, person)
  );

  -- 续生率明细（漏斗 + 风险清单数据源）
  CREATE TABLE IF NOT EXISTS student_funnel (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    manager_name TEXT,
    student_id TEXT,
    student_name TEXT,
    grade TEXT,
    first_enroll_date TEXT,
    enroll_days INTEGER,
    coef REAL,
    type TEXT,
    course_product TEXT,
    class_last1 INTEGER,
    class_last2 INTEGER,
    renewed INTEGER,
    source_row INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_student_funnel_report ON student_funnel(report_id);

  -- 定金券明细（定金漏斗/回款机会数据源）
  CREATE TABLE IF NOT EXISTS renewal_deposit_coupon (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    employee TEXT,
    amount REAL,
    created_at TEXT,
    use_status TEXT,
    use_refund_at TEXT,
    contract_no TEXT,
    pay_status TEXT,
    student_id TEXT,
    student_name TEXT,
    grade TEXT,
    intended_grade TEXT,
    remark TEXT,
    source_row INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_deposit_coupon_report ON renewal_deposit_coupon(report_id);

  -- 续费计划（「续费分配」sheet：学生×老师 的续费目标金额/课时/产品形态）
  CREATE TABLE IF NOT EXISTS renewal_plan_allocation (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    student_name TEXT,
    grade TEXT,
    manager TEXT,
    subject TEXT,
    teacher TEXT,
    keci_count INTEGER,
    keshi REAL,
    amount REAL,
    amount_1v1 REAL,
    amount_1vmany REAL,
    amount_class REAL,
    -- 科均课时 = keshi / keci_count；科均产能 = 单科次续费金额。两者原表自带，
    -- 存原值不做推导，避免和学管手工分配的数字对不上。
    keshi_per_keci REAL,
    capacity_per_keci REAL,
    source_row INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_plan_alloc_report ON renewal_plan_allocation(report_id);

  -- 续费实际（「个人业绩统计」sheet：业绩人员的合同级续费签约）
  CREATE TABLE IF NOT EXISTS renewal_actual_perf (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    person TEXT,
    contract_type TEXT,
    student TEXT,
    contract_grade TEXT,
    product_type TEXT,
    new_amount REAL,
    renew_amount REAL,
    total_amount REAL,
    source_row INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_actual_perf_report ON renewal_actual_perf(report_id);

  -- 对账差额行的人工核销记录：只记「这行为什么可以销掉」，不改任何金额口径。
  -- 键是 buildGapBreakdown 生成的稳定行标识（成因|学生|产品|金额），批次重导后仍能对上同一行。
  CREATE TABLE IF NOT EXISTS renewal_recon_note (
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    gap_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    note TEXT NOT NULL DEFAULT '',
    updated_by INTEGER,
    updated_at TEXT NOT NULL DEFAULT (${SQL_NOW}),
    PRIMARY KEY (report_id, gap_key)
  );
  CREATE INDEX IF NOT EXISTS idx_recon_note_report ON renewal_recon_note(report_id);

  -- 预存转化面额规则：按「账号 + 统计月」覆盖默认面额（默认 500 元，不写行）。
  -- 同月重导批次继续沿用；不同月份、不同账号互不影响。
  CREATE TABLE IF NOT EXISTS renewal_prepaid_rule (
    user_id INTEGER NOT NULL,
    stat_month TEXT NOT NULL,
    face_amount REAL NOT NULL,
    updated_by INTEGER,
    updated_at TEXT NOT NULL DEFAULT (${SQL_NOW}),
    PRIMARY KEY (user_id, stat_month)
  );

  -- 续结比（「续结比」sheet：学生×科目 的新增结课/新增续费事件）
  CREATE TABLE IF NOT EXISTS renewal_close_event (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    student_name TEXT,
    student_id TEXT,
    subject TEXT,
    manager TEXT,
    teacher TEXT,
    month TEXT,
    status TEXT,
    grade TEXT,
    source_row INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_close_event_report ON renewal_close_event(report_id);

  -- 在册科次明细（「在册科次明细」sheet：学生×科目 的剩余课时与状态）
  CREATE TABLE IF NOT EXISTS renewal_remaining_hours (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    student_name TEXT,
    student_id TEXT,
    grade TEXT,
    school TEXT,
    subject TEXT,
    student_status TEXT,
    subject_status TEXT,
    remaining_hours REAL,
    stop_date TEXT,
    manager TEXT,
    manager_no TEXT,
    source_row INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_remaining_hours_report ON renewal_remaining_hours(report_id);

  -- 课消汇总（「预排课程」sheet 按 月份×老师 聚合）
  CREATE TABLE IF NOT EXISTS renewal_consumption_monthly (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    month TEXT,
    teacher TEXT,
    sessions INTEGER,
    scheduled_hours REAL,
    actual_hours REAL,
    unsettled INTEGER,
    unsettled_hours REAL
  );
  CREATE INDEX IF NOT EXISTS idx_consumption_report ON renewal_consumption_monthly(report_id);

  -- 课次流水（「预排课程」sheet 的逐节事实）：月×老师聚合表看不出「谁上周有课、这周没课」，
  -- 排课断档预警必须逐节落到学生与日期上。product_type 是排课时的产品（1对1 / 1对多），
  -- 课时按产品拆分的唯一来源；course_id 用于数「科次」（1对多一节课一行学生，课程 ID 相同）。
  CREATE TABLE IF NOT EXISTS renewal_lesson_session (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    course_id TEXT,
    lesson_date TEXT,
    lesson_month TEXT,
    student_id TEXT,
    student_name TEXT,
    grade TEXT,
    manager TEXT,
    teacher TEXT,
    subject_group TEXT,
    subject TEXT,
    product_type TEXT,
    scheduled_hours REAL,
    actual_hours REAL,
    status TEXT,
    attendance TEXT,
    source_row INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_lesson_session_report ON renewal_lesson_session(report_id);
  CREATE INDEX IF NOT EXISTS idx_lesson_session_date ON renewal_lesson_session(report_id, lesson_date);

  -- ---------------------------------------------------------------- BI 实时排课
  -- 未来课本地的库不存（导出表只到「已发生」），排课断档 / 结课预警只能走 BI 的
  -- 「排课数据总览(实时)」。按自然周窗口整窗覆盖写，一个窗口一个快照。
  CREATE TABLE IF NOT EXISTS renewal_plan_course (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    week_start TEXT NOT NULL,
    week_end TEXT NOT NULL,
    plan_date TEXT,
    student_id TEXT,
    student_name TEXT,
    grade TEXT,
    manager TEXT,
    teacher TEXT,
    subject TEXT,
    product_type TEXT,
    student_status TEXT,
    charge_status TEXT,
    period_name TEXT,
    course_num REAL,
    plan_hours REAL,
    fetched_at TEXT,
    source_row INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_plan_course_report ON renewal_plan_course(report_id, week_start);
  CREATE INDEX IF NOT EXISTS idx_plan_course_student ON renewal_plan_course(report_id, student_id);

  -- 排课按日快照：与周表分开，单日结果不得伪装成周口径。每次整日覆盖，零行也记头。
  CREATE TABLE IF NOT EXISTS renewal_plan_day_sync (
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    plan_date TEXT NOT NULL,
    row_count INTEGER NOT NULL DEFAULT 0,
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (report_id, plan_date)
  );
  CREATE TABLE IF NOT EXISTS renewal_plan_day (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    plan_date TEXT NOT NULL,
    student_id TEXT,
    student_name TEXT,
    grade TEXT,
    manager TEXT,
    teacher TEXT,
    subject TEXT,
    product_type TEXT,
    student_status TEXT,
    charge_status TEXT,
    period_name TEXT,
    course_num REAL,
    plan_hours REAL,
    fetched_at TEXT,
    source_row INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_plan_day_report ON renewal_plan_day(report_id, plan_date);

  -- BI 实时科目余额（「学生科目状态统计-学生科目明细」按 dt 分日的那份）
  -- Excel 的剩余小时列就是这份数据的导出，导出停在 11-30 之后本地数只会越来越旧；
  -- 排课断档 / 结课预警问的是「现在还剩多少」，所以存 BI 今天的快照。
  -- 一行 = 一名学生 × 一个科目 × 一个快照日，remaining_hours 就是科目级真余额。
  CREATE TABLE IF NOT EXISTS renewal_plan_balance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    snapshot_dt TEXT NOT NULL,
    student_id TEXT NOT NULL,
    student_name TEXT,
    grade TEXT,
    manager TEXT,
    manager_no TEXT,
    subject TEXT,
    subject_status TEXT,
    course_product TEXT,
    remaining_hours REAL,
    change_date TEXT,
    fetched_at TEXT,
    source_row INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_plan_balance_report ON renewal_plan_balance(report_id, snapshot_dt);
  CREATE INDEX IF NOT EXISTS idx_plan_balance_student ON renewal_plan_balance(report_id, student_id);

  -- BI 实时在册学生（「1对1&1对多学生数 > 在册学生数」按日那份）
  -- 学校信息 Excel 里没有，跟进名单要显示「哪个学校的」；学生级总余额也在这里
  -- （比科目明细求和更大：含科次明细里没有的待开课 / 其他产品科次，两个数不能互替）。
  CREATE TABLE IF NOT EXISTS renewal_student_register (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    snapshot_dt TEXT NOT NULL,
    student_id TEXT NOT NULL,
    student_name TEXT,
    grade TEXT,
    manager TEXT,
    manager_no TEXT,
    school TEXT,
    student_status TEXT,
    ooo_status TEXT,
    otm_status TEXT,
    rest_quantity REAL,
    ooo_rest REAL,
    otm_rest REAL,
    ott_rest REAL,
    fetched_at TEXT,
    source_row INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_student_register_report ON renewal_student_register(report_id, snapshot_dt);
  CREATE INDEX IF NOT EXISTS idx_student_register_student ON renewal_student_register(report_id, student_id);

  -- BI 本月辅导科次（「个性化辅导科次明细」按月那份）
  -- Excel 的课次只到导出日，这张按月实时给，用来看「这个月到底有没有真的在上课」。
  CREATE TABLE IF NOT EXISTS renewal_month_consume (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    stat_month TEXT NOT NULL,
    snapshot_dt TEXT,
    student_id TEXT NOT NULL,
    student_name TEXT,
    grade TEXT,
    manager TEXT,
    manager_no TEXT,
    subject TEXT,
    teacher TEXT,
    teacher_no TEXT,
    product_character TEXT,
    product_type TEXT,
    consume_hours REAL,
    real_amount REAL,
    total_amount REAL,
    promotion_amount REAL,
    fetched_at TEXT,
    source_row INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_month_consume_report ON renewal_month_consume(report_id, stat_month);
  CREATE INDEX IF NOT EXISTS idx_month_consume_student ON renewal_month_consume(report_id, student_id);
  -- 个性化逐节考勤（BI 考勤异常统计的「查看」明细）：一行 = 学生 × 课程。
  -- 1对多同一 course_id 可对应多名学生；计划、已确认考勤、已扣费严格分开，不拿计划当课消。
  CREATE TABLE IF NOT EXISTS renewal_personal_attendance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL,
    stat_month TEXT NOT NULL,
    snapshot_dt TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    source_row INTEGER,
    course_id TEXT,
    course_date TEXT NOT NULL,
    course_time TEXT,
    duration_hours REAL,
    student_id TEXT,
    student_name TEXT,
    grade TEXT,
    subject TEXT,
    product_type TEXT,
    teacher_id TEXT,
    teacher_no TEXT,
    teacher_name TEXT,
    manager_id TEXT,
    manager_no TEXT,
    manager_name TEXT,
    attend_status TEXT,
    exception_name TEXT,
    teacher_attend_at TEXT,
    manager_audit_at TEXT,
    paid_at TEXT,
    attended INTEGER NOT NULL DEFAULT 0,
    charged INTEGER NOT NULL DEFAULT 0,
    campus TEXT,
    branch TEXT,
    area TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_personal_attendance_partition ON renewal_personal_attendance(owner_id, stat_month, snapshot_dt);
  CREATE INDEX IF NOT EXISTS idx_personal_attendance_student ON renewal_personal_attendance(owner_id, student_id, subject, course_date);
  -- 续科率科次明细（系统导出的「续科率(x分钟)-科次明细」原始事实表）
  -- 粒度：一名学生 × 一个科目 = 一行。这是「这科续没续」的唯一定案来源；
  -- 教师统计表里的学生网格只有谁跟谁，没有科目，不能用它推科目级续科。
  -- subject_renewed: 1=是 | 0=否 | NULL=空/未知（"未知"不是"否"，必须留空）
  CREATE TABLE IF NOT EXISTS renewal_subject_detail (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    student_id TEXT NOT NULL,
    student_name TEXT NOT NULL,
    teacher TEXT,
    teacher_no TEXT,
    manager TEXT,
    grade TEXT,
    subject_group TEXT,
    -- 大科组（大数科组 / 大理科组 / 大文科组）：BI 原始维度，保留备查；页面拆块用的是「科组」列
    big_subject_group TEXT,
    subject TEXT,
    remaining_hours REAL,
    remaining_segment TEXT,
    last_month_subject_status TEXT,
    course_product TEXT,
    subject_renewed INTEGER,
    renew_product TEXT,
    renew_hours REAL,
    source_row INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_subject_detail_report ON renewal_subject_detail(report_id);
  CREATE INDEX IF NOT EXISTS idx_subject_detail_student ON renewal_subject_detail(report_id, student_id);
  CREATE INDEX IF NOT EXISTS idx_subject_detail_subject ON renewal_subject_detail(report_id, subject);

  -- 续生率学生明细（系统导出的「续生率-学生明细(实时)」）
  -- 与 student_funnel 同源不同表：funnel 读的是人工总表，这里是系统导出，
  -- 两者口径不一致时以本表为准（导出值是导出那一刻的真值，不含公式）。
  -- renew_time 非空 与 renewed=1 在本系统实测完全等价，可作期间归属的证据列。
  CREATE TABLE IF NOT EXISTS renewal_student_detail (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    student_id TEXT NOT NULL,
    student_name TEXT NOT NULL,
    manager TEXT,
    grade TEXT,
    first_enroll_date TEXT,
    enroll_days INTEGER,
    coef REAL,
    type TEXT,
    course_product TEXT,
    class_last1 INTEGER,
    class_last2 INTEGER,
    renewed INTEGER,
    renew_time TEXT,
    source_row INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_student_detail_report ON renewal_student_detail(report_id);
  CREATE INDEX IF NOT EXISTS idx_student_detail_student ON renewal_student_detail(report_id, student_id);
  CREATE INDEX IF NOT EXISTS idx_student_detail_renewed ON renewal_student_detail(report_id, renewed);
  -- 寒假排课表（金山文档同步快照）：一行 = (老师, 科目, 学生) 三元组。
  -- 不绑定 renewal_report：课表是教学部一次性排课，同步时整表替换。
  -- 供奖金分配（阶段老师归属）与看板复用。
  CREATE TABLE IF NOT EXISTS winter_schedule (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL DEFAULT 1,
    subject TEXT NOT NULL,
    teacher TEXT NOT NULL,
    student TEXT NOT NULL,
    class_type TEXT,
    time_slot TEXT,
    source_file_id TEXT,
    fetched_at TEXT NOT NULL DEFAULT (datetime('now', '+8 hours')),
    UNIQUE(owner_id, subject, teacher, student)
  );
  CREATE INDEX IF NOT EXISTS idx_winter_schedule_owner ON winter_schedule(owner_id);
  CREATE INDEX IF NOT EXISTS idx_winter_schedule_student ON winter_schedule(owner_id, student, subject);
  -- 寒假课表原表结构快照：一行 = 一个阶段的完整网格（日期轴 + 老师×时段×日期）。
  -- 与 winter_schedule 三元组并存：三元组供奖金分配，网格供页面按原表展示。
  CREATE TABLE IF NOT EXISTS winter_schedule_grid (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL DEFAULT 1,
    stage TEXT NOT NULL,
    payload TEXT NOT NULL,
    fetched_at TEXT NOT NULL DEFAULT (datetime('now', '+8 hours')),
    UNIQUE(owner_id, stage)
  );
  -- 多阶段课表配置（秋季/寒假等）：阶段 → 金山文档 file_id/sheet_id/链接。
  CREATE TABLE IF NOT EXISTS winter_schedule_config (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL DEFAULT 1,
    stage TEXT NOT NULL,
    name TEXT NOT NULL,
    file_id TEXT NOT NULL,
    sheet_id INTEGER NOT NULL DEFAULT 1,
    doc_url TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now', '+8 hours')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', '+8 hours')),
    UNIQUE(owner_id, stage)
  );

  -- 导入错误明细
  CREATE TABLE IF NOT EXISTS renewal_import_error (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    sheet_name TEXT,
    row_number INTEGER,
    column_number INTEGER,
    field_name TEXT,
    error_type TEXT NOT NULL DEFAULT 'parse_error',
    severity TEXT NOT NULL DEFAULT 'error',
    error_message TEXT NOT NULL,
    details_json TEXT
  );

  -- BI 同步日志（续科率/续生率明细从数据平台 BI 直接拉取，不再手工导表）
  -- 只记结果，明细本身仍写进 renewal_subject_detail / renewal_student_detail，
  -- 这样 analytics 层一行都不用改。
  CREATE TABLE IF NOT EXISTS renewal_bi_sync (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER REFERENCES renewal_report(id) ON DELETE CASCADE,
    uploaded_by INTEGER,
    stat_month TEXT,
    status TEXT NOT NULL,
    message TEXT,
    fetched_at TEXT NOT NULL DEFAULT (${SQL_NOW}),
    subject_rows INTEGER NOT NULL DEFAULT 0,
    student_rows INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_bi_sync_user ON renewal_bi_sync(uploaded_by, id DESC);

  -- 实时个人业绩（Boss 校长 getContractBonusStaff）：合同级明细，只做快照不覆盖 Excel。
  -- 与 renewal_actual_perf 分表的原因：Excel 导入的行是「用户当时粘贴的那一刻」，
  -- 实时行是「上一分钟」，两者必须能同时留在库里被比较，而不是后写覆盖先写。
  CREATE TABLE IF NOT EXISTS renewal_live_perf (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL REFERENCES renewal_report(id) ON DELETE CASCADE,
    uploaded_by INTEGER,
    stat_month TEXT,
    person TEXT,
    person_no TEXT,
    campus TEXT,
    sign_staff TEXT,
    organization TEXT,
    student TEXT,
    grade TEXT,
    contract_type TEXT,
    product_type TEXT,
    new_amount REAL,
    renew_amount REAL,
    refund_amount REAL,
    live_income_amount REAL,
    live_refund_amount REAL,
    total_amount REAL,
    bonus_type TEXT,
    source_row INTEGER,
    fetched_at TEXT NOT NULL DEFAULT (${SQL_NOW})
  );
  CREATE INDEX IF NOT EXISTS idx_live_perf_report ON renewal_live_perf(report_id);
  CREATE INDEX IF NOT EXISTS idx_live_perf_month ON renewal_live_perf(uploaded_by, stat_month);

  -- Boss 业绩同步日志
  CREATE TABLE IF NOT EXISTS renewal_boss_sync (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER REFERENCES renewal_report(id) ON DELETE CASCADE,
    uploaded_by INTEGER,
    stat_month TEXT,
    status TEXT NOT NULL,
    message TEXT,
    fetched_at TEXT NOT NULL DEFAULT (${SQL_NOW}),
    perf_rows INTEGER NOT NULL DEFAULT 0,
    total_amount REAL NOT NULL DEFAULT 0,
    deposit_rows INTEGER NOT NULL DEFAULT 0,
    deposit_amount REAL NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_boss_sync_user ON renewal_boss_sync(uploaded_by, id DESC);

  -- 月度指标快照：任意 BI 报表 / 教学平台报表的「按月数值事实」。
  -- 一条 = 一张报表一个月的一个数值列。为什么用长表而不是宽表：
  -- BI 报表有哪些列由 BI 那边定（改版、改口径都会变），宽表每加一列都要改 DDL；
  -- 长表把「这个月到底拿到了什么」原样记下来，列名变了在体检面板里能直接看见。
  -- rows 记这一列是几行汇总出来的，率类取平均、量类取合计，页面上能看到口径。
  CREATE TABLE IF NOT EXISTS renewal_metric_fact (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL DEFAULT 1,
    report_id INTEGER REFERENCES renewal_report(id) ON DELETE CASCADE,
    report_code TEXT NOT NULL,
    stat_month TEXT NOT NULL,
    metric_key TEXT NOT NULL,
    metric_label TEXT,
    unit TEXT,
    value REAL,
    dim_type TEXT NOT NULL DEFAULT 'total',
    dim_value TEXT NOT NULL DEFAULT '',
    rows INTEGER NOT NULL DEFAULT 0,
    fetched_at TEXT NOT NULL DEFAULT (${SQL_NOW}),
    UNIQUE(owner_id, report_code, stat_month, metric_key, dim_type, dim_value)
  );
  CREATE INDEX IF NOT EXISTS idx_metric_fact_month ON renewal_metric_fact(owner_id, stat_month, report_code);
  CREATE INDEX IF NOT EXISTS idx_metric_fact_report ON renewal_metric_fact(report_id, stat_month);

  -- 科目状态月快照：一行 = 某月某学生某科目在某快照日的状态与剩余小时。
  -- BI 的 rptOooStudentSubjectStatusDetail 支持传历史 dt 重建当日状态，
  -- 所以相邻两月快照的差值可以反推「新增停课」（在读→停课）与「停课激活」（停课→在读）。
  -- 现在停课/激活以 renewal_active_stop_event（BI 激停比明细的状态列）为准，这张表只作兜底。
  CREATE TABLE IF NOT EXISTS renewal_subject_status_month (
    owner_id INTEGER NOT NULL DEFAULT 1,
    stat_month TEXT NOT NULL,
    student_id TEXT NOT NULL,
    subject TEXT NOT NULL,
    product_type TEXT NOT NULL DEFAULT '',
    student_name TEXT,
    grade TEXT,
    campus TEXT,
    subject_status TEXT,
    remaining_hours REAL,
    change_date TEXT,
    fetched_at TEXT NOT NULL DEFAULT (${SQL_NOW}),
    PRIMARY KEY (owner_id, stat_month, student_id, subject, product_type)
  );
  CREATE INDEX IF NOT EXISTS idx_status_month_group ON renewal_subject_status_month(owner_id, stat_month, subject);

  -- 停课事件明细（BI「科组科次激停比（月）」的查看/导出）：一行 = 某学生某科目的一次状态事件，
  -- 状态只有「新增停课」「停课激活」两种，是流失率分子里两个数的权威来源。
  -- 有了它就不必再用相邻两月快照相减 —— 那份快照是分公司级（campus 空）、只能认出在读↔停课。
  -- 快照仍然留着当兜底：BI 明细取不到时，看板退回快照差值并在格子上标明来源。
  CREATE TABLE IF NOT EXISTS renewal_active_stop_event (
    owner_id INTEGER NOT NULL DEFAULT 1,
    stat_month TEXT NOT NULL,
    student_id TEXT NOT NULL,
    subject TEXT NOT NULL DEFAULT '',
    subject_group TEXT,
    product_type TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    biz_date TEXT NOT NULL DEFAULT '',
    student_name TEXT,
    grade TEXT,
    campus TEXT,
    manager TEXT,
    teacher TEXT,
    fetched_at TEXT NOT NULL DEFAULT (${SQL_NOW}),
    PRIMARY KEY (owner_id, stat_month, student_id, subject, product_type, status, biz_date)
  );
  CREATE INDEX IF NOT EXISTS idx_active_stop_month ON renewal_active_stop_event(owner_id, stat_month, subject_group);

  -- 每张报表最近一次同步的结果：拿到几行、用了哪些列、缺哪些列。
  -- 「指标没出来」时先看这里，而不是去猜 BI 那张表有没有这个字段。
  CREATE TABLE IF NOT EXISTS renewal_metric_sync (
    owner_id INTEGER NOT NULL DEFAULT 1,
    report_code TEXT NOT NULL,
    title TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    rows INTEGER NOT NULL DEFAULT 0,
    months TEXT,
    columns_used TEXT,
    missing TEXT,
    message TEXT,
    fetched_at TEXT NOT NULL DEFAULT (${SQL_NOW}),
    duration_ms INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (owner_id, report_code)
  );

  -- BI 原始行：每张报表每月原样存一份 JSON（BI 返回什么字段就存什么字段）。
  -- 为什么有了指标事实还要它：事实表只留「按月汇总的数值列」，一旦口径要改
  -- （按学管/科目/年级重算，或某列该用别的聚合），没有原始行就只能重登 BI 再抓一遍，
  -- 而 BI 的 Cookie 三天就过期。raw 只进不猜：不改字段名、不补空列、不裁行（超过上限才标 truncated）。
  CREATE TABLE IF NOT EXISTS renewal_metric_raw (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL DEFAULT 1,
    report_id INTEGER REFERENCES renewal_report(id) ON DELETE CASCADE,
    report_code TEXT NOT NULL,
    stat_month TEXT NOT NULL,
    rows INTEGER NOT NULL DEFAULT 0,
    truncated INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    fetched_at TEXT NOT NULL DEFAULT (${SQL_NOW}),
    UNIQUE(owner_id, report_code, stat_month)
  );
  CREATE INDEX IF NOT EXISTS idx_metric_raw_month ON renewal_metric_raw(owner_id, stat_month, report_code);

  -- 科组周报原始汇总：一行 = 一张周报 × 自然周 × BI 科组（ALL_ID 为全中心）。
  -- 经营总览的数学组/文科组/理综组直接读逐组结果；不能拿全中心行拆科组或平均。
  -- 历史回填只写本表，不覆盖最新月份的指标事实；覆盖任务的备份按周分区。
  CREATE TABLE IF NOT EXISTS renewal_weekly_group_metric (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL DEFAULT 1,
    report_id INTEGER REFERENCES renewal_report(id) ON DELETE CASCADE,
    report_code TEXT NOT NULL,
    week_id INTEGER NOT NULL,
    week_name TEXT,
    week_start TEXT NOT NULL,
    week_end TEXT NOT NULL,
    subject_group_id TEXT NOT NULL,
    subject_group_name TEXT NOT NULL,
    rows INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    fetched_at TEXT NOT NULL DEFAULT (${SQL_NOW}),
    UNIQUE(owner_id, report_code, week_id, subject_group_id)
  );
  CREATE INDEX IF NOT EXISTS idx_weekly_group_metric_week ON renewal_weekly_group_metric(owner_id, week_id, report_code);

  -- 跨数据源只追加原始快照：BI/BOSS 每次实际取回的行完整留档（字段不裁剪），
  -- 用于离线重算与追溯。相同数据重复抓取按 content_hash 去重，不堆重复批次。
  -- 教学平台继续使用 teaching_fetch_batch/teaching_fetch_row（同样保存全量原始行）。
  CREATE TABLE IF NOT EXISTS renewal_source_archive_batch (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL DEFAULT 1,
    source TEXT NOT NULL,
    dataset TEXT NOT NULL,
    scope TEXT NOT NULL,
    row_count INTEGER NOT NULL DEFAULT 0,
    content_hash TEXT NOT NULL,
    meta_json TEXT,
    fetched_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_source_archive_key ON renewal_source_archive_batch(owner_id, source, dataset, scope, id DESC);
  CREATE TABLE IF NOT EXISTS renewal_source_archive_row (
    batch_id INTEGER NOT NULL REFERENCES renewal_source_archive_batch(id) ON DELETE CASCADE,
    row_index INTEGER NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY(batch_id, row_index)
  );

  -- 周均分母快照：BI「单科周平均 / 单位周平均」的周汇总 + 周明细，按周留存。
  -- 单位=学生分母（学生级明细），单科=学生×科目分母（含任课老师）；用于和下一周排课按学生 ID 比对。
  CREATE TABLE IF NOT EXISTS renewal_weekly_avg_week (
    owner_id INTEGER NOT NULL DEFAULT 1,
    week_id INTEGER NOT NULL,
    week_name TEXT NOT NULL,
    week_start TEXT NOT NULL,
    week_end TEXT NOT NULL,
    student_rows INTEGER NOT NULL DEFAULT 0,
    subject_rows INTEGER NOT NULL DEFAULT 0,
    fetched_at TEXT NOT NULL,
    PRIMARY KEY(owner_id, week_id)
  );
  CREATE TABLE IF NOT EXISTS renewal_weekly_avg_row (
    owner_id INTEGER NOT NULL DEFAULT 1,
    week_id INTEGER NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('student', 'subject')),
    row_index INTEGER NOT NULL,
    student_id TEXT NOT NULL,
    student_name TEXT,
    grade_name TEXT,
    subject_name TEXT,
    teacher_name TEXT,
    last_teacher_name TEXT,
    manager_name TEXT,
    manager_no TEXT,
    product_type_name TEXT,
    status_flag TEXT,
    payload TEXT NOT NULL,
    PRIMARY KEY(owner_id, week_id, source, row_index),
    FOREIGN KEY (owner_id, week_id) REFERENCES renewal_weekly_avg_week(owner_id, week_id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_weekly_avg_student ON renewal_weekly_avg_row(owner_id, week_id, student_id);

  -- 教学数据提取落库：以前只放在微服务内存里（30 分钟 TTL，重启即失），
  -- 提取完就再也看不到「上周那次的完成率是多少」。现在每批都留一份：
  -- 批次一行 + 明细逐行 JSON，key 用平台原始字段名（中文列名由前端常量表翻译）。
  CREATE TABLE IF NOT EXISTS teaching_fetch_batch (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL,
    fetch_id TEXT,
    model_type TEXT NOT NULL,
    dept TEXT,
    start_date TEXT,
    end_date TEXT,
    school_year TEXT,
    term TEXT,
    exam_type TEXT,
    rows INTEGER NOT NULL DEFAULT 0,
    warnings TEXT,
    created_at TEXT NOT NULL DEFAULT (${SQL_NOW})
  );
  CREATE INDEX IF NOT EXISTS idx_teaching_batch_owner ON teaching_fetch_batch(owner_id, id DESC);
  CREATE TABLE IF NOT EXISTS teaching_fetch_row (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    batch_id INTEGER NOT NULL REFERENCES teaching_fetch_batch(id) ON DELETE CASCADE,
    row_index INTEGER NOT NULL,
    payload TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_teaching_row_batch ON teaching_fetch_row(batch_id);

  -- BI 教师营收（实时）：月汇总与逐日分开保存，不把单日行塞进月行。
  CREATE TABLE IF NOT EXISTS renewal_teacher_income (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL DEFAULT 1,
    period_kind TEXT NOT NULL,
    period_key TEXT NOT NULL,
    stat_month TEXT NOT NULL,
    teacher_id TEXT NOT NULL,
    teacher_no TEXT,
    teacher_name TEXT,
    work_type TEXT,
    line_name TEXT,
    station_name TEXT,
    department_name TEXT,
    campus_name TEXT,
    one_on_one REAL NOT NULL DEFAULT 0,
    otm_exam REAL NOT NULL DEFAULT 0,
    otm_quality REAL NOT NULL DEFAULT 0,
    small_exam REAL NOT NULL DEFAULT 0,
    small_quality REAL NOT NULL DEFAULT 0,
    elite REAL NOT NULL DEFAULT 0,
    total REAL NOT NULL DEFAULT 0,
    fetched_at TEXT NOT NULL DEFAULT (${SQL_NOW}),
    UNIQUE(owner_id, period_kind, period_key, teacher_id)
  );
  CREATE INDEX IF NOT EXISTS idx_teacher_income_month ON renewal_teacher_income(owner_id, stat_month, period_kind, period_key);

  -- BI 经营实时快照：消费目标达成（仅 1对1 计入目标；1对多另存 one_on_many_hours，不计达成率）。只存全中心，不混入老师/科组明细。
  CREATE TABLE IF NOT EXISTS renewal_ops_target (
    owner_id INTEGER NOT NULL DEFAULT 1,
    stat_month TEXT NOT NULL,
    consume_hours REAL NOT NULL DEFAULT 0,
    target_value REAL NOT NULL DEFAULT 0,
    finish_percent REAL,
    fetched_at TEXT NOT NULL DEFAULT (${SQL_NOW}),
    PRIMARY KEY (owner_id, stat_month)
  );
  -- BI 学习中心课消（日级、授课老师合计）。每日只留 ALL_ID 产品 / TEACHER / ALL_ID 用工类型的那条汇总，避免与明细重复相加。
  CREATE TABLE IF NOT EXISTS renewal_ops_daily_consume (
    owner_id INTEGER NOT NULL DEFAULT 1,
    stat_date TEXT NOT NULL,
    stat_month TEXT NOT NULL,
    consume_hours REAL NOT NULL DEFAULT 0,
    consume_amount REAL NOT NULL DEFAULT 0,
    student_count INTEGER NOT NULL DEFAULT 0,
    staff_count INTEGER NOT NULL DEFAULT 0,
    fetched_at TEXT NOT NULL DEFAULT (${SQL_NOW}),
    PRIMARY KEY (owner_id, stat_date)
  );
  CREATE INDEX IF NOT EXISTS idx_ops_daily_consume_month ON renewal_ops_daily_consume(owner_id, stat_month, stat_date);

  -- BI 财务类/营业收入日表快照：财务确认口径，保留实收/优惠资金与历史冲销原值；不等同于银行到账现金流。
  CREATE TABLE IF NOT EXISTS renewal_ops_daily_income (
    owner_id INTEGER NOT NULL DEFAULT 1,
    stat_date TEXT NOT NULL,
    stat_month TEXT NOT NULL,
    cash_received REAL NOT NULL DEFAULT 0,
    cash_reversal REAL NOT NULL DEFAULT 0,
    actual_income REAL NOT NULL DEFAULT 0,
    discount_received REAL NOT NULL DEFAULT 0,
    discount_reversal REAL NOT NULL DEFAULT 0,
    promotion_income REAL NOT NULL DEFAULT 0,
    total_income REAL NOT NULL DEFAULT 0,
    fetched_at TEXT NOT NULL DEFAULT (${SQL_NOW}),
    PRIMARY KEY (owner_id, stat_date)
  );
  CREATE INDEX IF NOT EXISTS idx_ops_daily_income_month ON renewal_ops_daily_income(owner_id, stat_month, stat_date);

  -- BI 现金流/组织现金流月报：只有月级新签/续费资金与目标，不是银行流水，也不与财务营业收入混算。
  CREATE TABLE IF NOT EXISTS renewal_ops_cashflow_month (
    owner_id INTEGER NOT NULL DEFAULT 1,
    stat_month TEXT NOT NULL,
    new_amount REAL NOT NULL DEFAULT 0,
    renewal_amount REAL NOT NULL DEFAULT 0,
    total_amount REAL NOT NULL DEFAULT 0,
    target_amount REAL NOT NULL DEFAULT 0,
    fetched_at TEXT NOT NULL DEFAULT (${SQL_NOW}),
    PRIMARY KEY (owner_id, stat_month)
  );

  -- BI 经营总览「个性化教学月报」月度分科快照：一行是一个月的一个科目；ALL_ID 是汇总行，不能和分科行相加。
  CREATE TABLE IF NOT EXISTS renewal_ops_teach_month (
    owner_id INTEGER NOT NULL DEFAULT 1,
    stat_month TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    subject_name TEXT NOT NULL,
    is_summary INTEGER NOT NULL DEFAULT 0,
    actual_hours REAL NOT NULL DEFAULT 0,
    plan_hours REAL NOT NULL DEFAULT 0,
    fetched_at TEXT NOT NULL DEFAULT (${SQL_NOW}),
    PRIMARY KEY (owner_id, stat_month, subject_id)
  );

  -- BI 排课产能监控（未来 30 天快照）：只有一张最新表头 + 逐日已排小时/教师数；排课计划不是实际课消。
  CREATE TABLE IF NOT EXISTS renewal_ops_capacity_snapshot (
    owner_id INTEGER PRIMARY KEY,
    range_from TEXT NOT NULL,
    range_to TEXT NOT NULL,
    total_hours REAL NOT NULL DEFAULT 0,
    total_teachers REAL NOT NULL DEFAULT 0,
    avg_teacher_hours REAL NOT NULL DEFAULT 0,
    fetched_at TEXT NOT NULL DEFAULT (${SQL_NOW})
  );
  CREATE TABLE IF NOT EXISTS renewal_ops_capacity_day (
    owner_id INTEGER NOT NULL DEFAULT 1,
    stat_date TEXT NOT NULL,
    scheduled_hours REAL NOT NULL DEFAULT 0,
    scheduled_teachers INTEGER NOT NULL DEFAULT 0,
    avg_teacher_hours REAL NOT NULL DEFAULT 0,
    fetched_at TEXT NOT NULL DEFAULT (${SQL_NOW}),
    PRIMARY KEY (owner_id, stat_date)
  );

  -- SSO 账号密码（AES-256-GCM 加密；每个用户一份，用于会话过期后一键重新出二维码）
  CREATE TABLE IF NOT EXISTS sso_credential (
    user_id INTEGER PRIMARY KEY,
    account TEXT NOT NULL,
    password_enc TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (${SQL_NOW})
  );

  -- 学校在校生人数（外部 Excel 导入，非 BI/BOSS 数据）。
  -- 口径：用户提供的「各学校各年级在校学生人数」表，作为渗透率分母。
  -- 每个 owner 保留一份当前生效的名单，导入即整表替换。
  CREATE TABLE IF NOT EXISTS renewal_school_roster (
    owner_id INTEGER NOT NULL DEFAULT 1,
    school TEXT NOT NULL,
    grade_index INTEGER NOT NULL,
    count INTEGER,
    source_file TEXT,
    imported_at TEXT NOT NULL DEFAULT (${SQL_NOW}),
    PRIMARY KEY (owner_id, school, grade_index)
  );

  -- BOSS 小班（班课）在读学生名单。BI 在册学生明细只含个性化学生，
  -- 班课学生从 BOSS 小班学生接口拉取，按学生 ID 与 BI 学生合并去重。
  CREATE TABLE IF NOT EXISTS renewal_boss_mini_class_student (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL DEFAULT 1,
    student_id TEXT NOT NULL,
    student_name TEXT NOT NULL,
    school_name TEXT,
    grade_name TEXT,
    student_grade_name TEXT,
    manager TEXT,
    campus TEXT,
    product_name TEXT,
    class_name TEXT,
    subject_name TEXT,
    teacher_name TEXT,
    student_status TEXT,
    mini_class_status TEXT,
    mini_class_student_status TEXT,
    remaining_hour REAL,
    start_date TEXT,
    fetched_at TEXT,
    source_row INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_boss_mini_class_owner ON renewal_boss_mini_class_student(owner_id);
  CREATE INDEX IF NOT EXISTS idx_boss_mini_class_student ON renewal_boss_mini_class_student(owner_id, student_id);

  -- BOSS 全量学生名单（在读学校分布的唯一学生数据源）。
  -- 拉取「上课中 / 新签 / 停课 / 结课」四种状态（毕业是历史学员，不拉）；
  -- 在读 = 主状态为上课中 / 新签。
  CREATE TABLE IF NOT EXISTS renewal_boss_student (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL DEFAULT 1,
    student_id TEXT NOT NULL,
    student_name TEXT NOT NULL,
    school_name TEXT,
    grade_name TEXT,
    manager TEXT,
    campus TEXT,
    status TEXT,
    status_label TEXT,
    one_on_one_status TEXT,
    one_on_one_status_label TEXT,
    one_on_one_remaining_hour REAL,
    otm_remaining_hour REAL,
    mini_remaining_hour REAL,
    personalized INTEGER NOT NULL DEFAULT 0,
    class_active INTEGER NOT NULL DEFAULT 0,
    fetched_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_boss_student_owner ON renewal_boss_student(owner_id);
  CREATE INDEX IF NOT EXISTS idx_boss_student_student ON renewal_boss_student(owner_id, student_id);
  `;
  // 停课事件的主键要带 product_type：同一学生同一科目同一天可以同时停 1对1 和 1对多
  // （2026-12 黄俊玮 物理 12-04 就是两条），少了它 INSERT OR REPLACE 会把一条吃掉，
  // 看板上的「停课激活」比 BI 合计少 1。这张表的内容全部由 BI 明细重建，老库直接drop 掉重来。
  const stopPk = (
    database.prepare('PRAGMA table_info(renewal_active_stop_event)').all() as Array<{ name: string; pk: number }>
  )
    .filter((column) => column.pk > 0)
    .map((column) => column.name);
  if (stopPk.length > 0 && !stopPk.includes('product_type')) {
    database.exec('DROP TABLE renewal_active_stop_event');
    log.info({ pk: stopPk.join(',') }, '停课事件表主键缺 product_type，重建');
  }

  // 账号隔离迁移（2026-12）：这些同步派生的全局表以前所有账号共用一份，看板之间会串数据。
  // 现在每张表按 owner_id 分区：缺列的旧表先改名腾位，由下面的建表 SQL 生成带 owner_id 的新表，
  // 再把旧行按管理员（id=1）回填后删掉旧表。旧库里的同步归属只可能是管理员一人的。
  const ownedTables: string[] = [
    'renewal_metric_fact',
    'renewal_subject_status_month',
    'renewal_active_stop_event',
    'renewal_metric_sync',
    'renewal_metric_raw',
    'renewal_weekly_group_metric',
    'renewal_source_archive_batch',
    'renewal_weekly_avg_week',
    'renewal_weekly_avg_row',
    'renewal_teacher_income',
    'renewal_ops_target',
    'renewal_ops_daily_consume',
    'renewal_ops_daily_income',
    'renewal_ops_cashflow_month',
    'renewal_ops_teach_month',
    'renewal_ops_capacity_snapshot',
    'renewal_ops_capacity_day',
  ];
  const legacyOwned: Array<{ table: string; legacy: string; columns: string[] }> = [];
  const fkWasOn = Number(database.pragma('foreign_keys', { simple: true })) === 1;
  try {
    if (fkWasOn) database.pragma('foreign_keys = OFF');
    database.pragma('legacy_alter_table = ON');
    // 重命名旧表、建新表、搬数据必须是一个原子操作；中途失败回滚旧表，避免留下半升级的库。
    database.exec('BEGIN IMMEDIATE');
    try {
      for (const table of ownedTables) {
        const columns = (database.prepare('PRAGMA table_info(' + table + ')').all() as Array<{ name: string }>).map(
          (c) => c.name,
        );
        if (columns.length === 0 || columns.includes('owner_id')) continue;
        const legacy = '_legacy_owned_' + table;
        database.exec('ALTER TABLE ' + table + ' RENAME TO ' + legacy);
        // 旧表上的索引改名后仍占着名字，先删掉，新的 CREATE INDEX IF NOT EXISTS 才会生效。
        const oldIndexes = database
          .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL")
          .all(legacy) as Array<{ name: string }>;
        for (const idx of oldIndexes) database.exec('DROP INDEX IF EXISTS "' + idx.name.replace(/"/g, '""') + '"');
        legacyOwned.push({ table, legacy, columns });
      }
      database.exec(sql);
      for (const item of legacyOwned) {
        // 只搬新表里仍然存在的列：例如排课产能快照以前是单例行 id=1，现在改用 owner_id 做主键，
        // 旧 id 列不再保留（新行由 owner_id 默认值 1 归到管理员）。
        const nextColumns = new Set(
          (database.prepare('PRAGMA table_info(' + item.table + ')').all() as Array<{ name: string }>).map(
            (c) => c.name,
          ),
        );
        const cols = item.columns
          .filter((c) => nextColumns.has(c) && c !== 'owner_id')
          .map((c) => '"' + c.replace(/"/g, '""') + '"')
          .join(', ');
        database.exec('INSERT INTO "' + item.table + '" (' + cols + ') SELECT ' + cols + ' FROM "' + item.legacy + '"');
        database.exec('DROP TABLE "' + item.legacy + '"');
      }
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
    if (legacyOwned.length > 0)
      log.info({ tables: legacyOwned.map((x) => x.table) }, '全局同步表已补 owner_id，历史数据归管理员');
  } finally {
    database.pragma('legacy_alter_table = OFF');
    if (fkWasOn) database.pragma('foreign_keys = ON');
  }

  // 老库通过补列升级；所有新增列都允许已有行保留空值/默认值。
  const ensureColumn = (table: string, column: string, definition: string): void => {
    const columns = database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (columns.some((item) => item.name === column)) return;
    database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  };

  ensureColumn('grid_students', 'teacher_stat_id', 'INTEGER');
  ensureColumn('grid_students', 'student_id', 'TEXT');
  ensureColumn('renewal_report', 'file_hash', 'TEXT');
  ensureColumn('renewal_import_error', 'error_type', "TEXT NOT NULL DEFAULT 'parse_error'");
  ensureColumn('renewal_import_error', 'severity', "TEXT NOT NULL DEFAULT 'error'");
  ensureColumn('renewal_import_error', 'column_number', 'INTEGER');
  ensureColumn('renewal_import_error', 'field_name', 'TEXT');
  ensureColumn('renewal_import_error', 'details_json', 'TEXT');
  ensureColumn('renewal_actual_perf', 'person_no', 'TEXT');
  ensureColumn('renewal_boss_sync', 'deposit_rows', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('renewal_boss_sync', 'deposit_amount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('renewal_plan_allocation', 'keshi_per_keci', 'REAL');
  ensureColumn('renewal_plan_allocation', 'capacity_per_keci', 'REAL');
  // 多阶段课表：winter_schedule 加 stage 列区分阶段（默认 winter）。
  ensureColumn('winter_schedule', 'stage', "TEXT NOT NULL DEFAULT 'winter'");
  // 旧库的 winter_schedule 唯一约束是 (owner_id, subject, teacher, student)，不含 stage，
  // 导致同步第二个阶段（如 winter_2027）时插入冲突。这里重建表，把 stage 纳入唯一约束。
  {
    const scheduleRow = database
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'winter_schedule'")
      .get() as { sql?: string } | undefined;
    if (scheduleRow?.sql && !scheduleRow.sql.includes('UNIQUE(owner_id, stage, subject, teacher, student)')) {
      database.exec(`
        CREATE TABLE winter_schedule_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          owner_id INTEGER NOT NULL DEFAULT 1,
          subject TEXT NOT NULL,
          teacher TEXT NOT NULL,
          student TEXT NOT NULL,
          class_type TEXT,
          time_slot TEXT,
          source_file_id TEXT,
          fetched_at TEXT NOT NULL DEFAULT (datetime('now', '+8 hours')),
          stage TEXT NOT NULL DEFAULT 'winter',
          UNIQUE(owner_id, stage, subject, teacher, student)
        );
        INSERT OR IGNORE INTO winter_schedule_new
          (id, owner_id, subject, teacher, student, class_type, time_slot, source_file_id, fetched_at, stage)
          SELECT id, owner_id, subject, teacher, student, class_type, time_slot, source_file_id, fetched_at, stage
          FROM winter_schedule;
        DROP TABLE winter_schedule;
        ALTER TABLE winter_schedule_new RENAME TO winter_schedule;
      `);
      database.exec('CREATE INDEX IF NOT EXISTS idx_winter_schedule_owner ON winter_schedule(owner_id)');
      database.exec(
        'CREATE INDEX IF NOT EXISTS idx_winter_schedule_student ON winter_schedule(owner_id, student, subject)',
      );
    }
  }
  // BI 排课数据总览每行带具体上课日 dt；周窗口快照里保留下来，页面才能给出「上次预排」到日。
  ensureColumn('renewal_plan_course', 'plan_date', 'TEXT');
  // 单科周平均（周）：中心周汇总值，用来展示连续两周趋势；明细只有科次行，不重复存汇总指标。
  ensureColumn('renewal_weekly_avg_week', 'subject_avg_count', 'REAL');
  ensureColumn('renewal_weekly_avg_week', 'total_subject_count', 'INTEGER');
  ensureColumn('renewal_weekly_avg_week', 'consume_hours', 'REAL');
  ensureColumn('renewal_ops_target', 'one_on_many_hours', 'REAL NOT NULL DEFAULT 0');
  // 课耗口径改成「已结算」后，未结算课次的小时数单独记账，不能并进 actual_hours
  ensureColumn('renewal_consumption_monthly', 'unsettled_hours', 'REAL');
  // 在册科次明细自带学管师/工号（和续科率同一份导出），窗口视图要按学管分派催续
  ensureColumn('renewal_remaining_hours', 'manager', 'TEXT');
  ensureColumn('renewal_remaining_hours', 'manager_no', 'TEXT');
  // 早先按「BI 报表会给班额 / 教师课时」猜出来加过 class_size、teacher_hours。
  // 2026-12-09 核过那张报表的 25 列，两列都不存在，值只能靠猜；留着会让后来的人
  // 以为表里有可信的教师课时，所以老库直接删列（SQLite 3.35+ 支持 DROP COLUMN）。
  for (const stale of ['class_size', 'teacher_hours']) {
    const columns = database.prepare('PRAGMA table_info(renewal_month_consume)').all() as Array<{ name: string }>;
    if (!columns.some((item) => item.name === stale)) continue;
    database.exec(`ALTER TABLE renewal_month_consume DROP COLUMN ${stale}`);
  }
  // renewal_plan_remaining 是本分支中途那版「按月 + 月初余额折算」的表，已被
  // renewal_plan_balance（科目日快照）取代。它只在这条未发布的分支上出现过，
  // 内容全部来自 BI 同步，可以重建，留着只会让人以为还剩一份「估算余额」。
  // 同一个统计月以前会被 BI、Boss 各建一条报告（bi:202612 / boss:202612），Excel 又是第三条，
  // 结果同一页看板上「课时」和「营收」永远落在不同的 report_id 上。这里把同月多条并成一条：
  // 有 Excel 就并到 Excel 那条，否则并到最早那条；只改子表归属，不动任何数值。
  const monthMerge = mergeMonthReports();
  if (monthMerge.merged > 0) {
    log.info({ merged: monthMerge.merged, groups: monthMerge.reports }, '同月多报告已合并');
  }

  // 老库孤儿行：早期连接没开 foreign_keys，覆盖式上传和删批次只删掉 renewal_report 主行，
  // 明细整批留在库里（界面上看不见，因为所有查询都按 report_id 取，但白占空间，
  // 也让「按月裸统计」的临时 SQL 多算）。这里按「父行不存在」清一遍，幂等。
  // 只清 report_id 非空的行：BI/Boss 同步日志里有 report_id 为 NULL 的失败记录，那些要留。
  let orphanRemoved = 0;
  for (const name of (
    database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'renewal%'").all() as Array<{
      name: string;
    }>
  ).map((row) => row.name)) {
    if (name === 'renewal_report') continue;
    const hasReportId = (database.prepare('PRAGMA table_info(' + name + ')').all() as Array<{ name: string }>).some(
      (col) => col.name === 'report_id',
    );
    if (!hasReportId) continue;
    const info = database
      .prepare(
        'DELETE FROM ' + name + ' WHERE report_id IS NOT NULL AND report_id NOT IN (SELECT id FROM renewal_report)',
      )
      .run();
    orphanRemoved += info.changes;
  }
  if (orphanRemoved > 0) log.info({ orphanRemoved }, '清掉没有主报告的孤儿明细行');

  // 早年月份被记成 failed 的「0 行业绩」改回 empty：Boss 里本来没签约，不是同步失败。
  const emptyFixed = database
    .prepare(
      "UPDATE renewal_boss_sync SET status = 'empty' WHERE status = 'failed' AND (message LIKE '%返回 0 行%' OR message LIKE '%没有签约业绩%')",
    )
    .run();
  if (emptyFixed.changes > 0) log.info({ emptyFixed: emptyFixed.changes }, '0 行业绩从 failed 改记 empty');

  database.exec('DROP TABLE IF EXISTS renewal_plan_remaining');
  ensureColumn('renewal_subject_detail', 'big_subject_group', 'TEXT');
  // 1对多一节课老师只上 N 小时、学生各记 N 小时，两种课时不是同一个数。
  // 明细里 consume_hours 是学生视角（每人一行）；BI 这张报表既不回班额也不回教师课时
  // （2026-12-09 核过 25 列），所以只有 1对1 的明细能当教师课时用，1对多 折不了，
  // 页面标「未折算」。不要再往这张表加 class_size / teacher_hours——那两列是猜出来的。

  database.exec(`
    CREATE INDEX IF NOT EXISTS idx_grid_students_teacher_stat ON grid_students(teacher_stat_id);
    CREATE INDEX IF NOT EXISTS idx_grid_students_student_id ON grid_students(student_id);
    DROP INDEX IF EXISTS idx_renewal_report_file_hash;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_renewal_report_file_hash
      ON renewal_report(uploaded_by, file_hash)
      WHERE file_hash IS NOT NULL AND uploaded_by IS NOT NULL;
  `);
  log.info('续费看板表结构已初始化');
}
