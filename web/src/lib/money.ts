/**
 * 看板金额的统一写法：万元、两位小数。
 *
 * 为什么统一到两位：一位小数会把千元级差额抹平。目标是 32.00 万、已收 31.94 万，
 * 都四舍五入成 32.0 / 31.9，缺口看上去就差了上千块——同一个数在两个页面上
 * 还会印成不同的样子（经营看板 326 万、续费看板 325.98 万），读的人会以为是两笔钱。
 *
 * 所以续费看板（money2）与经营看板（营业收入 / 课时消耗）都从这里取，
 * 改精度只改这一个函数，不要各页自己再写一份。
 */
export function wan2(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return (value / 10000).toFixed(2) + ' 万';
}

/**
 * 小额金额：一万以下改印元。
 * 退费冲负、几百块的代签单用「万」会印成 −0.03 万，不如直接写 320 元。
 */
export function yuanSmall(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  if (Math.abs(value) < 10000) return Math.round(value).toLocaleString('zh-CN') + ' 元';
  return wan2(value);
}
