/**
 * 指标清单：从 BI 与教学平台按月抓哪些报表。
 *
 * 分两拨用：BI 那十张进「经营总览」，教学平台那四张进「教学服务 3S」页。
 * 3S 是这家机构教学服务体系的叫法（课堂反馈 / 个辅方案 / 阶段评估 / 课前备课），
 * 不是 Subject/Service/Study 三个 S；分组只是给 BI 指标分类用。
 *
 * 为什么是一张「报表清单 + 标签匹配」，而不是在代码里写死列名：
 * 之前给教师课时猜过列名（CLASS_SIZE_FIELDS / TEACHER_HOURS_FIELDS），
 * 实测那张报表 25 列里一个都没有，页面整整一栏永远是 null。
 * 这里的规则改成：先问 BI「这张报表有哪些列」（/api/v2.0/struct?reportID=X，
 * 不需要任何筛选参数），再按中文列标签认指标；认不出来的列原样记进库并
 * 出现在体检面板里，不猜、不静默丢。
 *
 * select 的字段名各报表不同（sum_month / month / dt），还常常要求成对的
 * <filter>_id0 + <filter>_id_list 都给 ALL_ID，少一个就 400。所以每个报表
 * 都给一组候选键，同步时按 BI 的报错自适应增删（见 metricSync.ts 的 resolveSelect）。
 */

export type MetricGroupKey = 'subject' | 'service' | 'study';

export interface MetricGroupDef {
  key: MetricGroupKey;
  /** 分组标题，页面上直接用 */
  label: string;
  /** 3S 里的那个英文 S */
  title: string;
  hint: string;
}

/**
 * 指标分组（只是分类，不叫 3S）：
 *  学科运营 —— 课排得满不满：饱和度、单科周平均、单位周平均
 *  服务过程 —— 服务跟不跟得上：反馈、辅导计划、评价覆盖率、备课
 *  学业成果 —— 续得下续不下、钱收不收得回：续结比、激停比、返学率、营收、现金流
 */
export const METRIC_GROUPS: MetricGroupDef[] = [
  {
    key: 'subject',
    label: '学科运营',
    title: 'Subject',
    hint: '饱和度与周平均：一周排得满不满、每个学生每周上多少',
  },
  {
    key: 'service',
    label: '服务过程',
    title: 'Service',
    hint: '反馈、辅导计划、评价覆盖率、备课：课上完之后服务有没有跟上',
  },
  {
    key: 'study',
    label: '学业成果',
    title: 'Study',
    hint: '续结比、激停比、返学率、营业收入、现金流：续得下续不下、钱收不收得回',
  },
];

/** 数据源：BI 走 /vodka/report；teaching 走教学数据提取落库的行 */
export type MetricSource = 'bi' | 'teaching';

export interface MetricReportDef {
  /** 落库的 report_code。BI 用 BI 的 reportID；教学平台用 teaching.<model> */
  code: string;
  title: string;
  group: MetricGroupKey;
  source: MetricSource;
  /**
   * 按月筛选用的 select 键候选（按顺序试）。
   * BI 的月报表有的叫 sum_month，有的叫 month / stat_month，各自只认一个。
   */
  monthKeys: string[];
  /** 需要额外带的过滤键（多数组要求 ALL_ID），给不到的会在同步时报错并记录 */
  extraKeys: string[];
  /** 非 ALL_ID 的固定筛选值（如返学率的 grade_id = GRADE_ALL_ID）；未列出的 extraKeys 默认 ALL_ID */
  filterValues?: Record<string, string>;
  /** 该报表按 BI 默认统计期取数（如 returnPeriod），不能拿自然月硬套；只写一份到所选月 */
  periodTable?: string;
  /** 读本地专用快照，不再向 BI 重新请求（避免与独立快照任务重复或报错） */
  snapshot?: 'cashflow-month';
  /** 只认这几个列标签当主指标（其余数值列仍会入库，只是排后面） */
  primary?: string[];
  /** 卡片上的一句口径说明 */
  note?: string;
}

export const BI_ORG_ALL = 'ALL_ID';

