/** 本地自然日口径的日期工具。
 *  “今天/近 N 天”必须按浏览器所在时区的日历日算；
 *  直接用 toISOString().slice(0,10) 拿到的是 UTC 日期，东八区 00:00–08:00 会差一天。 */

/** 本地自然日的 YYYY-MM-DD */
export function localDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 本地今天往前推 days 个自然日的 YYYY-MM-DD（取中午，避开夏令时切换的零点边界） */
export function localDaysAgoKey(days: number, now: Date = new Date()): string {
  return localDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, 12));
}

/** 本地自然日的「YYYY-MM-DD HH:mm」：图片页脚写「生成于」时用，不能用 toISOString（东八区会少 8 小时） */
export function localStamp(date: Date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${localDateKey(date)} ${hh}:${mm}`;
}

/** 本地今天零点的毫秒时间戳 */
export function startOfLocalDay(now: Date = new Date()): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}
