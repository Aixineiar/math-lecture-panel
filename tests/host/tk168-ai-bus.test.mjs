import test from 'node:test';
import assert from 'node:assert/strict';
import { AiBus, OperationError, createAiBus, operationError, operationCode } from '../../src/engine/node/ai-bus.mjs';
import {
  MATH_LECTURE_OPERATION_SPECS,
  ALL_MATH_LECTURE_OPERATION_SPECS,
  PHASE2_OPERATION_SPECS,
  createMathLectureOperations,
} from '../../src/math/operations.mjs';

const LEGACY = [
  ['catalog.list', 'listLectures', []],
  ['catalog.read', 'readLecture', ['key']],
  ['catalog.file', 'readLectureFile', ['key']],
  ['catalog.block', 'readBlock', ['key', 'blockId']],
  ['query.locate', 'query', ['text']],
  ['query.examples', 'listExamples', ['filter']],
  ['query.fulltext', 'searchFulltext', ['text', 'filter']],
  ['wrongbook.summary', 'wrongbookSummary', []],
  ['data.read', 'readSidecar', ['kind']],
  ['data.write', 'writeSidecar', ['kind', 'data', 'expectedRevision']],
  ['admin.recognize', 'recognizeFolder', ['dir']],
  ['digest.render', 'renderDigest', ['filter']],
  ['digest.chunk', 'renderDigestChunk', ['cursor']],
];

const PHASE2 = [
  'query.blocks',
  'query.wrongbook',
  'query.marks',
  'query.bookmarks',
  'query.progress',
  'nav.tab',
  'nav.jump',
  'nav.sideView',
  'nav.find',
  'nav.select',
  'state.current',
  'state.snapshot',
  'state.report',
  'ui.set',
  'ui.toast',
  'data.remove',
  'data.removeWhere',
  'data.undo',
  'data.batch',
  'meta.catalog',
  'meta.describe',
  'meta.health',
  'admin.reindex',
  'event.poll',
  'intent.poll',
  'intent.ack',
  /* ST-57 3d（D61）：3a 的四条读操作并入主数组尾部（并入前 26 条 → 30 条）。 */
  'content.segment',
  'content.example',
  'catalog.chapter',
  'wrongbook.due',
];

test('TK-168: 旧13别名逐字保留且仍直接委托原service', async () => {
  assert.deepEqual(
    MATH_LECTURE_OPERATION_SPECS.slice(0, 13).map((op) => [op.name, op.rpcName, op.parameters]),
    LEGACY,
  );
  const marker = { frozen: true };
  const failure = new Error('frozen failure');
  failure.code = 'math-lecture/not-found';
  const service = {
    readBlock(key, blockId) {
      assert.equal(key, 'l3');
      assert.equal(blockId, 'l3-card-1');
      return marker;
    },
    readLecture() {
      throw failure;
    },
  };
  const bus = createMathLectureOperations(service);
  assert.equal(bus.invoke('catalog.block', 'l3', 'l3-card-1'), marker);
  assert.throws(
    () => bus.invoke('catalog.read', 'l3'),
    (err) => err === failure,
  );
  assert.equal(bus.get('query.fulltext').client, false);
  assert.equal(bus.get('catalog.block').client, true);
});

test('TK-168: 阶段2名单恰30项（ST-57 3d 并入四条读操作），host/client home 与 channels 可投影', () => {
  assert.deepEqual(
    PHASE2_OPERATION_SPECS.map((op) => op.name),
    PHASE2,
  );
  assert.equal(MATH_LECTURE_OPERATION_SPECS.length, 13);
  /* TK-169 S7（D138）：阶段3补 27 操作，全量注册表 39→66（66=业务61+内部5）。
   * NX-02（W11，21-nx-ops-spec §1.3）：查询操作波补 9 条（timeline 3 + collection 3 + renderCollection +
   * query.unified 条目 + collection.open），75=业务70+内部5；NX-05 落第十条 ui.result 后为 76。
   * ST-57 3d（D61）：3a/3b 的六条（阶段2 四条 + 阶段3 两条）并入 → 82。
   * 只增演进：原断言保留并改数，新增名单断言锁住追加的 10 条。 */
  assert.equal(ALL_MATH_LECTURE_OPERATION_SPECS.length, 82);
  assert.deepEqual(
    ALL_MATH_LECTURE_OPERATION_SPECS.slice(-10).map((op) => op.name),
    [
      'timeline.query',
      'timeline.get',
      'timeline.stats',
      'collection.save',
      'collection.list',
      'collection.remove',
      'collection.open',
      'digest.renderCollection',
      'query.unified',
      'ui.result',
    ],
    'NX 十条一律追加在注册表尾部（§2.6 表序：ui.result 最后）',
  );
  assert.equal(PHASE2_OPERATION_SPECS.filter((op) => op.home === 'client').length, 7);
  assert.equal(
    PHASE2_OPERATION_SPECS.filter((op) => op.home === 'host').length,
    23,
    'host 半 23 条（原 19 + ST-57 3d 并入 content.segment/example、catalog.chapter、wrongbook.due）',
  );
  for (const op of PHASE2_OPERATION_SPECS) {
    assert.ok(op.input && op.output, `${op.name} input/output`);
    assert.ok(Array.isArray(op.channels) && op.channels.includes('rpc'));
    assert.ok(op.version && op.kind && op.title && op.description);
    if (op.home === 'client') assert.ok(!op.channels.includes('service'));
  }
});