/**
 * 营收、现金流、饱和度、单科周平均、单位周平均、科次续结比、科次激停比 —— 七张。
 * reportID 抄自 BI 目录（/api/v2.0/catalog），不是猜的；select 键按 BI 前端同族报表的
 * 惯例给，同步时会自适应纠正。
 */
export const METRIC_REPORTS: MetricReportDef[] = [
  {
    code: 'rptXhIncomeCampusMon',
    title: '营业收入（学习中心·月）',
    group: 'study',
    source: 'bi',
    monthKeys: ['sum_month', 'month', 'stat_month'],
    extraKeys: ['branch_tag_id', 'grade_id', 'product_type', 'product_character_id', 'department_id', 'staff_account'],
    primary: ['营业收入', '收入合计', '确认收入'],
    note: '财务口径的确认收入，和 Boss 的签约现金流不是一回事',
  },
  {
    code: 'cashflowOrgViewMon',
    title: '现金流（运营视窗·月）',
    group: 'study',
    source: 'bi',
    monthKeys: ['sum_month', 'month', 'stat_month'],
    extraKeys: ['branch_tag_id', 'grade_id', 'product_type', 'product_character_id', 'department_id', 'staff_account'],
    primary: ['现金流', '收款', '业绩'],
    note: '运营视窗的现金流，按月；由本地现金流月快照映射，不再单独请求 BI',
    snapshot: 'cashflow-month',
  },
  {
    code: 'subjectGroupSaturationMon',
    title: '饱和度（科组·月）',
    group: 'subject',
    source: 'bi',
    monthKeys: ['sum_month', 'month', 'stat_month'],
    extraKeys: ['subject_group_id', 'subject_id'],
    primary: ['饱和度', '课时饱和度', '排课饱和度'],
    note: '饱和度 = 已排/可排，看的是课表填满程度',
  },
  {
    code: 'rptXhPersonSubjectGroupSubjectAvgMon',
    title: '单科周平均（科组·月）',
    group: 'subject',
    source: 'bi',
    monthKeys: ['sum_month', 'month', 'stat_month'],
    extraKeys: ['subject_group_id', 'subject_group_type', 'grade_id', 'branch_tag_id', 'staff_account'],
    primary: ['单科周平均', '周平均', '科次周平均'],
    note: '一个科目一周平均排几节',
  },
  {
    code: 'rptXhPersonSubjectGroupStudentAvgMon',
    title: '单位周平均（学生·月）',
    group: 'subject',
    source: 'bi',
    monthKeys: ['sum_month', 'month', 'stat_month'],
    extraKeys: ['subject_group_id', 'subject_group_type', 'grade_id', 'branch_tag_id', 'staff_account'],
    primary: ['单位周平均', '学生周平均', '生均周课时'],
    note: '一个学生一周平均上几节（或几小时）',
  },
  {
    code: 'subjectGroupRenewFinishMon',
    title: '科次续结比（科组·月）',
    group: 'study',
    source: 'bi',
    monthKeys: ['sum_month', 'month', 'stat_month'],
    extraKeys: ['subject_group_id', 'subject_group_type', 'grade_id', 'branch_tag_id', 'staff_account'],
    primary: ['续结比', '科次续结比', '续结率'],
    note: '这个月结课的科次里，有多少续上了',
  },
  {
    code: 'subjectGroupActiveStopMon',
    title: '科次激停比（科组·月）',
    group: 'study',
    source: 'bi',
    monthKeys: ['sum_month', 'month', 'stat_month'],
    extraKeys: ['subject_group_id', 'subject_group_type', 'grade_id', 'branch_tag_id', 'staff_account'],
    primary: ['激停比', '科次激停比', '停课率'],
    note: '激活的科次里有多少又停了',
  },
  {
    code: 'rptXhReturnSubjectRate',
    title: '科次返学率（科组·月）',
    group: 'study',
    source: 'bi',
    monthKeys: ['dt'],
    extraKeys: ['product_type', 'grade_id', 'subject_group_id', 'subject_id', 'teacher_type', 'study_manager_type'],
    filterValues: { grade_id: 'GRADE_ALL_ID' },
    periodTable: 'returnPeriod',
    primary: ['科次返学率', '返学率', '返学科次'],
    note: '科次口径返学率；按 BI 当前返学统计期（returnPeriod 默认项，不等于自然月），快照记在所选月',
  },
  {
    code: 'rptXhReturnStudentRate',
    title: '学生返学率（学管·月）',
    group: 'study',
    source: 'bi',
    monthKeys: ['dt'],
    extraKeys: ['product_type', 'grade_id', 'study_manager_type'],
    filterValues: { grade_id: 'GRADE_ALL_ID' },
    periodTable: 'returnPeriod',
    primary: ['学生返学率', '返学率', '返学人数'],
    note: '学生口径返学率；按 BI 当前返学统计期（不等于自然月），与科次返学率的分子不同（人 vs 科次）',
  },
  {
    code: 'rptXhPersonConsumeSubjectMon',
    title: '个性化辅导科次（月）',
    group: 'subject',
    source: 'bi',
    monthKeys: ['sum_month', 'month', 'stat_month'],
    extraKeys: ['grade_id', 'subject_id', 'product_type', 'product_character_id', 'campus_id', 'staff_account'],
    primary: ['辅导科次', '已辅导科次', '科次'],
    note: '本月真正上了多少科次（BI 实时），Excel 还没结算的月份也能拿到',
  },
];

