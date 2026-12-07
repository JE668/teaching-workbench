import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initRenewalDb } from '../renewal/db.js';
import {
  clearCredential,
  decryptSecret,
  encryptSecret,
  readCredential,
  revealPassword,
  saveCredential,
} from '../renewal/ssoCredential.js';

/**
 * SSO 凭据仓：密码必须可逆（下次登录还要原样再发一次 signin），但不能明文落库。
 */
initRenewalDb();

const USER = 4242;

test('加密后的密文里看不到明文，同一密码两次加密结果也不同', () => {
  const a = encryptSecret('Company#2026');
  const b = encryptSecret('Company#2026');
  assert.ok(!a.includes('Company#2026'));
  assert.notEqual(a, b, '随机 IV：同一密码每次密文都不同');
  assert.equal(decryptSecret(a), 'Company#2026');
  assert.equal(decryptSecret(b), 'Company#2026');
});

test('被篡改的密文解不开，而不是悄悄返回半截密码', () => {
  const enc = encryptSecret('pw-1');
  const parts = enc.split(':');
  parts[3] = Buffer.from('tampered').toString('base64');
  assert.throws(() => decryptSecret(parts.join(':')));
});

test('保存后只回账号与「有没有密码」，不回密码本体', () => {
  clearCredential(USER);
  const saved = saveCredential(USER, 'X49763', 'pw-secret');
  assert.equal(saved.account, 'X49763');
  assert.equal(saved.hasPassword, true);
  const read = readCredential(USER);
  assert.equal(read?.account, 'X49763');
  assert.equal(read?.hasPassword, true);
  assert.ok(!JSON.stringify(read).includes('pw-secret'));
  assert.equal(revealPassword(USER), 'pw-secret');
});

test('再存一次是覆盖而不是堆出两行', () => {
  clearCredential(USER);
  saveCredential(USER, 'X49763', 'old');
  saveCredential(USER, 'X49763', 'new');
  assert.equal(revealPassword(USER), 'new');
});

test('清掉之后读不到，登录只能手输', () => {
  clearCredential(USER);
  assert.equal(readCredential(USER), null);
  assert.equal(revealPassword(USER), null);
});

test('两个用户的凭据互不串门', () => {
  clearCredential(USER);
  clearCredential(USER + 1);
  saveCredential(USER, 'X49763', 'pw-a');
  saveCredential(USER + 1, 'X138492', 'pw-b');
  assert.equal(revealPassword(USER), 'pw-a');
  assert.equal(revealPassword(USER + 1), 'pw-b');
  clearCredential(USER);
  clearCredential(USER + 1);
});
