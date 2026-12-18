/* TK-69（D3-#7，be-func-09）：edit-overlay registerKind 契约键集结构化校验 + 三方一致性。
 * 核验卡 REVIEW-VERIFY TK-69：契约合法 op 可写 / 三方键集一致 / 非法 op 拒 / 4 键空壳兼容。
 * 三方 = store 校验器（EDIT_OP_SCHEMA 镜像 + 生成校验器）↔ schema/sidecar.schema.json editOpStub
 *        ↔ schema/reserved/edit-ops.schema.json definitions.op。
 * 夹具落在 tests/.tmp/g11-tk69/，不碰真实 data/。先于 P2 编辑通道与 TK-181（计划 G11 组内序）。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeFixtureDir, makeStore, uniqueFixtureName } from './store-fixture.mjs';
import { EDIT_OP_SCHEMA, registerKind } from '../../src/plugin/math-lecture/lib/store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const TK = uniqueFixtureName('tk69');
const ISO = '2026-12-01T00:00:00.000Z';

const sidecarSchema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema', 'sidecar.schema.json'), 'utf8'));
const editOpsSchema = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'schema', 'reserved', 'edit-ops.schema.json'), 'utf8'),
);
const stub = sidecarSchema.definitions.editOpStub;
const contractOp = editOpsSchema.definitions.op;

const sortedKeys = (o) => Object.keys(o).sort();

function opBase(over = {}) {
  return { opId: 'op-1', lecture: 'l1', op: 'update-block', at: ISO, ...over };
}

function writeOps(store, ops) {
  /* 首写带 expectedRevision=0（TK-150 必填口径，D36）。 */
  return store.writeSidecar('edit-overlay', (draft) => ({ ...draft, ops }), 0);
}

function assertRejected(store, ops, msgRe) {
  assert.throws(
    () => writeOps(store, ops),
    (err) => {
      assert.equal(err.code, 'sidecar/invalid-entry');
      if (msgRe) assert.match(err.message, msgRe, '错误信息应指明违规字段');
      return true;
    },
  );
}

/* ---- 三方一致性（静态键集/约束锁定） ---- */

test('TK-69: store EDIT_OP_SCHEMA 与 reserved/edit-ops definitions.op 逐字相等（镜像门禁）', () => {
  assert.deepEqual(
    EDIT_OP_SCHEMA,
    contractOp,
    'store 契约镜像与 reserved/edit-ops.schema.json 漂移：改契约须同步 store.mjs EDIT_OP_SCHEMA',
  );
});

test('TK-69: 三方 op 键集一致（store 校验器 ↔ editOpStub ↔ reserved 契约）', () => {
  const storeKeys = sortedKeys(EDIT_OP_SCHEMA.properties);
  const stubKeys = sortedKeys(stub.properties);
  const contractKeys = sortedKeys(contractOp.properties);
  assert.deepEqual(storeKeys, contractKeys, 'store 校验器键集须等于 reserved 契约 op 键集');
  assert.deepEqual(stubKeys, contractKeys, 'editOpStub 键集须等于 reserved 契约 op 键集');
  /* 契约载荷键全在（白名单根本修复点：blockId/create/update/convert/latex/inverse 不再被拒）。 */
  for (const k of ['blockId', 'create', 'update', 'convert', 'latex', 'inverse']) {
    assert.ok(storeKeys.includes(k), `store 键集缺契约载荷键 ${k}`);
  }
});

test('TK-69: 三方 required/封闭性/共享字段约束一致', () => {
  assert.deepEqual(stub.required, contractOp.required);
  assert.deepEqual(EDIT_OP_SCHEMA.required, contractOp.required);
  assert.equal(stub.additionalProperties, false);
  assert.equal(contractOp.additionalProperties, false);
  assert.equal(EDIT_OP_SCHEMA.additionalProperties, false);
  /* lecture 模式：stub 经 $ref lectureKey，契约/store 内联 pattern，三者同值。 */
  const lectureKey = sidecarSchema.definitions.lectureKey;
  assert.equal(lectureKey.pattern, contractOp.properties.lecture.pattern);
  assert.equal(EDIT_OP_SCHEMA.properties.lecture.pattern, contractOp.properties.lecture.pattern);
  /* opId/at 存储形态约束三方一致。 */
  assert.equal(stub.properties.opId.type, 'string');
  assert.equal(contractOp.properties.opId.type, 'string');
  assert.equal(stub.properties.at.format, 'date-time');
  assert.equal(contractOp.properties.at.format, 'date-time');
  /* op 枚举以 reserved 契约为权威（stub 只冻结存储形态为 string，分层有意为之）。 */
  assert.deepEqual(EDIT_OP_SCHEMA.properties.op.enum, contractOp.properties.op.enum);
  assert.equal(stub.properties.op.type, 'string');
});

/* ---- 行为：契约合法 op 可写 / 非法拒 / 4 键空壳兼容 ---- */

test('TK-69: 4 键空壳 update-block 被条件契约拒绝（D-39/D-40）；合法最小 op 可写', () => {
  const store = makeStore(makeFixtureDir(TK));
  assertRejected(store, [opBase()], /blockId|update/);
  const next = writeOps(store, [opBase({ blockId: 'l1-e1', update: { content: '<p>x</p>' } })]);
  assert.equal(next.revision, 1);
  assert.equal(next.ops.length, 1);
});

