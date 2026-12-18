/* W4（A-N06 / S-12）：文件锁元数据、陈旧检测/安全接管、活锁不抢、释放仅 token 匹配、真实子进程被杀恢复。
 * 只写系统临时目录；证据摘要留 tests/.tmp/w24-evidence/。 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { withFileLock } from '../../src/shared/atomic-write.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ATOMIC_URL = pathToFileURL(path.join(ROOT, 'src/shared/atomic-write.mjs')).href;
const EVIDENCE_DIR = path.join(ROOT, 'tests/.tmp/w24-evidence');
const evidence = { suite: 'lock-recovery', startedAt: new Date().toISOString(), cases: [] };

after(() => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  evidence.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'lock-recovery.json'), JSON.stringify(evidence, null, 2) + '\n', 'utf8');
});

function fixture(t, prefix = 'mlp-w24-lock-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function meta(overrides = {}) {
  const now = Date.now();
  return {
    pid: process.pid,
    hostname: os.hostname(),
    startedAt: new Date(now).toISOString(),
    heartbeatAt: new Date(now).toISOString(),
    token: `token-${Math.random().toString(36).slice(2)}`,
    ...overrides,
  };
}

function deadPid(t) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore' });
    child.on('error', reject);
    child.on('exit', () => resolve(child.pid));
  });
}

function startLockHolder(t, lockFile, readyFile, { holdMs = 0, hang = false } = {}) {
  const script = [
    `import { withFileLock } from ${JSON.stringify(ATOMIC_URL)};`,
    "import fs from 'node:fs';",
    'const lockFile = process.env.W24_LOCK;',
    'const readyFile = process.env.W24_READY;',
    'withFileLock(lockFile, () => {',
    '  fs.writeFileSync(readyFile + ".ready", String(process.pid));',
    '  if (process.env.W24_HANG === "1") Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000);',
    '  else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.W24_HOLD_MS || 0));',
    '});',
  ].join('\n');
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
    stdio: 'ignore',
    env: {
      ...process.env,
      W24_LOCK: lockFile,
      W24_READY: readyFile,
      W24_HOLD_MS: String(holdMs),
      W24_HANG: hang ? '1' : '0',
    },
  });
  t.after(() => {
    try {
      child.kill();
    } catch {
      /* 已退出 */
    }
  });
  return child;
}

