/**
 * 比例的统一写法。
 *
 * 全站的金额早就统一到 lib/money.ts 的两位小数了，比例这边一直是各处 toFixed(1)：
 * 同一屏里「续生 60.9%」和明细里的「66.7%」精度不同，读的人会以为是两个口径。
 * 这里收一个口子，续费分析的 BI 大板一律用它；改精度只改这一处。
 *
 * 负零要单独挡掉：-0.001 会印成「-0.00%」，看着像真的跌了。
 */
export function pct2(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const rounded = Math.abs(value) < 0.005 ? 0 : value;
  return rounded.toFixed(2) + '%';
}

/** 百分点差（两个比例相减）：56.10% → 60.85% 说「+4.75 pt」，不说「+8.5%」 */
export function pt2(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const rounded = Math.abs(value) < 0.005 ? 0 : value;
  return (rounded > 0 ? '+' : rounded < 0 ? '−' : '') + Math.abs(rounded).toFixed(2) + ' pt';
}
