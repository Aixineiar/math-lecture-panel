/* NX-01 collections/tags：schema ↔ store 契约镜像 ↔ registerKind 实际校验三方一致。
 * 旧六 kind 的前缀、oneOf 分支与版本同时锁定；全部写入使用系统临时目录。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema/sidecar.schema.json'), 'utf8'));
const ISO = '2026-12-02T02:00:00.000Z';
const OLD_SIX = ['wrongbook', 'bookmarks', 'marks', 'progress', 'edit-overlay', 'drag-overlay'];
const OLD_REFS = ['wrongbookEntry', 'bookmarkEntry', 'markEntry', 'progressEntry', 'editOpStub', 'dragOverlayLecture'];

async function storeModule() {
  return import('../../src/plugin/math-lecture/lib/store.mjs');
}

function makeStore(t, Store) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-nx01-kinds-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return new Store({
    projectDir: root,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
}

function collection(overrides = {}) {
  return {
    id: 'col-1764600000000-001',
    title: '上周新增错题',
    items: [{ lecture: 'l3', blockId: 'l3-ex-2' }],
    source: { op: 'timeline.query', params: { days: 7 } },
    createdAt: ISO,
    ...overrides,
  };
}

function tag(overrides = {}) {
  return {
    id: 'tg-1764600000000-001',
    name: '极限',
    color: 'amber',
    note: '需要二刷',
    targets: [{ lecture: 'l3', blockId: 'l3-ex-2', addedAt: ISO }],
    createdAt: ISO,
    ...overrides,
  };
}

function assertInvalid(write) {
  assert.throws(write, (error) => {
    assert.equal(error.code, 'sidecar/invalid-entry');
    return true;
  });
}

test('NX-01⑥ kind 6→8 只增，版本 1.0.0 与旧六 oneOf 前缀逐字保持', async () => {
  const { SIDECAR_KINDS } = await storeModule();
  assert.deepEqual([...SIDECAR_KINDS], [...OLD_SIX, 'collections', 'tags']);
  assert.deepEqual(schema.properties.kind.enum, [...OLD_SIX, 'collections', 'tags']);
  assert.equal(schema.properties.schemaVersion.const, '1.0.0');
  assert.deepEqual(
    schema.oneOf.slice(0, 6).map((branch) => branch.properties.kind.const),
    OLD_SIX,
  );
  assert.deepEqual(
    schema.oneOf.slice(0, 6).map((branch) => {
      const container = branch.properties.entries ? 'entries' : branch.properties.ops ? 'ops' : 'lectures';
      return branch.properties[container].items?.$ref || branch.properties[container].additionalProperties.$ref;
    }),
    OLD_REFS.map((name) => `#/definitions/${name}`),
  );
});

test('NX-01⑥ collections/tag 三个定义与 store 镜像逐字一致，校验器注册同源', async () => {
  const { COLLECTION_ENTRY_SCHEMA, COLLECTION_ITEM_SCHEMA, TAG_ENTRY_SCHEMA } = await storeModule();
  assert.deepEqual(COLLECTION_ENTRY_SCHEMA, schema.definitions.collectionEntry);
  assert.deepEqual(COLLECTION_ITEM_SCHEMA, schema.definitions.collectionItem);
  assert.deepEqual(TAG_ENTRY_SCHEMA, schema.definitions.tagEntry);
  assert.deepEqual(
    schema.oneOf.slice(6).map((branch) => branch.properties.kind.const),
    ['collections', 'tags'],
  );
  assert.deepEqual(
    schema.oneOf.slice(6).map((branch) => branch.properties.entries.items.$ref),
    ['#/definitions/collectionEntry', '#/definitions/tagEntry'],
  );
  assert.equal(COLLECTION_ENTRY_SCHEMA.properties.items.maxItems, 200);
  assert.equal(TAG_ENTRY_SCHEMA.properties.targets.maxItems, 500);
});

test('NX-01⑥ collections 合法可写，非法 id/空选择集/201 项/额外键回 invalid-entry', async (t) => {
  const { Store } = await storeModule();
  const store = makeStore(t, Store);
  const valid = collection();
  const next = store.writeSidecar('collections', (draft) => ({ ...draft, entries: [valid] }), 0);
  assert.equal(next.revision, 1);
  assert.deepEqual(next.entries, [valid]);
  assert.deepEqual(store.readSidecar('collections').entries, [valid]);

  const invalidEntries = [
    collection({ id: 'bad-id' }),
    collection({ items: [] }),
    collection({ items: Array.from({ length: 201 }, (_, index) => ({ lecture: 'l3', blockId: `l3-ex-${index}` })) }),
    collection({ rogue: true }),
    collection({ title: 'x'.repeat(41) }),
  ];
  for (const [index, entry] of invalidEntries.entries()) {
    assertInvalid(() => store.writeSidecar('collections', (draft) => ({ ...draft, entries: [entry] }), 1), index);
  }
  assert.equal(store.readSidecar('collections').revision, 1, '非法写入不得推进 revision');
});

test('NX-01⑥ tags 合法可写，缺 addedAt/非法目标/名称超长/额外键回 invalid-entry', async (t) => {
  const { Store } = await storeModule();
  const store = makeStore(t, Store);
  const valid = tag();
  const next = store.writeSidecar('tags', (draft) => ({ ...draft, entries: [valid] }), 0);
  assert.equal(next.revision, 1);
  assert.deepEqual(next.entries, [valid]);
  assert.deepEqual(store.readSidecar('tags').entries, [valid]);

  const missingAddedAt = tag({ targets: [{ lecture: 'l3', blockId: 'l3-ex-2' }] });
  const badTarget = tag({ targets: [{ lecture: 'bad', blockId: 'l3-ex-2', addedAt: ISO }] });
  const longName = tag({ name: '签'.repeat(33) });
  const extra = tag({ rogue: true });
  const badBlock = tag({ targets: [{ lecture: 'l3', blockId: 'not-a-block', addedAt: ISO }] });
  for (const entry of [missingAddedAt, badTarget, longName, extra, badBlock]) {
    assertInvalid(() => store.writeSidecar('tags', (draft) => ({ ...draft, entries: [entry] }), 1));
  }
  assert.equal(store.readSidecar('tags').revision, 1, '非法写入不得推进 revision');
});
