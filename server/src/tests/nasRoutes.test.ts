import './setup.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, stopServer, req, createUser } from './helpers.js';

before(async () => {
  await startServer();
});
after(async () => {
  await stopServer();
});

test('群晖网盘状态需要登录', async () => {
  const r = await req('GET', '/api/nas/status');
  assert.equal(r.status, 401);
});

test('未配置 NAS_URL 时 configured 为 false', async () => {
  const prev = process.env.NAS_URL;
  delete process.env.NAS_URL;
  try {
    const token = await createUser('nas-status-off');
    const r = await req('GET', '/api/nas/status', { token });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { configured: false, url: null });
  } finally {
    if (prev !== undefined) process.env.NAS_URL = prev;
  }
});

test('配置了 https 的 NAS_URL 时 configured 为 true，且不回显地址', async () => {
  const prev = process.env.NAS_URL;
  process.env.NAS_URL = 'https://nas.example.test:5001/';
  try {
    const token = await createUser('nas-status-on');
    const r = await req('GET', '/api/nas/status', { token });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { configured: true, url: 'https://nas.example.test:5001/' });
  } finally {
    if (prev === undefined) delete process.env.NAS_URL;
    else process.env.NAS_URL = prev;
  }
});

test('NAS_URL 不是合法 http(s) 地址时 configured 为 false', async () => {
  const prev = process.env.NAS_URL;
  process.env.NAS_URL = 'not a url';
  try {
    const token = await createUser('nas-status-bad');
    const r = await req('GET', '/api/nas/status', { token });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { configured: false, url: null });
  } finally {
    if (prev === undefined) delete process.env.NAS_URL;
    else process.env.NAS_URL = prev;
  }
});
