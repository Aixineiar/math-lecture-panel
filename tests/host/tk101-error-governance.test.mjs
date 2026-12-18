/* 覆盖 TK-101（D4a-#5 / D11-#6 / D7-#27，含 be-perf-12 覆盖桩）：错误治理全覆盖 + full 游标守卫。
 * 核验卡: REVIEW-VERIFY TK-101。锚点: host/index.js::runStore / mapStoreError / digestChunkResponse、
 *       shared/recognition.mjs::recognizeFolder。
 * 缺陷: renderDigest/renderDigestChunk/recognizeFolder 绕过 runStore，裸 ENOTDIR 带绝对路径直达 client；
 *       full 模式条目取 entry.chunks.length 抛裸 TypeError；digest 资产读失败落 gateway/internal 丢分类。
 * 夹具: 系统临时目录；fs spy 在 finally 恢复，不污染他例。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { recognizeFolder } from '../../src/shared/recognition.mjs';
import { DigestCache, digestChunkResponse, mapStoreError } from '../../src/plugin/math-lecture/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CHAPTERS = [{ id: 'ch1', title: '第一章', lectures: [1] }];

test('TK-101: recognizeFolder 传入文件路径落 directory-not-found，不抛裸 ENOTDIR', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-tk101-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, '第1讲.html');
  fs.writeFileSync(file, '<title>第1讲</title>', 'utf8');
  const report = recognizeFolder(file, CHAPTERS);
  assert.equal(report.error, 'directory-not-found', '文件冒充目录应落软错误分类');
  assert.deepEqual(report.lectures, []);
});

test('TK-101: recognizeFolder 目录不可读落 unreadable，不抛裸 fs 错误', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-tk101-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const original = fs.readdirSync;
  fs.readdirSync = function denied() {
    const err = new Error(`EACCES: permission denied, scandir '${root}'`);
    err.code = 'EACCES';
    err.syscall = 'scandir';
    throw err;
  };
  try {
    const report = recognizeFolder(root, CHAPTERS);
    assert.equal(report.error, 'unreadable');
    assert.deepEqual(report.lectures, []);
  } finally {
    fs.readdirSync = original;
  }
});

test('TK-101: recognizeFolder 目录不存在仍落 directory-not-found（既有口径不变）', () => {
  const missing = path.join(os.tmpdir(), 'mlp-tk101-no-such-dir');
  fs.rmSync(missing, { recursive: true, force: true });
  assert.equal(recognizeFolder(missing, CHAPTERS).error, 'directory-not-found');
  assert.equal(recognizeFolder('', CHAPTERS).error, 'directory-not-found');
});

test('TK-101: full 模式条目的续片游标落 bad-request，不抛裸 TypeError', () => {
  const cache = new DigestCache();
  cache.set('dgfull', { mode: 'full', chunks: null, built: { head: '', tail: '' }, bytes: 10, residentBytes: 10 });
  assert.throws(
    () => digestChunkResponse(cache, JSON.stringify({ token: 'dgfull', index: 1 })),
    (err) => {
      assert.equal(err.code, 'gateway/bad-request');
      assert.doesNotMatch(err.message, /Cannot read|undefined/);
      return true;
    },
  );
});

test('TK-101: 续片命中后 cache.touch 把活动分片移到队尾（TK-148）', () => {
  const cache = new DigestCache(10_000);
  const entry = (n) => ({
    mode: 'chunked',
    chunks: ['a', 'b'],
    built: { tail: '</main>' },
    bytes: 10,
    residentBytes: n,
  });
  cache.set('old', entry(100));
  cache.set('active', entry(100));
  digestChunkResponse(cache, JSON.stringify({ token: 'active', index: 1 }));
  assert.deepEqual([...cache.map.keys()], ['old', 'active'], '命中的活动分片应移到队尾');
  cache.set('fresh', entry(9900));
  assert.equal(cache.has('active'), true, '活动分片不应被并发 renderDigest 淘汰');
  assert.equal(cache.has('old'), false, '最旧的非活动条目先淘汰');
});

test('TK-101: 裸 fs 系统错误归 store/unreadable，消息与 details 脱敏', () => {
  const err = new Error("ENOENT: no such file or directory, open 'D:\\work\\mlp\\vendor\\template\\styles\\dual.css'");
  err.code = 'ENOENT';
  err.syscall = 'open';
  err.path = 'D:\\work\\mlp\\vendor\\template\\styles\\dual.css';
  const mapped = mapStoreError(err, {});
  assert.equal(mapped.code, 'store/unreadable');
  assert.doesNotMatch(mapped.message, /D:\\work/);
  assert.doesNotMatch(JSON.stringify(mapped.details), /D:\\work/);
});

test('TK-101: 非 fs 未分类错误仍落 gateway/internal（既有口径不变）', () => {
  assert.equal(mapStoreError(new Error('boom')).code, 'gateway/internal');
});

/* 接线守卫（D3 源码机制守卫先例）：三个入口经 runStore 统一封装，避免回归绕过。 */
test('TK-101: renderDigest/renderDigestChunk/recognizeFolder 三入口经 runStore 封装', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/plugin/math-lecture/index.js'), 'utf8');
  for (const [method, inner] of [
    ['renderDigest', 'renderDigestDocument'],
    ['renderDigestChunk', 'digestChunkResponse'],
    ['recognizeFolder', 'recognizeFolder'],
  ]) {
    const at = src.indexOf(`async ${method}(`);
    assert.ok(at >= 0, `应存在 ${method} 方法`);
    const body = src.slice(at, src.indexOf('\n  }', at));
    assert.match(body, /this\.runStore\(/, `${method} 应经 runStore 封装`);
    assert.match(body, new RegExp(inner), `${method} 应调用 ${inner}`);
  }
});
