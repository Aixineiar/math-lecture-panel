/* TK-42（复现测试）→ TK-28 [D11-#1] 损坏 JSON/配置映射分类错误码。
 * 核验卡 REVIEW-VERIFY TK-42 / TK-28：损坏/缺字段/不可读三类分别映射分类错误码，
 * 消息带下一步指引，不抛原始堆栈。夹具落在 tests/.tmp/tk042/。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeFixtureDir, makeStore, writeJson, writeRaw, uniqueFixtureName } from './store-fixture.mjs';

const TK = uniqueFixtureName('tk042');

function capture(fn) {
  try {
    fn();
    return null;
  } catch (err) {
    return err;
  }
}

function assertClassified(err, code) {
  assert.ok(err, '应抛出异常');
  assert.equal(err.code, code, `应分类为 ${code}，实得 ${err.code}`);
  assert.ok(err.message && err.message.length > 0, '错误消息不能为空');
  // 不抛原始堆栈：消息里不得带 V8 栈帧行（`    at ...`）。
  assert.match(err.message, /检查|重试|备份|权限/, '消息应携带下一步指引');
  assert.doesNotMatch(err.message, /^\s*at\s|\n\s+at\s/, '消息不得外泄原始堆栈');
}

test('TK-42: 损坏 JSON（语法错误）映射 config-corrupt，保留 cause 但不外泄堆栈', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  writeRaw(path.join(root, 'out', 'data', 'manifest-l1.json'), '{oops: not json,');

  const err = capture(() => store.readManifest('l1'));
  assertClassified(err, 'store/config-corrupt');
  assert.ok(err.cause instanceof SyntaxError, '原始解析异常应挂在 err.cause 上');
});

test('TK-42: 缺字段/类型不符映射 missing-fields', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  // 解析成功，但清单缺必需的 blocks 数组（类型不符）。
  writeJson(path.join(root, 'out', 'data', 'manifest-l2.json'), { lecture: 123 });

  const err = capture(() => store.readManifest('l2'));
  assertClassified(err, 'store/missing-fields');
});

test('TK-42: 不可读（路径是目录）映射 unreadable', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  // 目录冒充清单文件：readFileSync 抛 EISDIR，归为不可读。
  fs.mkdirSync(path.join(root, 'out', 'data', 'manifest-l3.json'), { recursive: true });

  const err = capture(() => store.readManifest('l3'));
  assertClassified(err, 'store/unreadable');
});

test('TK-42: readIndex 损坏 JSON 同样映射 config-corrupt', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  writeRaw(path.join(root, 'out', 'data', 'manifest.json'), '{"lectures": [,}');

  const err = capture(() => store.readIndex());
  assertClassified(err, 'store/config-corrupt');
});

/* ---- TK-179 补段（D12-#10，前置 TK-79）：content/sidecar shape 损坏 → 分类错误码而非裸 TypeError。
 * 核验卡 REVIEW-VERIFY TK-179：content 缺 blocks、wrongbook entries 非数组 → 分类错误码。
 * 本段只增不改：以上既有用例断言/用例数零改动（D36 口径）。 ---- */

test('TK-179: content 缺 blocks 映射 missing-fields（不再裸 TypeError）', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  writeJson(path.join(root, 'src', 'content', 'l1', 'content.json'), { lecture: { key: 'l1' } });

  const err = capture(() => store.readContent('l1'));
  assertClassified(err, 'store/missing-fields');
  assert.match(err.message, /blocks/, '消息应指明缺 blocks');
});

test('TK-179: content blocks 非数组映射 missing-fields', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  writeJson(path.join(root, 'src', 'content', 'l2', 'content.json'), { blocks: { id: 'l2-e1' } });

  const err = capture(() => store.readContent('l2'));
  assertClassified(err, 'store/missing-fields');
});

test('TK-179: wrongbook entries 非数组映射 sidecar/invalid-entry 并指路备份', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  writeJson(path.join(root, 'data', 'sidecar', 'wrongbook.json'), {
    schemaVersion: '1.0.0',
    kind: 'wrongbook',
    revision: 3,
    updatedAt: '2026-11-30T00:00:00.000Z',
    entries: { hacked: true },
    lectures: {},
    ops: [],
  });

  const err = capture(() => store.readSidecar('wrongbook'));
  assertClassified(err, 'sidecar/invalid-entry');
  assert.match(err.message, /entries/, '消息应指明损坏容器');
  assert.match(err.message, /backup/, '消息应指路 backup/ 快照');
});

test('TK-179: wrongbook entries 缺失同样分类（fail-closed）', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  writeJson(path.join(root, 'data', 'sidecar', 'wrongbook.json'), {
    schemaVersion: '1.0.0',
    kind: 'wrongbook',
    revision: 3,
    updatedAt: '2026-11-30T00:00:00.000Z',
  });

  const err = capture(() => store.readSidecar('wrongbook'));
  assertClassified(err, 'sidecar/invalid-entry');
});

test('TK-179: progress lectures / edit-overlay ops 容器损坏各自分类', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  writeJson(path.join(root, 'data', 'sidecar', 'progress.json'), {
    schemaVersion: '1.0.0',
    kind: 'progress',
    revision: 1,
    updatedAt: '2026-11-30T00:00:00.000Z',
    entries: [],
    lectures: [],
    ops: [],
  });
  assertClassified(
    capture(() => store.readSidecar('progress')),
    'sidecar/invalid-entry',
  );

  writeJson(path.join(root, 'data', 'sidecar', 'edit-overlay.json'), {
    schemaVersion: '1.0.0',
    kind: 'edit-overlay',
    revision: 1,
    updatedAt: '2026-11-30T00:00:00.000Z',
    entries: [],
    lectures: {},
    ops: {},
  });
  assertClassified(
    capture(() => store.readSidecar('edit-overlay')),
    'sidecar/invalid-entry',
  );
});

test('TK-179: sidecar 损坏 JSON 映射 config-corrupt（读路径分类不回归）', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  writeRaw(path.join(root, 'data', 'sidecar', 'marks.json'), '{broken: json,');

  const err = capture(() => store.readSidecar('marks'));
  assertClassified(err, 'store/config-corrupt');
});

test('TK-179: 容器损坏时写路径 fail-closed，不得带坏覆盖', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  const file = path.join(root, 'data', 'sidecar', 'wrongbook.json');
  writeJson(file, {
    schemaVersion: '1.0.0',
    kind: 'wrongbook',
    revision: 3,
    updatedAt: '2026-11-30T00:00:00.000Z',
    entries: 'broken',
    lectures: {},
    ops: [],
  });

  const err = capture(() => store.writeSidecar('wrongbook', (draft) => ({ ...draft, entries: [] }), 3));
  assertClassified(err, 'sidecar/invalid-entry');
  /* 损坏文件原样保留，等待从备份恢复，不被写路径静默覆盖。 */
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).entries, 'broken');
});
