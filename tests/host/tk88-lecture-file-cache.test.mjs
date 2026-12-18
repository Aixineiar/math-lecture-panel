/* 覆盖 TK-88（D9-#4）：readLectureFile host 侧 key+mtime LRU 缓存。
 * 核验卡: REVIEW-VERIFY TK-88。锚点: host/index.js::readLectureDocument / LectureFileCache。
 * 缺陷: 每次 RPC 都 fs.readFileSync 整讲（705KB–3.97MB），页签反复开关同一讲重复付读盘与构造成本。
 * 判据: 重开命中零 readFileSync、命中返回同一字符串引用、mtime/size 变更即失效、LRU 上限与驻留预算生效。
 * 夹具: 系统临时目录；fs spy 在 finally 恢复，不污染他例。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../../src/plugin/math-lecture/lib/store.mjs';
import { readLectureDocument, LectureFileCache } from '../../src/plugin/math-lecture/index.js';

function makeProject(t, keys) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-tk88-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'out', 'data'), { recursive: true });
  fs.mkdirSync(path.join(root, 'out', 'lectures'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src', 'content'), { recursive: true });
  fs.mkdirSync(path.join(root, 'data', 'sidecar'), { recursive: true });
  const lectures = keys.map((key, i) => ({
    number: i + 1,
    key,
    title: key,
    chapterId: 'ch1',
    outputFile: `${key}.html`,
  }));
  fs.writeFileSync(path.join(root, 'out', 'data', 'manifest.json'), JSON.stringify({ lectures, chapters: [] }), 'utf8');
  for (const key of keys) {
    fs.writeFileSync(
      path.join(root, 'out', 'lectures', `${key}.html`),
      `<html>${key}-${'x'.repeat(2048)}</html>`,
      'utf8',
    );
  }
  const store = new Store({ projectDir: root, outDir: 'out', contentDir: 'src/content', sidecarDir: 'data/sidecar' });
  return { root, store };
}

/* 统计 readFileSync 调用次数，finally 恢复原语。 */
function countReads(fn) {
  const original = fs.readFileSync;
  let calls = 0;
  fs.readFileSync = function counted(...args) {
    calls += 1;
    return original.apply(fs, args);
  };
  try {
    const out = fn();
    return { out, calls };
  } finally {
    fs.readFileSync = original;
  }
}

test('TK-88: 重开同一讲命中缓存，零 readFileSync 且返回同一字符串引用', (t) => {
  const { store } = makeProject(t, ['l1']);
  const cache = new LectureFileCache();
  const first = readLectureDocument(store, 'l1', cache);
  const second = countReads(() => readLectureDocument(store, 'l1', cache));
  assert.equal(second.calls, 0, `命中路径不得读盘，实际 readFileSync ${second.calls} 次`);
  assert.equal(second.out.html, first.html);
  assert.ok(second.out.html === first.html, '命中应返回同一字符串引用');
  assert.equal(cache.size, 1);
});

test('TK-88: 文件 mtime/size 变更后缓存失效并重新读盘', (t) => {
  const { root, store } = makeProject(t, ['l1']);
  const cache = new LectureFileCache();
  const first = readLectureDocument(store, 'l1', cache);
  const file = path.join(root, 'out', 'lectures', 'l1.html');
  fs.writeFileSync(file, `<html>REBUILT-${'y'.repeat(4096)}</html>`, 'utf8');
  const st = fs.statSync(file);
  fs.utimesSync(file, new Date(st.atimeMs + 5000), new Date(st.mtimeMs + 5000));
  const second = countReads(() => readLectureDocument(store, 'l1', cache));
  assert.equal(second.calls, 1, '内容变更应重新读盘一次');
  assert.match(second.out.html, /REBUILT/, '应返回重建后的内容');
  assert.ok(second.out.html !== first.html);
});

test('TK-88: LRU 保留上限生效，淘汰最旧讲次', (t) => {
  const keys = ['l1', 'l2', 'l3', 'l4', 'l5'];
  const { store } = makeProject(t, keys);
  const cache = new LectureFileCache(4);
  for (const key of keys) readLectureDocument(store, key, cache);
  assert.equal(cache.size, 4, 'LRU 上限 4 讲');
  assert.equal(cache.map.has('l1'), false, '最旧 l1 应被淘汰');
  assert.equal(cache.map.has('l5'), true);
  const rehit = countReads(() => readLectureDocument(store, 'l5', cache));
  assert.equal(rehit.calls, 0, '最近讲次仍应命中');
});

test('TK-88: 命中刷新队尾，热讲次不被最旧淘汰', (t) => {
  const { store } = makeProject(t, ['l1', 'l2', 'l3', 'l4', 'l5']);
  const cache = new LectureFileCache(4);
  for (const key of ['l1', 'l2', 'l3', 'l4']) readLectureDocument(store, key, cache);
  readLectureDocument(store, 'l1', cache);
  readLectureDocument(store, 'l5', cache);
  assert.equal(cache.map.has('l1'), true, '刚命中的 l1 应移到队尾而存活');
  assert.equal(cache.map.has('l2'), false, '最旧的 l2 应被淘汰');
});

test('TK-88: 驻留字节预算生效，单讲超预算不自淘汰', () => {
  const cache = new LectureFileCache(4, 1000);
  cache.set('a', 's1', 'x'.repeat(600));
  cache.set('b', 's2', 'y'.repeat(600));
  assert.equal(cache.map.has('a'), false, '超预算应淘汰最旧');
  assert.equal(cache.map.has('b'), true);
  assert.ok(cache.residentBytes <= 1000, `驻留 ${cache.residentBytes} 应不超预算`);
  const single = new LectureFileCache(4, 100);
  single.set('big', 's', 'z'.repeat(500));
  assert.equal(single.map.has('big'), true, '单讲超预算仍保留，重开可命中');
});

test('TK-88: 不传缓存时行为与直读一致（可选缓存不改变取件语义）', (t) => {
  const { store } = makeProject(t, ['l1']);
  const out = readLectureDocument(store, 'l1');
  assert.match(out.html, /^<html>l1-x+<\/html>$/);
});