test('TK-69: 契约合法 create-block 全载荷可写（blockId+create）', () => {
  const store = makeStore(makeFixtureDir(TK));
  const op = opBase({
    op: 'create-block',
    blockId: 'l1-note-001',
    create: {
      type: 'note',
      parent: null,
      order: 0,
      content: '<p>新块 $x^2$</p>',
      title: '注',
      label: '注1',
      subtype: 'plain',
    },
  });
  const next = writeOps(store, [op]);
  assert.deepEqual(next.ops[0].create.type, 'note');
  assert.equal(next.ops[0].blockId, 'l1-note-001');
});

test('TK-69: update/convert/latex/delete 四类契约 op 载荷可写', () => {
  const store = makeStore(makeFixtureDir(TK));
  const ops = [
    opBase({
      opId: 'op-u',
      op: 'update-block',
      blockId: 'l1-e1',
      update: { content: '<p>改</p>', title: 't', label: 'l', data: { a: 1 } },
    }),
    opBase({ opId: 'op-c', op: 'convert-type', blockId: 'l1-e1', convert: { toType: 'card', toSubtype: 'plain' } }),
    opBase({ opId: 'op-l', op: 'edit-latex', blockId: 'l1-e1', latex: { mathIndex: 0, latex: 'x^2', previous: 'x' } }),
    opBase({ opId: 'op-d', op: 'delete-block', blockId: 'l1-e1' }),
  ];
  const next = writeOps(store, ops);
  assert.equal(next.ops.length, 4);
});

test('TK-69: inverse 逆操作递归校验可写（create↔delete，含三层链）', () => {
  const store = makeStore(makeFixtureDir(TK));
  const del = opBase({ opId: 'op-d', op: 'delete-block', blockId: 'l1-note-001' });
  const create = opBase({
    opId: 'op-c',
    op: 'create-block',
    blockId: 'l1-note-001',
    create: { type: 'note', parent: null, order: 0, content: '<p>x</p>' },
    inverse: del,
  });
  const mid = opBase({ opId: 'op-m', op: 'update-block', blockId: 'l1-e1', update: { content: 'm' }, inverse: create });
  const top = opBase({ opId: 'op-t', op: 'update-block', blockId: 'l1-e1', update: { content: 't' }, inverse: mid });
  const next = writeOps(store, [top]);
  assert.equal(next.ops[0].inverse.inverse.inverse.op, 'delete-block');
});

test('TK-69: 顶层额外键被拒（封闭键集）', () => {
  const store = makeStore(makeFixtureDir(TK));
  assertRejected(store, [opBase({ junk: true })], /junk/);
});

test('TK-69: op 取值不在契约枚举被拒', () => {
  const store = makeStore(makeFixtureDir(TK));
  assertRejected(store, [opBase({ op: 'drop-table' })], /op/);
});

test('TK-69: create 载荷缺必需/类型非法/额外键被拒', () => {
  const store = makeStore(makeFixtureDir(TK));
  const base = { type: 'note', parent: null, order: 0, content: '<p>x</p>' };
  assertRejected(store, [opBase({ op: 'create-block', create: { ...base, content: undefined } })], /content/);
  assertRejected(store, [opBase({ op: 'create-block', create: { ...base, type: 'banner' } })], /type/);
  assertRejected(store, [opBase({ op: 'create-block', create: { ...base, hacked: 1 } })], /hacked/);
  assertRejected(store, [opBase({ op: 'create-block', create: { ...base, order: -1 } })], /order/);
  assertRejected(store, [opBase({ op: 'create-block', create: { ...base, parent: 3 } })], /parent/);
});

test('TK-69: update/convert/latex 载荷结构校验', () => {
  const store = makeStore(makeFixtureDir(TK));
  assertRejected(store, [opBase({ update: { content: 'x', junk: 1 } })], /junk/);
  assertRejected(store, [opBase({ op: 'convert-type', convert: {} })], /toType/);
  assertRejected(store, [opBase({ op: 'convert-type', convert: { toType: 'banner' } })], /toType/);
  assertRejected(store, [opBase({ op: 'edit-latex', latex: { mathIndex: 0 } })], /latex/);
  assertRejected(store, [opBase({ op: 'edit-latex', latex: { latex: 'x', mathIndex: -1 } })], /mathIndex/);
});

test('TK-69: 标识/日期/逆操作非法被拒', () => {
  const store = makeStore(makeFixtureDir(TK));
  assertRejected(store, [opBase({ lecture: 'x1' })], /lecture/);
  assertRejected(store, [opBase({ at: '2026-13-99' })], /at/);
  assertRejected(store, [opBase({ opId: 7 })], /opId/);
  assertRejected(store, [opBase({ blockId: 'l1-e1', update: { content: 'x' }, inverse: opBase({ junk: 1 }) })], /junk/);
  assertRejected(store, ['not-an-object'], /ops\[0\]/);
});

test('TK-69: 缺必需四键被拒', () => {
  const store = makeStore(makeFixtureDir(TK));
  const bad = opBase();
  delete bad.at;
  assertRejected(store, [bad], /at/);
});

/* ---- registerKind 机制（放最后：接管演示会改全局注册表） ---- */

test('TK-69: registerKind 未知 kind / 非函数校验器被拒', () => {
  assert.throws(
    () => registerKind('not-a-kind', () => []),
    (err) => err.code === 'sidecar/invalid-entry',
  );
  assert.throws(
    () => registerKind('marks', null),
    (err) => err.code === 'sidecar/invalid-entry',
  );
});

test('TK-69: registerKind 接管生效（自定义校验器替换内置分支）', () => {
  const store = makeStore(makeFixtureDir(TK));
  registerKind('edit-overlay', (entry, label) => [`${label} 探针拒绝`]);
  assert.throws(
    () => writeOps(store, [opBase()]),
    (err) => err.code === 'sidecar/invalid-entry' && /探针拒绝/.test(err.message),
  );
});
