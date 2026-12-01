/**
 * unknown catch 变量的统一错误属性访问。
 *
 * 背景：strict 模式下 catch 变量是 unknown，直接取 .message 等属性会编译失败。
 * 这里提供与旧版 any 类型化访问「运行时行为一致」的读取函数：
 * - Error 实例：返回对应属性
 * - 其它对象：若带有该字符串属性则返回，否则 undefined（与 any 访问结果一致）
 * - 非对象 throw 值（string/number 等）：undefined（any 访问同样为 undefined）
 *
 * 注意：不要用来读「只在自定义错误类上声明的字段」（如 statusCode），
 * 那些场景请用 instanceof 收窄后直接访问。
 */

function readStringProp(e: unknown, prop: 'message' | 'name' | 'stack'): string | undefined {
  if (e instanceof Error) {
    const v = e[prop];
    return typeof v === 'string' ? v : undefined;
  }
  if (e !== null && typeof e === 'object') {
    const v = (e as Record<string, unknown>)[prop];
    return typeof v === 'string' ? v : undefined;
  }
  return undefined;
}

/** 取错误消息（等价于旧代码 (e as any).message） */
export function errMsg(e: unknown): string | undefined {
  return readStringProp(e, 'message');
}

/** 取错误 name（用于 AbortError / UnsafeUrlError 等按名判断） */
export function errName(e: unknown): string | undefined {
  return readStringProp(e, 'name');
}

/** 取错误堆栈（仅 Error 实例有） */
export function errStack(e: unknown): string | undefined {
  return e instanceof Error ? e.stack : undefined;
}
