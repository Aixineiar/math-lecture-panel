/* TK-167 AIAPI 阶段1：ai-bus 纯容器 + 13 既有 RPC 别名/委托。
 * 只验证容器、13 操作描述符与 wire 面，不引入新操作/意图队列。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AiBus } from '../../src/engine/node/ai-bus.mjs';
import { createMathLectureOperations, MATH_LECTURE_OPERATION_SPECS } from '../../src/math/operations.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const EXPECTED = [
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

test('AIAPI 阶段1 bus 容器 define/list/get/invoke 纯容器语义', async () => {
  const bus = new AiBus();
  bus.define({ name: 'x.y', rpcName: 'legacy', parameters: [], invoke: (v) => v + 1 });
  assert.equal(bus.list().length, 1);
  assert.equal(bus.get('x.y').rpcName, 'legacy');
  assert.equal(await bus.invoke('x.y', 2), 3);
});

test('AIAPI 阶段1 13 操作 rpcName 与参数逐字冻结，searchFulltext 是唯一 client 差集', () => {
  assert.deepEqual(
    MATH_LECTURE_OPERATION_SPECS.map(({ name, rpcName, parameters }) => [name, rpcName, parameters]),
    EXPECTED,
  );
  assert.deepEqual(
    MATH_LECTURE_OPERATION_SPECS.filter((op) => op.client === false).map((op) => op.rpcName),
    ['searchFulltext'],
  );
});

test('AIAPI 阶段1 委托原样返回值与错误，不改 13 方法行为', async () => {
  const marker = { ok: true, value: { lecture: 'l1' } };
  const failure = new Error('same failure');
  failure.code = 'gateway/internal';
  const fake = {
    async listLectures(...args) {
      assert.deepEqual(args, []);
      return marker;
    },
    async query(...args) {
      assert.deepEqual(args, ['第1讲']);
      throw failure;
    },
  };
  const bus = createMathLectureOperations(fake);
  assert.equal(await bus.invoke('catalog.list'), marker);
  await assert.rejects(bus.invoke('query.locate', '第1讲'), (err) => err === failure);
  assert.deepEqual(
    bus.list().map((op) => op.rpcName),
    EXPECTED.map(([, rpcName]) => rpcName),
  );
});

test('AIAPI 阶段1 host markRemote 由 bus.list() 驱动', () => {
  const host = fs.readFileSync(path.join(ROOT, 'src/plugin/math-lecture/index.js'), 'utf8');
  assert.match(host, /createMathLectureOperations/);
  assert.match(host, /for \(const op of \w+\.list\(\)\)/);
  assert.match(host, /markRemote\(MathLectureService\.prototype, op\.rpcName, op\.rpcName\)/);
});
