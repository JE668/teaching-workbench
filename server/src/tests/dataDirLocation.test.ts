import './setup.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  dataDirInRepoWarning,
  findGitWorkTree,
  migrateLegacyDataDir,
  resolveDefaultDataDir,
} from '../config/dataDirLocation.js';

function makeRepo(): { repo: string; appRoot: string } {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-test-git-'));
  fs.mkdirSync(path.join(repo, '.git'));
  const appRoot = path.join(repo, 'server');
  fs.mkdirSync(appRoot);
  return { repo, appRoot };
}

function makeContainerRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-test-app-'));
  fs.mkdirSync(path.join(root, 'dist'));
  return root;
}

test('findGitWorkTree 从子目录向上找到仓库根', () => {
  const { repo, appRoot } = makeRepo();
  assert.equal(findGitWorkTree(appRoot), fs.realpathSync(repo));
});

test('findGitWorkTree 认 .git 文件：worktree / submodule 用的是文件', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-test-wt-'));
  fs.writeFileSync(path.join(root, '.git'), 'gitdir: /somewhere/.git/worktrees/branch');
  const nested = path.join(root, 'server', 'data');
  fs.mkdirSync(nested, { recursive: true });
  assert.equal(findGitWorkTree(nested), fs.realpathSync(root));
});

test('找不到 .git 时返回 null：容器里 /app 不是 work tree', () => {
  const root = makeContainerRoot();
  assert.equal(findGitWorkTree(root), null);
});

test('仓库里跑本地服务：默认数据目录搬到用户目录', () => {
  const { appRoot } = makeRepo();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-test-home-'));
  assert.equal(
    resolveDefaultDataDir({ appRoot, homeDir: home }),
    path.join(home, '.teaching-workbench', 'data'),
  );
});

test('容器里跑：仍是应用根下的 data，compose 的挂载点不变', () => {
  const appRoot = makeContainerRoot();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-test-home-'));
  assert.equal(resolveDefaultDataDir({ appRoot, homeDir: home }), path.join(fs.realpathSync(appRoot), 'data'));
});

test('数据目录落在仓库里时给出可操作的告警', () => {
  const { repo, appRoot } = makeRepo();
  const message = dataDirInRepoWarning(path.join(appRoot, 'data'));
  assert.ok(message, '应当告警');
  assert.match(message, /SECURITY/);
  assert.ok(message.includes(fs.realpathSync(repo)), '要写清仓库根');
  assert.match(message, /ALLOW_DATA_IN_REPO=1/);
});

test('测试专用目录（.e2e-data / tw-test-*）在仓库里也不告警', () => {
  const { appRoot } = makeRepo();
  assert.equal(dataDirInRepoWarning(path.join(appRoot, '.e2e-data')), null);
  assert.equal(dataDirInRepoWarning(path.join(appRoot, 'tw-test-abc')), null);
});

test('老位置的库会复制到新默认目录，老目录原样保留', () => {
  const { appRoot } = makeRepo();
  const legacy = path.join(appRoot, 'data');
  fs.mkdirSync(path.join(legacy, 'uploads'), { recursive: true });
  fs.writeFileSync(path.join(legacy, 'renewal.db'), 'db-bytes');
  fs.writeFileSync(path.join(legacy, '.jwt_secret'), 'secret');
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tw-test-new-')), 'data');

  const message = migrateLegacyDataDir({ legacyDir: legacy, dataDir: target, enabled: true });
  assert.ok(message && message.includes('已把老位置的数据复制过来'));
  assert.equal(fs.readFileSync(path.join(target, 'renewal.db'), 'utf8'), 'db-bytes');
  assert.equal(fs.readFileSync(path.join(target, '.jwt_secret'), 'utf8'), 'secret');
  assert.ok(fs.existsSync(path.join(legacy, 'renewal.db')), '老目录要留着当备份');
});

test('显式配了 DATA_DIR、或新目录已有数据时不做迁移', () => {
  const { appRoot } = makeRepo();
  const legacy = path.join(appRoot, 'data');
  fs.mkdirSync(legacy, { recursive: true });
  fs.writeFileSync(path.join(legacy, 'renewal.db'), 'db-bytes');
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tw-test-new-')), 'data');

  assert.equal(migrateLegacyDataDir({ legacyDir: legacy, dataDir: target, enabled: false }), null);
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'renewal.db'), 'own-bytes');
  assert.equal(migrateLegacyDataDir({ legacyDir: legacy, dataDir: target, enabled: true }), null);
  assert.equal(fs.readFileSync(path.join(target, 'renewal.db'), 'utf8'), 'own-bytes', '不允许覆盖已有数据');
});

test('数据目录在仓库外不告警；明确接受风险时也不告警', () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-test-out-'));
  assert.equal(dataDirInRepoWarning(path.join(outside, 'data')), null);
  const { appRoot } = makeRepo();
  assert.equal(dataDirInRepoWarning(path.join(appRoot, 'data'), { allowInRepo: true }), null);
});
