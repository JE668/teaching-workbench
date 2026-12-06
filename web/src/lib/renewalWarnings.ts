/**
 * 导入问题的可读化。
 *
 * 后端 /reports/:id/errors 只给 error_type 这种机器码（formula_cache_missing 之类），
 * 页头气泡原先只显示一个总数「含 153 条警告」——用户看不出哪张表、哪类问题、
 * 会不会影响看板上的数字，只能被迫点进导入问题逐条翻。
 * 这里把机器码翻译成「是什么 + 影响什么」，气泡里按类型分组展示。
 */
export interface ImportIssueGroup {
  severity: 'error' | 'warning';
  errorType: string;
  count: number;
}

export interface ImportIssueLabel {
  /** 一句话说清是什么问题 */
  label: string;
  /** 对看板数字的影响（有哪些、没有哪些） */
  impact: string;
}

const LABELS: Record<string, ImportIssueLabel> = {
  formula_cache_missing: {
    label: '公式没有缓存值',
    impact: '导出文件保存时未写公式结果，这些单元格按空值导入；汇总仍按已有数据计算',
  },
  formula_error: {
    label: '公式计算结果为错误值',
    impact: '对应单元格按空值导入，相关汇总可能偏低',
  },
  summary_detail_mismatch: {
    label: '小计与明细之和对不上',
    impact: '看板以明细为准，表内小计仅供参考',
  },
  grid_truncated: {
    label: '学生名单被截断',
    impact: '名单超出单元格长度上限，末尾学生未导入，人数可能偏少',
  },
  missing_sheet: {
    label: '缺少工作表',
    impact: '对应维度没有数据，相关卡片为空',
  },
  missing_header: {
    label: '表头未识别',
    impact: '该表整表跳过，相关维度没有数据',
  },
  empty_key_data: {
    label: '关键列没有数据',
    impact: '该表没有可用行，相关维度为空',
  },
  empty_workbook: {
    label: '工作簿里没有数据',
    impact: '整批导入无内容',
  },
  xlsx_parse_error: {
    label: '文件无法解析',
    impact: '整批导入失败，需要重新导出后上传',
  },
  export_sheet_missing: {
    label: '导出缺表',
    impact: '导出文件未包含该工作表',
  },
  parse_error: {
    label: '解析异常',
    impact: '个别单元格按空值导入',
  },
};

export function describeImportIssue(errorType: string): ImportIssueLabel {
  return LABELS[errorType] ?? { label: errorType, impact: '未归类问题，可在导入问题里查看明细' };
}

/** 气泡里最多列几组，剩下的折成一句「另有 N 类」 */
export const MAX_VISIBLE_GROUPS = 3;

export function summarizeIssueGroups(groups: ImportIssueGroup[]) {
  const sorted = [...groups].sort((a, b) => b.count - a.count || a.errorType.localeCompare(b.errorType));
  return {
    visible: sorted.slice(0, MAX_VISIBLE_GROUPS),
    hiddenCount: Math.max(0, sorted.length - MAX_VISIBLE_GROUPS),
    hiddenRows: sorted.slice(MAX_VISIBLE_GROUPS).reduce((sum, group) => sum + group.count, 0),
  };
}
