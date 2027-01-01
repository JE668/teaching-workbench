import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';
import { log } from '../utils/logger.js';
import { renewalDb } from './db.js';

/**
 * SSO 账号密码的可逆保存。
 *
 * 为什么必须可逆：数据平台 SSO 每次登录都要过一次二次验证（企业微信扫码），
 * 密码只是第一段；要让「会话被空闲踢掉之后一点就能重新出二维码」，就必须能原样再发一次 signin。
 * hash 拿不回明文，明文落库等于把公司账号交给一块硬盘，所以用 AES-256-GCM 加密后存。
 *
 * 密钥优先取环境变量 SSO_VAULT_KEY（32 字节 hex 或 base64）；没有就在 DATA_DIR 里生成一份 0600 的文件，
 * 只在本机可读。换了机器/删了密钥，密码就解不开——这是期望行为，重新登录一次即可。
 */

const KEY_FILE = path.join(env.DATA_DIR, 'sso-vault.key');

function readKey(): Buffer {
  const fromEnv = process.env.SSO_VAULT_KEY?.trim();
  if (fromEnv) {
    const hex = /^[0-9a-fA-F]{64}$/.test(fromEnv) ? Buffer.from(fromEnv, 'hex') : null;
    if (hex) return hex;
    const b64 = Buffer.from(fromEnv, 'base64');
    if (b64.length === 32) return b64;
    throw new Error('SSO_VAULT_KEY 必须是 32 字节（64 位 hex 或 base64）');
  }
  if (fs.existsSync(KEY_FILE)) {
    const buf = Buffer.from(fs.readFileSync(KEY_FILE, 'utf8').trim(), 'hex');
    if (buf.length === 32) return buf;
  }
  const fresh = crypto.randomBytes(32);
  fs.writeFileSync(KEY_FILE, fresh.toString('hex'), { mode: 0o600 });
  log.info({ file: KEY_FILE }, '已生成 SSO 凭据加密密钥');
  return fresh;
}

let cachedKey: Buffer | null = null;

function key(): Buffer {
  if (!cachedKey) cachedKey = readKey();
  return cachedKey;
}

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64'), tag.toString('base64'), enc.toString('base64')].join(':');
}

export function decryptSecret(payload: string): string {
  const [version, ivB64, tagB64, dataB64] = payload.split(':');
  if (version !== 'v1' || !ivB64 || !tagB64 || !dataB64) throw new Error('凭据格式不认识');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
}

export interface SavedCredential {
  account: string;
  hasPassword: boolean;
  updatedAt: string | null;
}

export function saveCredential(userId: number, account: string, password: string): SavedCredential {
  renewalDb
    .prepare(
      `
    INSERT INTO sso_credential (user_id, account, password_enc, updated_at)
    VALUES (?, ?, ?, datetime('now', '+8 hours'))
    ON CONFLICT(user_id) DO UPDATE SET account = excluded.account, password_enc = excluded.password_enc, updated_at = excluded.updated_at
  `,
    )
    .run(userId, account, encryptSecret(password));
  return { account, hasPassword: true, updatedAt: new Date().toISOString() };
}

export function readCredential(userId: number): SavedCredential | null {
  const row = renewalDb
    .prepare('SELECT account, password_enc, updated_at FROM sso_credential WHERE user_id = ?')
    .get(userId) as { account: string; password_enc: string; updated_at: string } | undefined;
  if (!row) return null;
  return { account: row.account, hasPassword: Boolean(row.password_enc), updatedAt: row.updated_at };
}

/** 取出已保存的密码；解不开（密钥换过）时返回 null，让上层退回手输。 */
export function revealPassword(userId: number): string | null {
  const row = renewalDb.prepare('SELECT password_enc FROM sso_credential WHERE user_id = ?').get(userId) as
    { password_enc: string } | undefined;
  if (!row?.password_enc) return null;
  try {
    return decryptSecret(row.password_enc);
  } catch (err) {
    log.warn({ err: (err as Error).message }, '保存的 SSO 密码解不开，需要重新输入');
    return null;
  }
}

export function clearCredential(userId: number): void {
  renewalDb.prepare('DELETE FROM sso_credential WHERE user_id = ?').run(userId);
}
