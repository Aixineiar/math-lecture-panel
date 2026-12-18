/* Store 测试夹具辅助（be-b 所有权：tests/host/**）。
 * 所有落盘一律指向 tests/.tmp/ 下按 ST-18 唯一命名的子目录
 * （<前缀>-<pid-时间-序号-随机>/，每跑留一目录、不保证结束清理），严禁写真实 data/。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../../src/plugin/math-lecture/lib/store.mjs';

/* ST-07：本文件在 tests/host/ 下，repoRoot 只需上溯两层（tests/host → tests → 仓库根）。
 * 原先的 '../../..' 多退一层，repoRoot 落到仓库外（D:\work），夹具随之写到仓库外 tests/.tmp，
 * 与本文件头注释「落盘一律 tests/.tmp」矛盾，且跨代理共用同一外部目录导致 ENOTEMPTY 瞬态。 */
const repoRoot = path.join(fileURLToPath(new URL('../..', import.meta.url)));

export function fixtureRoot(tk) {
  return path.join(repoRoot, 'tests', '.tmp', tk);
}

/* ST-18（先例 ST-13）：夹具子目录名按每次进程运行唯一。
 * tests/.tmp 下的固定名子目录是同一测试文件被多进程并发运行时的共享命名空间：一方
 * makeFixtureDir 的 rmSync/mkdir 会把另一方正在构造/读取的夹具删掉（实测 ENOTEMPTY / ENOENT）。
 * 前缀沿用原夹具名便于识别与残留排查，后缀 pid + 时间 + 序号 + 随机保证跨进程/重复调用唯一。
 * uniqueFixtureName 只返回子目录名，供 fixtureRoot(TK) 与 makeFixtureDir(TK) 复用同一路径；
 * uniqueFixtureRoot 返回完整路径，与 query-fixture.mjs 的同名函数同形。 */
let fixtureSeq = 0;
export function uniqueFixtureName(prefix) {
  fixtureSeq += 1;
  const tag = `${process.pid}-${Date.now().toString(36)}-${fixtureSeq}-${Math.random().toString(36).slice(2, 6)}`;
  return `${prefix}-${tag}`;
}

export function uniqueFixtureRoot(prefix) {
  return path.join(repoRoot, 'tests', '.tmp', uniqueFixtureName(prefix));
}

/** 建干净夹具目录，返回 root。 */
export function makeFixtureDir(tk) {
  const root = fixtureRoot(tk);
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(path.join(root, 'out', 'data'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src', 'content'), { recursive: true });
  fs.mkdirSync(path.join(root, 'data', 'sidecar'), { recursive: true });
  return root;
}

export function makeStore(root) {
  return new Store({
    projectDir: root,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
}

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

export function writeRaw(file, raw) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, raw, 'utf8');
}

/** 包一层 fs.readFileSync 计数 spy；返回 { count, restore }。 */
export function spyReadFileSync() {
  let count = 0;
  const original = fs.readFileSync;
  fs.readFileSync = (...args) => {
    count += 1;
    return original.apply(fs, args);
  };
  return {
    get count() {
      return count;
    },
    restore() {
      fs.readFileSync = original;
    },
  };
}