async function waitFor(predicate, timeoutMs = 5000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timeout waiting for ${label}`);
}

const waitExit = (child) =>
  new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) resolve();
    else child.once('exit', () => resolve());
  });

test('W24 A-N06①：锁内元数据含 pid/hostname/startedAt/heartbeatAt/token；释放删除自身锁', (t) => {
  const lockFile = path.join(fixture(t), 'x.lock');
  let seen = null;
  withFileLock(lockFile, () => {
    seen = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
  });
  assert.ok(seen, '锁内应能读到 JSON 元数据');
  assert.equal(seen.pid, process.pid);
  assert.equal(seen.hostname, os.hostname());
  assert.ok(typeof seen.startedAt === 'string' && !Number.isNaN(Date.parse(seen.startedAt)));
  assert.ok(typeof seen.heartbeatAt === 'string' && !Number.isNaN(Date.parse(seen.heartbeatAt)));
  assert.ok(typeof seen.token === 'string' && seen.token.length >= 8);
  assert.equal(fs.existsSync(lockFile), false, '释放后锁文件应删除');
  evidence.cases.push({ id: 'metadata', ok: true, tokenLength: seen.token.length });
});

test('W24 A-N06②：同机死 pid 的遗留锁自动回收（不等待 20s，也不误删活锁）', async (t) => {
  const dir = fixture(t);
  const lockFile = path.join(dir, 'dead.lock');
  const pid = await deadPid(t);
  fs.writeFileSync(lockFile, JSON.stringify(meta({ pid, token: 'dead-owner-token' })), 'utf8');
  let ran = false;
  const started = Date.now();
  withFileLock(
    lockFile,
    () => {
      ran = true;
      const own = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
      assert.notEqual(own.token, 'dead-owner-token', '接管后应换成自己的锁元数据');
    },
    fs,
    { timeoutMs: 2000 },
  );
  const elapsed = Date.now() - started;
  assert.equal(ran, true);
  assert.ok(elapsed < 1000, `死 pid 锁应立即回收而不是等超时，实际 ${elapsed}ms`);
  assert.equal(fs.existsSync(lockFile), false, '释放后不残留');
  evidence.cases.push({ id: 'dead-pid', ok: true, elapsedMs: elapsed });
});

test('W24 A-N06③：同机活 pid 但心跳/TTL 过期 → 可安全接管；同机活且新鲜 → 不可抢', (t) => {
  const dir = fixture(t);
  const lockFile = path.join(dir, 'ttl.lock');
  const fresh = meta({ pid: process.pid, token: 'fresh-live-token' });
  fs.writeFileSync(lockFile, JSON.stringify(fresh), 'utf8');
  assert.throws(
    () => withFileLock(lockFile, () => {}, fs, { timeoutMs: 40, ttlMs: 60000, pollMs: 5 }),
    (err) => err.code === 'store/lock-timeout',
    '同机活 pid 且心跳新鲜：活锁不得被抢',
  );
  assert.equal(JSON.parse(fs.readFileSync(lockFile, 'utf8')).token, 'fresh-live-token', '超时不得改写/删除活锁');

  const stale = meta({
    pid: process.pid,
    token: 'stale-ttl-token',
    heartbeatAt: new Date(Date.now() - 5000).toISOString(),
  });
  fs.writeFileSync(lockFile, JSON.stringify(stale), 'utf8');
  let ran = false;
  withFileLock(
    lockFile,
    () => {
      ran = true;
    },
    fs,
    { timeoutMs: 1000, ttlMs: 100, pollMs: 5 },
  );
  assert.equal(ran, true, '心跳超过 TTL 的锁应被回收');
  assert.equal(fs.existsSync(lockFile), false);
  evidence.cases.push({ id: 'ttl', ok: true });
});

test('W24 A-N06④：跨主机锁只按 TTL 判断（不读对方 pid）；新鲜不抢、过期才接管', (t) => {
  const dir = fixture(t);
  const lockFile = path.join(dir, 'foreign.lock');
  const foreignFresh = meta({ hostname: 'another-host', pid: 1, token: 'foreign-fresh' });
  fs.writeFileSync(lockFile, JSON.stringify(foreignFresh), 'utf8');
  assert.throws(
    () => withFileLock(lockFile, () => {}, fs, { timeoutMs: 40, ttlMs: 60000, pollMs: 5 }),
    (err) => err.code === 'store/lock-timeout',
    '跨机新鲜锁不能因为 pid=1 看起来不存在就抢',
  );
  assert.equal(JSON.parse(fs.readFileSync(lockFile, 'utf8')).token, 'foreign-fresh');

  const foreignStale = meta({
    hostname: 'another-host',
    pid: 1,
    token: 'foreign-stale',
    heartbeatAt: new Date(Date.now() - 5000).toISOString(),
  });
  fs.writeFileSync(lockFile, JSON.stringify(foreignStale), 'utf8');
  let ran = false;
  withFileLock(
    lockFile,
    () => {
      ran = true;
    },
    fs,
    { timeoutMs: 1000, ttlMs: 100, pollMs: 5 },
  );
  assert.equal(ran, true, '跨机锁心跳过期（TTL）后应可接管');
  assert.equal(fs.existsSync(lockFile), false);
  evidence.cases.push({ id: 'foreign-host', ok: true });
});

test('W24 A-N06⑤：释放仅 token 匹配——锁被换成他人 token 时不得删除', (t) => {
  const dir = fixture(t);
  const lockFile = path.join(dir, 'owned.lock');
  withFileLock(
    lockFile,
    () => {
      const other = meta({ token: 'someone-elses-token' });
      fs.writeFileSync(lockFile, JSON.stringify(other), 'utf8');
    },
    fs,
    { timeoutMs: 1000, ttlMs: 60000 },
  );
  assert.equal(fs.existsSync(lockFile), true, '他人的新锁不得被前持有者 finally 删除');
  assert.equal(JSON.parse(fs.readFileSync(lockFile, 'utf8')).token, 'someone-elses-token');
  evidence.cases.push({ id: 'token-release', ok: true });
});

test('W24 A-N06⑥：超时错误含锁路径/持有者/可操作提示；活锁不抢不误删', (t) => {
  const dir = fixture(t);
  const lockFile = path.join(dir, 'live.lock');
  fs.writeFileSync(lockFile, JSON.stringify(meta({ token: 'live-owner-token' })), 'utf8');
  let error = null;
  try {
    withFileLock(lockFile, () => {}, fs, { timeoutMs: 60, ttlMs: 60000, pollMs: 5 });
  } catch (err) {
    error = err;
  }
  assert.ok(error, '活锁应超时');
  assert.equal(error.code, 'store/lock-timeout');
  assert.ok(error.message.includes(lockFile), '错误消息包含锁文件路径');
  assert.ok(error.message.includes(String(process.pid)), '错误消息包含持有者 pid');
  assert.ok(error.message.includes('live-owner-token'), '错误消息包含持有者 token');
  assert.match(error.message, /持有|TTL|回收|退出|删除/, '错误消息给出可操作提示');
  assert.equal(fs.existsSync(lockFile), true, '等待超时不得删除活锁');
  assert.equal(JSON.parse(fs.readFileSync(lockFile, 'utf8')).token, 'live-owner-token');
  evidence.cases.push({ id: 'timeout-message', ok: true, ownerPidShown: error.message.includes(String(process.pid)) });
});

test('W24 A-N06⑦：真实子进程持锁被杀后，遗留锁自动回收并写成功', async (t) => {
  const dir = fixture(t);
  const lockFile = path.join(dir, 'killed.lock');
  const ready = path.join(dir, 'holder');
  const child = startLockHolder(t, lockFile, ready, { hang: true });
  await waitFor(() => fs.existsSync(ready + '.ready'), 5000, 'child lock ready');
  assert.equal(fs.existsSync(lockFile), true);
  const childMeta = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
  assert.equal(childMeta.pid, child.pid);
  child.kill();
  await waitExit(child);
  assert.equal(fs.existsSync(lockFile), true, '被强杀进程的 finally 不会执行，锁文件应残留');
  let ran = false;
  const started = Date.now();
  withFileLock(
    lockFile,
    () => {
      ran = true;
    },
    fs,
    { timeoutMs: 3000, pollMs: 5 },
  );
  const elapsed = Date.now() - started;
  assert.equal(ran, true, '死 pid 的残留锁应在超时前被自动回收');
  assert.ok(elapsed < 1500, `应尽快接管死进程锁，实际 ${elapsed}ms`);
  assert.equal(fs.existsSync(lockFile), false);
  evidence.cases.push({ id: 'killed-child', ok: true, childPid: child.pid, elapsedMs: elapsed });
});

test('W24 A-N06⑧：活着的子进程持锁期间超时不给假成功、不抢锁；其退出后才可获取', async (t) => {
  const dir = fixture(t);
  const lockFile = path.join(dir, 'child-live.lock');
  const ready = path.join(dir, 'child-live');
  const child = startLockHolder(t, lockFile, ready, { holdMs: 500 });
  await waitFor(() => fs.existsSync(ready + '.ready'), 5000, 'live child ready');
  const lockBefore = fs.readFileSync(lockFile, 'utf8');
  const childMeta = JSON.parse(lockBefore);
  let error = null;
  try {
    withFileLock(lockFile, () => {}, fs, { timeoutMs: 100, ttlMs: 60000, pollMs: 5 });
  } catch (err) {
    error = err;
  }
  assert.ok(error && error.code === 'store/lock-timeout', '活锁必须超时而非被抢');
  assert.ok(error.message.includes(String(child.pid)), '错误含子进程持有者 pid');
  assert.equal(fs.readFileSync(lockFile, 'utf8'), lockBefore, '超时不得改写子进程的锁文件');
  await waitExit(child);
  assert.equal(fs.existsSync(lockFile), false, '子进程正常释放后锁文件消失');
  let ran = false;
  withFileLock(
    lockFile,
    () => {
      ran = true;
    },
    fs,
    { timeoutMs: 500 },
  );
  assert.equal(ran, true);
  evidence.cases.push({ id: 'live-child', ok: true, childPid: child.pid });
});