/** 教学平台四张报表：不是 BI，数据来自「教学数据提取」落了库的行，按上课月份汇总 */
export const TEACHING_REPORTS: MetricReportDef[] = [
  {
    code: 'teaching.feedback',
    title: '反馈上传（教学平台）',
    group: 'service',
    source: 'teaching',
    monthKeys: [],
    extraKeys: [],
    primary: ['应上传', '已上传', '完成率'],
    note: '按上课日期归月；应上传 = 应写反馈的课次',
  },
  {
    code: 'teaching.tutorplan',
    title: '辅导计划（教学平台）',
    group: 'service',
    source: 'teaching',
    monthKeys: [],
    extraKeys: [],
    primary: ['计划数', '完成数', '完成率'],
    note: '计划数 vs 完成数，也是按上课月',
  },
  {
    code: 'teaching.evaluate_analysis',
    title: '评价分析（教学平台）',
    group: 'service',
    source: 'teaching',
    monthKeys: [],
    extraKeys: [],
    primary: ['应考核科次', '按时完成科次', '考核率', '完成率'],
    note: '阶段评估按学期发布、行里没有上课日期，落库时归到提取当月；率口径为考核率（按时完成 ÷ 应考核），不是覆盖率',
  },
  {
    code: 'teaching.prepare',
    title: '备课（教学平台）',
    group: 'service',
    source: 'teaching',
    monthKeys: [],
    extraKeys: [],
    primary: ['应上传', '已上传', '完成率'],
    note: '备课上传情况',
  },
];

export const ALL_METRIC_REPORTS: MetricReportDef[] = [...METRIC_REPORTS, ...TEACHING_REPORTS];

export function metricReportOf(code: string): MetricReportDef | undefined {
  return ALL_METRIC_REPORTS.find(item => item.code === code);
}

/** 数值列的单位猜测：只影响显示格式，不影响值。认不出就按纯数字显示。 */
export type MetricUnit = 'pct' | 'money' | 'hours' | 'count' | 'number';

export function guessUnit(prop: string, label: string): MetricUnit {
  const text = label + ' ' + prop;
  if (/率|占比|比$|比例|覆盖/.test(text)) return 'pct';
  if (/金额|收入|现金|业绩|费|额/.test(text) && !/次/.test(text)) return 'money';
  if (/小时|课时/.test(text)) return 'hours';
  if (/人数|学生数|科次|次数|个数|单量|数量/.test(text)) return 'count';
  return 'number';
}

/** 这些列不是指标：ID、工号、排序号、月份。留着只会把卡片塞满。 */
export function isDimensionNoise(prop: string): boolean {
  return /(^|_)(id|no|order)$/.test(prop)
    || /_id$|_no$|_order$/.test(prop)
    || /^(sum_month|month|dt|period)$/.test(prop)
    || /order$/.test(prop);
}
