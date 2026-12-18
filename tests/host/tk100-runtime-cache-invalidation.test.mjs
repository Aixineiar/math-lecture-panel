/* 覆盖 TK-100（D11-#5）：运行期缓存 mtime 失效探测 + 重建告警。
 * 核验卡: REVIEW-VERIFY TK-100。锚点: lib/store.mjs::_readJsonFile / readIndex、lib/query.mjs::getQueryIndex / getFulltextIndex。
 * 缺陷: 宿主运行期间跑 batch 重建内容后，store 读缓存与 query 派生索引仍按旧块 id 供数，
 *       搜索命中跳转 applied:false，旧错题/书签指向不存在的块；文档只要求重启，运行期无失效与告警。
 * 夹具: 系统临时目录，逐例自建自清；不读真实 out/、不写 data/sidecar。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../../src/plugin/math-lecture/lib/store.mjs';
import { locate, listExamples, searchFulltext } from '../../src/plugin/math-lecture/lib/query.mjs';

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data), 'utf8');
}

/* 改内容并推进 mtime，模拟 batch 重建（同毫秒写入也能被 size 分量兜住）。 */
function rewrite(file, data) {
  writeJson(file, data);
  const st = fs.statSync(file);
  fs.utimesSync(file, new Date(st.atimeMs + 3000), new Date(st.mtimeMs + 3000));
}

function makeProject(t, { blockId, label, body }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-tk100-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const lectures = [{ number: 1, key: 'l1', title: '第一讲', chapterId: 'ch1', outputFile: 'l1.html' }];
  writeJson(path.join(root, 'out', 'data', 'manifest.json'), {
    schemaVersion: '1.0.0',
    generatedAt: '2026-12-01T00:00:00.000Z',
    lectures,
    chapters: [],
  });
  writeJson(path.join(root, 'out', 'data', 'manifest-l1.json'), {
    lecture: { number: 1, key: 'l1', title: '第一讲', chapterId: 'ch1' },
    blocks: [{ id: blockId, type: 'example', anchor: blockId, label, title: label, data: {} }],
  });
  writeJson(path.join(root, 'src', 'content', 'l1', 'content.json'), {
    blocks: [{ id: blockId, type: 'example', anchor: blockId, label, title: label, bodyHtml: body, data: {} }],
  });
  const warnings = [];
  const store = new Store(
    { projectDir: root, outDir: 'out', contentDir: 'src/content', sidecarDir: 'data/sidecar' },
    { logger: { error: (msg, meta) => warnings.push({ msg, meta }) } },
  );
  return { root, store, warnings, lectures };
}

/* 模拟 batch 重建：batch 每轮重写汇总索引（generatedAt 换代）与各讲 manifest/content。 */
function rebuild(root, lectures, { blockId, label, body }) {
  rewrite(path.join(root, 'out', 'data', 'manifest.json'), {
    schemaVersion: '1.0.0',
    generatedAt: new Date().toISOString(),
    lectures,
    chapters: [],
  });
  rewrite(path.join(root, 'out', 'data', 'manifest-l1.json'), {
    lecture: { number: 1, key: 'l1', title: '第一讲', chapterId: 'ch1' },
    blocks: [{ id: blockId, type: 'example', anchor: blockId, label, title: label, data: {} }],
  });
  rewrite(path.join(root, 'src', 'content', 'l1', 'content.json'), {
    blocks: [{ id: blockId, type: 'example', anchor: blockId, label, title: label, bodyHtml: body, data: {} }],
  });
}

test('TK-100: content 运行期重建后 readContent 返回新内容（不返回陈旧缓存）', (t) => {
  const { root, store } = makeProject(t, { blockId: 'l1-e1', label: '例1.1', body: '旧正文' });
  assert.equal(store.readContent('l1').blocks[0].id, 'l1-e1');
  rewrite(path.join(root, 'src', 'content', 'l1', 'content.json'), {
    blocks: [
      { id: 'l1-e2', type: 'example', anchor: 'l1-e2', label: '例1.2', title: '例1.2', bodyHtml: '新正文', data: {} },
    ],
  });
  assert.equal(store.readContent('l1').blocks[0].id, 'l1-e2', 'mtime 变更应失效读缓存');
});

test('TK-100: manifest 运行期重建后 readManifest 返回新块清单', (t) => {
  const { root, store } = makeProject(t, { blockId: 'l1-e1', label: '例1.1', body: '旧正文' });
  assert.equal(store.readManifest('l1').blocks[0].id, 'l1-e1');
  rewrite(path.join(root, 'out', 'data', 'manifest-l1.json'), {
    lecture: { number: 1, key: 'l1', title: '第一讲', chapterId: 'ch1' },
    blocks: [{ id: 'l1-e9', type: 'example', anchor: 'l1-e9', label: '例1.9', title: '例1.9', data: {} }],
  });
  assert.equal(store.readManifest('l1').blocks[0].id, 'l1-e9');
});

test('TK-100: readIndex 发现 generatedAt 变化时 logger 告警', (t) => {
  const { root, store, warnings, lectures } = makeProject(t, { blockId: 'l1-e1', label: '例1.1', body: '旧正文' });
  store.readIndex();
  assert.equal(warnings.length, 0, '首读不告警');
  rewrite(path.join(root, 'out', 'data', 'manifest.json'), {
    schemaVersion: '1.0.0',
    generatedAt: '2026-12-01T05:00:00.000Z',
    lectures,
    chapters: [],
  });
  store.readIndex();
  assert.ok(warnings.length >= 1, '重建应产生告警');
  assert.match(warnings[0].msg, /rebuil|重建/i, '告警应说明内容已重建');
});

test('TK-100: 内容重建后 locate/listExamples 跟随新块 id', (t) => {
  const { root, store, lectures } = makeProject(t, { blockId: 'l1-e1', label: '例1.1', body: '旧正文' });
  assert.equal(locate(store, '例1.1').candidates[0].blockId, 'l1-e1');
  assert.equal(listExamples(store).items[0].blockId, 'l1-e1');
  rebuild(root, lectures, { blockId: 'l1-e2', label: '例1.2', body: '新正文' });
  const hits = locate(store, '例1.2').candidates;
  assert.ok(hits.length >= 1, '重建后新例题应可定位');
  assert.equal(hits[0].blockId, 'l1-e2', '定位应指向新块 id');
  assert.equal(listExamples(store).items[0].blockId, 'l1-e2');
});

test('TK-100: 内容重建后 searchFulltext 命中新正文', (t) => {
  const { root, store, lectures } = makeProject(t, { blockId: 'l1-e1', label: '例1.1', body: '旧正文夹逼准则' });
  assert.ok(searchFulltext(store, '夹逼准则').hits.length >= 1);
  rebuild(root, lectures, { blockId: 'l1-e2', label: '例1.2', body: '新正文单调有界' });
  assert.equal(searchFulltext(store, '夹逼准则').hits.length, 0, '旧正文不应再命中');
  const hits = searchFulltext(store, '单调有界').hits;
  assert.ok(hits.length >= 1, '新正文应可检索');
  assert.equal(hits[0].blockId, 'l1-e2');
});

test('TK-100: 文件未变更时仍复用同一解析结果引用（TK-37 口径不变）', (t) => {
  const { store } = makeProject(t, { blockId: 'l1-e1', label: '例1.1', body: '旧正文' });
  const c1 = store.readContent('l1');
  const c2 = store.readContent('l1');
  assert.ok(c1 === c2, '未变更应复用同一引用');
  const m1 = store.readManifest('l1');
  const m2 = store.readManifest('l1');
  assert.ok(m1 === m2);
});
