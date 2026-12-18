/* 原子文件写入（TK-87 / E5）：唯一临时名、失败清理、集合落盘回滚与跨进程锁。 */
import fs from 'node:fs';
import os from 'node:os';
import { randomUUID } from 'node:crypto';

function tempName(file) {
  return `${file}.${process.pid}.${randomUUID()}.tmp`;
}

function removeQuietly(file, io) {
  try {
    io.rmSync(file, { force: true });
  } catch {
    /* 保留触发清理的原始错误 */
  }
}

/* 单文件：写入与 rename 任一失败都删除自己的临时文件，不碰既有目标。 */
export function atomicWrite(file, data, io = fs) {
  const tmp = tempName(file);
  try {
    io.writeFileSync(tmp, data, 'utf8');
    io.renameSync(tmp, file);
  } catch (err) {
    removeQuietly(tmp, io);
    throw err;
  }
}

/* 集合写入：先完成全部暂存与旧版备份，再逐项目子替换；中途失败时按逆序恢复旧版。 */
export function atomicWriteSet(files, io = fs) {
  const staged = [];
  const renamed = [];
  const cleanup = () => {
    for (const item of staged) {
      removeQuietly(item.tmp, io);
      if (item.backup) removeQuietly(item.backup, io);
    }
  };
  try {
    for (const file of files) {
      const target = file.file;
      const tmp = tempName(target);
      const item = { target, tmp, backup: '', existed: false };
      staged.push(item);
      io.writeFileSync(tmp, file.data, 'utf8');
      if (io.existsSync(target)) {
        item.existed = true;
        if (!io.statSync(target).isDirectory()) {
          item.backup = `${target}.${process.pid}.${randomUUID()}.rollback`;
          io.copyFileSync(target, item.backup, io.constants.COPYFILE_EXCL);
        }
      }
    }
    for (const item of staged) {
      io.renameSync(item.tmp, item.target);
      renamed.push(item);
    }
    cleanup();
  } catch (err) {
    const rollbackErrors = [];
    for (const item of renamed.reverse()) {
      try {
        if (item.backup) io.renameSync(item.backup, item.target);
        else if (item.existed) io.copyFileSync(item.tmp, item.target);
        else removeQuietly(item.target, io);
      } catch (rollbackErr) {
        rollbackErrors.push(rollbackErr);
      }
    }
    cleanup();
    if (rollbackErrors.length)
      throw new AggregateError([err, ...rollbackErrors], '原子写失败且回滚未完整完成', { cause: err });
    throw err;
  }
}

/* ── 跨进程锁（W4 / A-N06）──────────────────────────────────────────────
 * 锁文件为 JSON 元数据 { pid, hostname, startedAt, heartbeatAt, token }：
 *  - 同机：pid 已不存在 → 立即可回收；心跳超过 TTL → 可接管（覆盖活 pid 卡死场景）；
 *  - 跨机（hostname 不同）：不读对方 pid，只按心跳/TTL 判断；
 *  - 接管：先把旧锁 rename 成唯一回收名，核对 token/原文与判陈旧时观察到的锁一致才丢弃，
 *    避免误删在“读陈旧”与“回收”之间刚被换上的新锁；不一致则尽量放回原位；
 *  - 释放：仅当锁内 token 与本次持有者一致才删除，绝不删他人新锁；
 *  - 兼容旧版纯 pid 文本锁：pid 不存在即可回收，活 pid 当作活锁等待。
 * 临界区应短小：同步 fn 阻塞事件循环期间心跳定时器无法触发（默认 TTL 60s 富余）；异步 fn 可续心跳。 */
const LOCK_DEFAULT_TTL_MS = 60000;
const LOCK_DEFAULT_TIMEOUT_MS = 20000;

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    /* EPERM 说明进程存在但当前用户无权发信号；其余（ESRCH 等）视为不存在。 */
    return !!(error && error.code === 'EPERM');
  }
}

