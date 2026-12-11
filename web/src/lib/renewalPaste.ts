import { api } from '../api/client';

/**
 * 个人业绩统计的「网页复制 → 粘贴」通路。
 *
 * 用户平时是在系统网页上看这张表，复制出来的是 HTML 表格而不是 xlsx；
 * 服务端按表头重新取列（见 server/src/renewal/parser.ts 的 parseActualPerfGrid），
 * 整块替换这一批的业绩行 —— 粘两次不会翻倍。
 */

export interface ActualPerfPasteResult {
  reportId: number;
  /** 明细行数（一份合同按产品拆开会是多行） */
  rows: number;
  /** 合同数：业绩人员 + 学生 + 年级 + 合同类型去重 */
  contracts: number;
  /** 业绩金额合计（元） */
  amount: number;
  /** 涉及几位业绩人员 */
  persons: number;
}

export interface ActualPerfPastePayload {
  /** 纯文本兜底：按行、按制表符切 */
  text?: string;
  /** 从剪贴板 HTML 解析出的二维表（保留合并单元格摊平后的列位置） */
  grid?: string[][];
}

export async function pasteActualPerf(reportId: number, payload: ActualPerfPastePayload): Promise<ActualPerfPasteResult> {
  return api.post<ActualPerfPasteResult>('/renewal/reports/' + reportId + '/actual-perf/paste', payload);
}
