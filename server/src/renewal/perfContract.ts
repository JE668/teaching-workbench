/**
 * 一份续费合同的身份：业绩人员 + 学生 + 年级 + 合同类型。
 *
 * 个人业绩统计按「合同 × 产品」拆行：一个学生一次续了 1对1 + 1对多，
 * 导出里是两行、但只签了一份合同。用行数当合同数会把单均合同额算小
 * （真实批次 170 行 / 157 份），也会让两个看板的数字互相打架。
 *
 * 续费看板（现金流）与经营看板（营业收入）共用这一把尺，任何一侧改口径
 * 都必须改这里，不许各留一份。
 */
export function perfContractKey(
  person: string | null | undefined,
  student: string | null | undefined,
  grade: string | null | undefined,
  contractType: string | null | undefined,
): string {
  return [person, student, grade, contractType].map((part) => (part ?? '').trim()).join('\u0001');
}