function readLockText(file, io) {
  try {
    return io.readFileSync(file, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') return null;
    throw error;
  }
}

function parseLockText(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return { kind: 'corrupt', raw: text };
  if (/^\d+$/.test(text)) return { kind: 'legacy', pid: Number(text), raw: text };
  try {
    const meta = JSON.parse(text);
    if (meta && typeof meta === 'object' && typeof meta.token === 'string' && meta.token)
      return { kind: 'meta', meta, raw: text };
  } catch {
    /* 非法 JSON 落为 corrupt，按文件 mtime 年龄判断 */
  }
  return { kind: 'corrupt', raw: text };
}

function describeLockOwner(parsed) {
  if (!parsed) return '未知（锁文件在等待期间消失或不可读）';
  if (parsed.kind === 'meta') {
    const { pid, hostname, startedAt, heartbeatAt, token } = parsed.meta;
    return `pid=${pid} host=${hostname} startedAt=${startedAt} heartbeatAt=${heartbeatAt} token=${token}`;
  }
  if (parsed.kind === 'legacy') return `legacy-pid=${parsed.pid}`;
  return '无法解析的锁内容（可能为旧格式或损坏）';
}

function lockIsStale(parsed, file, io, { ttlMs, hostname, now }) {
  if (parsed.kind === 'meta') {
    const meta = parsed.meta;
    const sameHost = meta.hostname === hostname;
    if (sameHost && !processAlive(meta.pid)) return { stale: true, reason: 'dead-pid' };
    const beat = Date.parse(meta.heartbeatAt || meta.startedAt || '');
    if (!Number.isFinite(beat)) return { stale: true, reason: 'invalid-heartbeat' };
    if (now - beat > ttlMs) return { stale: true, reason: 'ttl-expired' };
    return { stale: false };
  }
  if (parsed.kind === 'legacy') {
    return processAlive(parsed.pid) ? { stale: false } : { stale: true, reason: 'legacy-dead-pid' };
  }
  try {
    const age = now - io.statSync(file).mtimeMs;
    return age > ttlMs ? { stale: true, reason: 'corrupt-aged' } : { stale: false };
  } catch (error) {
    if (error && error.code === 'ENOENT') return { stale: false, missing: true };
    return { stale: false };
  }
}

function sameLockIdentity(observed, moved) {
  if (!observed || !moved) return false;
  if (observed.kind === 'meta') return moved.kind === 'meta' && moved.meta.token === observed.meta.token;
  return moved.raw === observed.raw;
}

function reclaimStaleLock(lockFile, observed, io) {
  const reclaimed = `${lockFile}.reclaim.${process.pid}.${randomUUID()}.tmp`;
  try {
    io.renameSync(lockFile, reclaimed);
  } catch (error) {
    /* ENOENT：旧锁已被别人收走/释放；其他错误按回收失败等待重试或超时。 */
    return !!(error && error.code === 'ENOENT');
  }
  const raw = readLockText(reclaimed, io);
  const moved = raw === null ? null : parseLockText(raw);
  if (sameLockIdentity(observed, moved)) {
    removeQuietly(reclaimed, io);
    return true;
  }
  /* 读陈旧锁之后、rename 之前它已被换新：把新锁放回原位（原位被占则保留回收名不丢内容）。 */
  try {
    if (!io.existsSync(lockFile)) io.renameSync(reclaimed, lockFile);
  } catch {
    /* 放回失败：不删它；调用方继续等待 */
  }
  return false;
}

function releaseOwnLock(lockFile, token, io) {
  let raw;
  try {
    raw = readLockText(lockFile, io);
  } catch {
    return;
  }
  if (raw === null) return;
  const parsed = parseLockText(raw);
  if (parsed.kind !== 'meta' || parsed.meta.token !== token) return; /* 不是自己的锁：绝不删 */
  try {
    io.rmSync(lockFile, { force: true });
  } catch {
    /* 删除失败留给 TTL 回收 */
  }
}

function startLockHeartbeat(lockFile, meta, io, { heartbeatMs, ttlMs, now }) {
  if (!Number.isFinite(heartbeatMs) || heartbeatMs <= 0) return null;
  if (typeof io.writeFileSync !== 'function' || typeof setInterval !== 'function') return null;
  const interval = Math.max(10, Math.min(heartbeatMs, Math.floor(ttlMs / 2)));
  const timer = setInterval(() => {
    try {
      const raw = readLockText(lockFile, io);
      if (raw === null) return;
      const parsed = parseLockText(raw);
      if (parsed.kind !== 'meta' || parsed.meta.token !== meta.token) return;
      io.writeFileSync(lockFile, JSON.stringify({ ...meta, heartbeatAt: new Date(now()).toISOString() }), 'utf8');
    } catch {
      /* 心跳失败不打断临界区；TTL 过期后其他写者可接管 */
    }
  }, interval);
  if (typeof timer.unref === 'function') timer.unref();
  return timer;
}

function lockTimeoutError(lockFile, observed, ttlMs) {
  const timeout = new Error(
    `等待文件锁超时：${lockFile}；当前持有者 ${describeLockOwner(observed)}。` +
      `若确认持有进程已退出可删除该锁文件，或等待其心跳超过 TTL（${ttlMs}ms）后自动回收。`,
  );
  timeout.code = 'store/lock-timeout';
  timeout.lockFile = lockFile;
  timeout.owner = observed && observed.kind === 'meta' ? { ...observed.meta } : observed ? { raw: observed.raw } : null;
  return timeout;
}

/* 同一路径的跨进程互斥：锁内必须重读权威状态，调用方才看不到其他进程的过期缓存。 */
export function withFileLock(lockFile, fn, io = fs, options = {}) {
  const timeoutMs =
    Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : LOCK_DEFAULT_TIMEOUT_MS;
  const ttlMs = Number.isFinite(options.ttlMs) && options.ttlMs > 0 ? options.ttlMs : LOCK_DEFAULT_TTL_MS;
  const heartbeatMs =
    Number.isFinite(options.heartbeatMs) && options.heartbeatMs > 0
      ? options.heartbeatMs
      : Math.min(10000, Math.max(50, Math.floor(ttlMs / 3)));
  const pollMs = Number.isFinite(options.pollMs) && options.pollMs > 0 ? Math.min(1000, options.pollMs) : 5;
  const hostname = options.hostname || os.hostname();
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const started = now();
  const token = randomUUID();
  const startedAt = new Date(now()).toISOString();
  let observed = null;
  let fd;
  for (;;) {
    try {
      fd = io.openSync(lockFile, 'wx');
      try {
        io.writeFileSync(
          fd,
          JSON.stringify({ pid: process.pid, hostname, startedAt, heartbeatAt: startedAt, token }),
          'utf8',
        );
      } catch (writeError) {
        try {
          io.closeSync(fd);
        } catch {
          /* 保留原始写错误 */
        }
        fd = undefined;
        removeQuietly(lockFile, io);
        throw writeError;
      }
      break;
    } catch (error) {
      if (!error || error.code !== 'EEXIST') throw error;
      const raw = readLockText(lockFile, io);
      if (raw === null) continue; /* 刚被释放：立即重试 */
      observed = parseLockText(raw);
      const verdict = lockIsStale(observed, lockFile, io, { ttlMs, hostname, now: now() });
      if (verdict.missing) continue;
      if (verdict.stale) {
        const reclaimed = reclaimStaleLock(lockFile, observed, io);
        if (!reclaimed && now() - started >= timeoutMs) throw lockTimeoutError(lockFile, observed, ttlMs);
        if (!reclaimed) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pollMs);
        continue;
      }
      if (now() - started >= timeoutMs) throw lockTimeoutError(lockFile, observed, ttlMs);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pollMs);
    }
  }
  const meta = { pid: process.pid, hostname, startedAt, heartbeatAt: startedAt, token };
  const heartbeatTimer = startLockHeartbeat(lockFile, meta, io, { heartbeatMs, ttlMs, now });
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    try {
      io.closeSync(fd);
    } catch {
      /* 删除锁文件仍须执行 */
    }
    releaseOwnLock(lockFile, token, io);
  };
  let result;
  try {
    result = fn();
  } catch (error) {
    release();
    throw error;
  }
  if (result && typeof result.then === 'function') {
    return Promise.resolve(result).then(
      (value) => {
        release();
        return value;
      },
      (error) => {
        release();
        throw error;
      },
    );
  }
  release();
  return result;
}