test('TK-168: dispatch统一结果信封，未知操作和非法参数走bad-request', async () => {
  const bus = createAiBus([
    {
      name: 'meta.test',
      rpcName: 'metaTest',
      home: 'host',
      channels: ['rpc'],
      input: {
        type: 'object',
        required: ['limit'],
        additionalProperties: false,
        properties: { limit: { type: 'integer', minimum: 1, maximum: 5 } },
      },
      output: { type: 'object', required: ['value'], properties: { value: { type: 'integer' } } },
      handler: ({ limit }) => ({ value: limit }),
    },
  ]);
  const ok = await bus.dispatch({ v: 1, op: 'meta.test', params: { limit: 2 }, ctx: { caller: 'rpc' } });
  assert.equal(ok.ok, true);
  assert.equal(ok.data.value, 2);
  assert.equal(ok.error, null);
  assert.equal(ok.v, 1);
  const unknown = await bus.dispatch({ v: 1, op: 'meta.missing', params: {}, ctx: { caller: 'rpc' } });
  assert.equal(unknown.error.code, 'gateway/bad-request');
  assert.equal(unknown.error.reason, 'op-unknown');
  const invalid = await bus.dispatch({ v: 1, op: 'meta.test', params: { limit: 99 }, ctx: { caller: 'rpc' } });
  assert.equal(invalid.error.code, 'gateway/bad-request');
  assert.equal(invalid.error.reason, 'bad-request');
  const badVersion = await bus.dispatch({ v: 2, op: 'meta.test', params: { limit: 2 } });
  assert.equal(badVersion.error.reason, 'bad-request');
});

test('TK-168: 六出口码逐字不变，17类reason按表映射且输出校验失败不外泄', async () => {
  const cases = [
    ['bad-request', 'gateway/bad-request', false],
    ['op-unknown', 'gateway/bad-request', false],
    ['not-found', 'math-lecture/not-found', false],
    ['revision-conflict', 'math-lecture/revision-conflict', true],
    ['digest-expired', 'math-lecture/digest-expired', true],
    ['config-invalid', 'math-lecture/config-invalid', false],
    ['bridge-timeout', 'gateway/internal', true],
    ['client-unavailable', 'gateway/internal', true],
    ['capability-unsupported', 'gateway/capability-unsupported', false],
    ['internal', 'gateway/internal', false],
  ];
  for (const [reason, code, retryable] of cases) {
    const bus = createAiBus([
      {
        name: 'test.failure',
        rpcName: 'testFailure',
        input: {},
        output: {},
        handler() {
          throw new OperationError(reason, 'safe message', { answer: 42 });
        },
      },
    ]);
    const result = await bus.dispatch({ v: 1, op: 'test.failure', params: {} });
    assert.equal(result.error.code, code, reason);
    assert.equal(result.error.reason, reason);
    assert.equal(result.error.retryable, retryable);
    assert.equal(result.error.details.answer, 42);
  }
  const bus = createAiBus([
    {
      name: 'test.output',
      rpcName: 'testOutput',
      input: {},
      output: { type: 'object', required: ['count'], properties: { count: { type: 'integer' } } },
      handler: () => ({ count: 'wrong' }),
    },
  ]);
  const invalid = await bus.dispatch({ v: 1, op: 'test.output', params: {} });
  assert.equal(invalid.error.code, 'gateway/internal');
  assert.equal(invalid.error.reason, 'internal');
});

test('TK-168: operationCode 全量归类表逐字锁定，capability-unsupported 独立成码', () => {
  /* ADV-02：能力缺席不再落 gateway/bad-request；既有业务/内部/协议映射逐字不变。 */
  const expected = {
    'bad-request': 'gateway/bad-request',
    'op-unknown': 'gateway/bad-request',
    'op-deprecated': 'gateway/bad-request',
    'not-found': 'math-lecture/not-found',
    'revision-conflict': 'math-lecture/revision-conflict',
    'invalid-entry': 'gateway/bad-request',
    'digest-expired': 'math-lecture/digest-expired',
    'config-invalid': 'math-lecture/config-invalid',
    'directory-not-found': 'gateway/bad-request',
    'path-guard': 'gateway/bad-request',
    'confirmation-required': 'gateway/bad-request',
    'capability-unsupported': 'gateway/capability-unsupported',
    'bridge-timeout': 'gateway/internal',
    'client-unavailable': 'gateway/internal',
    'quota-exceeded': 'gateway/bad-request',
    'idempotency-key-conflict': 'gateway/bad-request',
    internal: 'gateway/internal',
  };
  for (const [reason, code] of Object.entries(expected)) {
    assert.equal(operationCode(reason), code, reason);
  }
});

test('TK-168: OperationError helpers preserve details and AiBus rejects duplicate operations', () => {
  const err = operationError('quota-exceeded', 'too large');
  assert.equal(err.reason, 'quota-exceeded');
  assert.equal(err.code, 'gateway/bad-request');
  const bus = new AiBus();
  bus.define({ name: 'x.y', rpcName: 'xY' });
  assert.throws(() => bus.define({ name: 'x.y', rpcName: 'xY' }), /duplicate operation/);
});
