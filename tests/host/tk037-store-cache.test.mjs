/* TK-37（复现测试）→ TK-23 [D9-#9] store 读取加内存缓存。
 * 核验卡 REVIEW-VERIFY TK-37 / TK-23：同 key 重复读取命中缓存，不重复同步读盘/解析；
 * 写后失效口径正确，缓存不返回陈旧内容。夹具落在 tests/.tmp/tk037/。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { makeFixtureDir, makeStore, writeJson, spyReadFileSync, uniqueFixtureName } from './store-fixture.mjs';

const TK = uniqueFixtureName('tk037');

test('TK-37: manifest/content 二次读取命中缓存，不重复读盘', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  writeJson(path.join(root, 'out', 'data', 'manifest-l1.json'), { lecture: { key: 'l1' }, blocks: [{ id: 'l1-b1' }] });
  writeJson(path.join(root, 'src', 'content', 'l1', 'content.json'), { blocks: [{ id: 'l1-s0' }] });

  const spy = spyReadFileSync();
  try {
    const m1 = store.readManifest('l1');
    const m2 = store.readManifest('l1');
    const c1 = store.readContent('l1');
    const c2 = store.readContent('l1');

    // 每个 key 只读盘一次：manifest 一次 + content 一次 = 2 次。
    assert.equal(spy.count, 2, `二次读取不应重复读盘，实读 ${spy.count} 次`);
    assert.equal(m1, m2, '缓存应复用同一解析结果引用');
    assert.equal(c1, c2, '缓存应复用同一解析结果引用');
    assert.equal(m2.blocks[0].id, 'l1-b1');
    assert.equal(c2.blocks[0].id, 'l1-s0');
  } finally {
    spy.restore();
  }
});

test('TK-37: writeSidecar 写后失效 sidecar 缓存，不返回陈旧内容', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);

  const spy = spyReadFileSync();
  try {
    // 首次读：空信封（文件不存在）。
    const before = store.readSidecar('wrongbook');
    assert.equal(before.revision, 0);

    // 写回一条错题（乐观并发：expectedRevision 必填，首写传 0；TK-150/D36）。
    const next = store.writeSidecar(
      'wrongbook',
      (draft) => ({
        ...draft,
        entries: [
          {
            id: 'wb-l1-l1-e1',
            lecture: 'l1',
            blockId: 'l1-e1',
            label: '例1.1',
            addedAt: '2026-11-30T00:00:00.000Z',
            mastered: false,
            review: { stage: 0, dueAt: '2026-12-07T00:00:00.000Z' },
          },
        ],
      }),
      0,
    );
    assert.equal(next.revision, 1);

    // 写后再读：必须重新读盘拿到新 revision，不能命中写前缓存。
    const after = store.readSidecar('wrongbook');
    assert.equal(after.revision, 1, '写后失效：再读应看到新 revision');
    assert.equal(after.entries.length, 1);
    assert.notEqual(after, before, '写后失效：再读不应复用写前缓存对象');
  } finally {
    spy.restore();
  }
});
