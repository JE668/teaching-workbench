import { renewalDb, SQL_NOW } from './db.js';

/** 预存转化识别用到的产品名：真实导出里产品列常写「一对一」，只在个别系统里写「预存转化」。 */
export const PREPAID_TRANSFER_PRODUCT = '预存转化';
/** 没有按月配置时沿用的默认面额，与改规则前的硬编码保持一致。 */
export const DEFAULT_PREPAID_AMOUNT = 500;
export const MAX_PREPAID_AMOUNT = 1_000_000;

export interface PrepaidRuleDto {
  /** 规则适用的统计月（YYYY-MM），即报表的 stat_month */
  statMonth: string;
  /** 本月实际生效的面额 */
  faceAmount: number;
  /** 缺省面额，恢复默认时回到它 */
  defaultAmount: number;
  /** true = 本月还没有单独配置，用的是缺省面额 */
  isDefault: boolean;
}

/** 读某账号某统计月的预存转化面额；没配置时回退默认 500，不往库里写默认行。 */
export function getPrepaidRule(
  userId: number | null | undefined,
  statMonth: string | null | undefined,
): PrepaidRuleDto {
  const month = String(statMonth ?? '').trim();
  let custom: number | null = null;
  if (userId != null && month !== '') {
    const row = renewalDb
      .prepare('SELECT face_amount FROM renewal_prepaid_rule WHERE user_id = ? AND stat_month = ?')
      .get(userId, month) as { face_amount: number } | undefined;
    const value = Number(row?.face_amount);
    if (row && Number.isFinite(value) && value > 0) custom = value;
  }
  return {
    statMonth: month,
    faceAmount: custom ?? DEFAULT_PREPAID_AMOUNT,
    defaultAmount: DEFAULT_PREPAID_AMOUNT,
    isDefault: custom === null,
  };
}

/** 校验并规整用户输入的面额：必须是有限正数，最多保留两位小数。 */
export function parseFaceAmount(raw: unknown): number {
  let value: unknown = raw;
  if (typeof value === 'string' && value.trim() !== '') value = Number(value);
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('请输入有效的预存面额');
  const amount = Math.round(value * 100) / 100;
  if (amount <= 0) throw new Error('预存面额必须大于 0');
  if (amount > MAX_PREPAID_AMOUNT) throw new Error('预存面额过大（上限 ' + MAX_PREPAID_AMOUNT + ' 元）');
  return amount;
}

/**
 * 保存某批次的月度面额规则；faceAmount 传 null 表示恢复默认。
 * 规则按「批次所属账号 + 统计月」存，同月重导批次不用重配，也不影响别的月份和别的账号。
 */
export function savePrepaidRule(reportId: number, rawFaceAmount: unknown, userId: number): PrepaidRuleDto {
  const report = renewalDb.prepare('SELECT stat_month, uploaded_by FROM renewal_report WHERE id = ?').get(reportId) as
    { stat_month: string | null; uploaded_by: number | null } | undefined;
  if (!report) throw new Error('批次不存在，可能已被删除或更新，请刷新后重试');
  const month = String(report.stat_month ?? '').trim();
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('该批次没有统计月份，不能保存月度规则');
  const owner = report.uploaded_by ?? userId;
  if (rawFaceAmount === null) {
    renewalDb.prepare('DELETE FROM renewal_prepaid_rule WHERE user_id = ? AND stat_month = ?').run(owner, month);
    return getPrepaidRule(owner, month);
  }
  const amount = parseFaceAmount(rawFaceAmount);
  renewalDb
    .prepare(
      `
    INSERT INTO renewal_prepaid_rule (user_id, stat_month, face_amount, updated_by)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, stat_month) DO UPDATE SET
      face_amount = excluded.face_amount,
      updated_by = excluded.updated_by,
      updated_at = ${SQL_NOW}
  `,
    )
    .run(owner, month, amount, userId);
  return getPrepaidRule(owner, month);
}
