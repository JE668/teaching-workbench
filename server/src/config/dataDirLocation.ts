import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * 数据目录选址。
 *
 * 为什么要有这个模块：DATA_DIR 里装的是学生明细、上传的 Excel、BI/Boss 会话 Cookie，
 * 以及能伪造任意用户 JWT 的 .jwt_secret。这些东西一旦落在仓库目录里，就只有 .gitignore
 * 拦着 —— 而 .gitignore 只挡顺手 git add，挡不住 git add -f、编辑器全局搜索的顺手复制、
 * 备份脚本的整目录打包。仓库要能随手 push / fork / 开 PR，数据不该在它里面。
 *
 * 因此默认值按「应用根在不在 git 仓库里」分流：
 * - 容器里（/app 是挂载进镜像的目录，没有 .git）：仍是 /app/data，compose 就挂在这里，
 *   沿用旧行为，不改部署口径；
 * - 本地 checkout（server/ 是仓库的一部分）：改用 ~/.teaching-workbench/data。
 * 显式配置 DATA_DIR 时一律以配置为准。
 */

const MAX_WALK_UP = 40;

/** 本地开发默认数据目录的目录名（挂在用户目录下）。 */
export const LOCAL_DATA_DIR_NAME = '.teaching-workbench';

/** 解析已存在的路径及其 symlink；不存在的末级目录逐级向上解析。 */
function canonicalPath(value: string): string {
  const resolved = path.resolve(value);
  try {
    return fs.realpathSync(resolved);
  } catch {
    const parent = path.dirname(resolved);
    if (parent === resolved) return resolved;
    return path.join(canonicalPath(parent), path.basename(resolved));
  }
}

/**
 * 从 startDir 逐级向上找 git work tree 的根（含 .git 目录或 .git 文件 —— worktree
 * 与 submodule 用的是文件）。找不到返回 null，例如容器里的 /app。
 */
export function findGitWorkTree(startDir: string): string | null {
  let current = canonicalPath(startDir);
  for (let depth = 0; depth < MAX_WALK_UP; depth += 1) {
    if (fs.existsSync(path.join(current, '.git'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
  return null;
}

export interface DefaultDataDirOptions {
  /** 应用根：本地为 server/，容器里为 /app。容器部署的 data/ 就在它下面。 */
  appRoot: string;
  /** 单测可注入，缺省读 os.homedir()。 */
  homeDir?: string;
}

/**
 * 未配置 DATA_DIR 时的默认目录。
 * 应用根不在 git 仓库里 → 沿用 <appRoot>/data（容器挂载点不变）；
 * 在仓库里 → 换成 <home>/.teaching-workbench/data。
 */
export function resolveDefaultDataDir(options: DefaultDataDirOptions): string {
  const appRoot = canonicalPath(options.appRoot);
  if (!findGitWorkTree(appRoot)) {
    return path.join(appRoot, 'data');
  }
  return path.join(options.homeDir ?? os.homedir(), LOCAL_DATA_DIR_NAME, 'data');
}

export interface DataDirInRepoOptions {
  /** 允许数据落在仓库里（明确接受风险时用 ALLOW_DATA_IN_REPO=1 打开）。 */
  allowInRepo?: boolean;
}

/**
 * 数据目录落在 git 仓库里时返回一段告警文案，否则返回 null。
 * 只告警不退出：部署机可能特意把 DATA_DIR 指到 checkout 旁边的目录，
 * 直接拒绝启动会让升级后的服务起不来，代价比风险大。文案要能让人当场改掉。
 */
/** 名字明显是测试专用目录的，不告警：e2e 的 .e2e-data 与单测的 tw-test-* 本来就在仓库里且被 ignore。 */
export function isIsolatedTestDir(dir: string): boolean {
  const base = path.basename(path.resolve(dir));
  return base === '.e2e-data' || base.startsWith('tw-test-');
}

export function dataDirInRepoWarning(dataDir: string, options: DataDirInRepoOptions = {}): string | null {
  if (options.allowInRepo) return null;
  if (isIsolatedTestDir(dataDir)) return null;
  const resolved = canonicalPath(dataDir);
  const repoRoot = findGitWorkTree(resolved);
  if (!repoRoot) return null;

  return [
    '[SECURITY] 数据目录位于 git 仓库内：' + resolved,
    '          仓库根：' + repoRoot,
    '          这个目录里有学生明细、上传的 Excel 和能伪造任意用户 JWT 的 .jwt_secret。',
    '          .gitignore 只挡误提交，挡不住 git add -f、整目录打包和备份脚本；仓库一旦 clone/fork，数据就跟着走。',
    '          建议把 DATA_DIR 指到仓库外（不配置时的默认值已经是 ~/' + LOCAL_DATA_DIR_NAME + '/data）。',
    '          确认要留在仓库里，设置 ALLOW_DATA_IN_REPO=1 可关闭本提示。',
  ].join('\n');
}
export interface MigrateLegacyDataDirOptions {
  /** 老默认目录：<appRoot>/data。 */
  legacyDir: string;
  /** 现在的数据目录。 */
  dataDir: string;
  /** 只有「DATA_DIR 是默认值」时才迁移；显式配置过的位置一律不动。 */
  enabled: boolean;
}

function isEmptyDir(dir: string): boolean {
  try {
    return fs.readdirSync(dir).length === 0;
  } catch {
    return true;
  }
}

/**
 * 默认值从 <appRoot>/data 搬到用户目录后，老实例的数据还在原处。
 * 直接不认会让本地开发突然变成「空库」，看起来像数据丢了 —— 这里复制一份过去，
 * 老目录原样保留当备份，由人确认后再删。返回提示文案，无动作时返回 null。
 */
export function migrateLegacyDataDir(options: MigrateLegacyDataDirOptions): string | null {
  if (!options.enabled) return null;
  const legacy = canonicalPath(options.legacyDir);
  const target = canonicalPath(options.dataDir);
  if (legacy === target) return null;
  if (!fs.existsSync(legacy)) return null;
  if (fs.existsSync(target) && !isEmptyDir(target)) return null;

  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.cpSync(legacy, target, { recursive: true });
  } catch (err) {
    return (
      '[DATA] 老数据目录复制失败，服务按空库启动：' +
      legacy +
      ' -> ' +
      target +
      '；' +
      (err instanceof Error ? err.message : String(err))
    );
  }

  return [
    '[DATA] 数据目录默认值已移出仓库，已把老位置的数据复制过来：',
    '       从 ' + legacy,
    '       到 ' + target,
    '       确认新目录里的库能正常打开后，可以删掉老目录 —— 它就在 git 仓库里。',
  ].join('\n');
}
