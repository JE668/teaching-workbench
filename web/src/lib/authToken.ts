/**
 * 统一读取登录令牌。
 *
 * 为什么单独抽一个函数：原来只有 api client 里维护令牌（内存 + localStorage），
 * 而 useRefresh 的 SSE / 轮询 / 手动触发刷新走了裸 fetch，完全没带 Authorization，
 * 结果是连接一建立就吃 401，日志里看着「连上了」实际上什么都没收到。
 * 任何需要自己发 fetch 的地方（EventSource、流式读取、上传进度回调）都该走这里。
 */
const TOKEN_KEY = 'token';

export function readAuthToken(): string | null {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    return token && token.length > 0 ? token : null;
  } catch {
    // 隐私模式 / 存储被禁用时 localStorage 会抛错，按未登录处理。
    return null;
  }
}

/** 给需要自行发请求的地方拼认证头；没有令牌时返回空对象，避免发出 `Bearer null`。 */
export function authHeaders(): Record<string, string> {
  const token = readAuthToken();
  return token ? { Authorization: 'Bearer ' + token } : {};
}
