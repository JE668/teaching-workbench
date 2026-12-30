import fs from 'fs';
import path from 'path';
import { env } from '../config/env.js';

/**
 * 账号私有会话文件的存放路径。
 *
 * BI / Boss / 教学平台的登录态以前是 DATA_DIR 下的单个全局文件，任何登录账号同步时
 * 都会拿到同一条会话，等于互相借用登录态。现在按 userId 分目录存放：
 *   DATA_DIR/sessions/<userId>/bi-session.json
 * 读取、保存、清除都必须带当前登录用户。
 */

/** 校验 userId（不合法直接抛错，避免拼出 sessions/undefined 或 ../ 之类路径）。 */
export function assertSessionUserId(userId: number): number {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error('无效的用户 ID，不能读写会话文件');
  return userId;
}

export function userSessionDir(userId: number): string {
  return path.join(env.DATA_DIR, 'sessions', String(assertSessionUserId(userId)));
}

/** filename 只允许固定的会话文件名（不含路径分隔符）。 */
export function userSessionFile(userId: number, filename: string): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(filename) || filename.includes('..')) {
    throw new Error('无效的会话文件名：' + filename);
  }
  return path.join(userSessionDir(userId), filename);
}

/** 旧版全局会话文件：升级后归第一个管理员一次性迁移，普通账号不再共享。 */
export const LEGACY_SESSION_FILENAMES = ['bi-session.json', 'boss-session.json', 'teaching-access-token.json'];

export function migrateLegacySessionFiles(userId: number): string[] {
  const dir = userSessionDir(userId);
  const moved: string[] = [];
  for (const filename of LEGACY_SESSION_FILENAMES) {
    const legacy = path.join(env.DATA_DIR, filename);
    if (!fs.existsSync(legacy)) continue;
    const dest = userSessionFile(userId, filename);
    if (fs.existsSync(dest)) continue; // 已有账号自己的会话，不覆盖旧文件也不删
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.renameSync(legacy, dest);
    try {
      fs.chmodSync(dest, 0o600);
    } catch {
      /* Windows 上 chmod 语义有限 */
    }
    moved.push(filename);
  }
  return moved;
}
