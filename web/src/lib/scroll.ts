/**
 * 跳到页面里的某个块（#biz-plan / #biz-metrics 这类锚点）。
 *
 * react-router 只换地址栏，不会自己滚；块又是数据回来后才画出来的，所以调用方要等
 * 数据到了再调用一次。返回 false 表示这一块还没出现（或者在没有 scrollIntoView 的环境里跑），
 * 调用方不用管，安静跳过就好。
 */
export function scrollToHash(hash: string): boolean {
  const id = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!id) return false;
  const target = document.getElementById(id);
  if (!target || typeof target.scrollIntoView !== 'function') return false;
  target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return true;
}
