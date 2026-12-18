/* TK-212 / ST-11 步骤①：ai-bus 入参校验失败的自定义消息能力。
 *
 * 机制：operation 注册时可给 `validationMessage`（字符串，或 (issues, params) => string 函数）。
 * 契约：未指定时默认消息与 issues 明细逐字不变；指定后消息可自定义，但分类仍是 bad-request、
 * issues 明细仍完整保留；入参通过校验与 output 校验不受影响。
 *
 * 本文件只用学科无关的词表（test.op / kind / limit），验证的是 engine 层机制本身。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAiBus } from '../../src/engine/node/ai-bus.mjs';

const DEFAULT_MESSAGE = 'operation input validation failed';

const INPUT = {
  type: 'object',
  properties: {
    kind: { enum: ['alpha', 'beta'] },
    limit: { type: 'integer', minimum: 1, maximum: 5 },
  },
  required: ['kind'],
  additionalProperties: false,
};
const OUTPUT = { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] };

function makeBus(extra = {}) {
  return createAiBus([
    {
      name: 'test.op',
      rpcName: 'testOp',
      home: 'host',
      channels: ['rpc'],
      input: INPUT,
      output: OUTPUT,
      handler: ({ kind }) => ({ value: kind }),
      ...extra,
    },
  ]);
}

function dispatch(bus, params, extra = {}) {
  return bus.dispatch({ v: 1, op: 'test.op', params, ctx: { caller: 'rpc' }, ...extra });
}

test('TK-212：未指定自定义消息时默认消息逐字不变、issues 明细保留、分类不变', async () => {
  const result = await dispatch(makeBus(), { kind: 'nope', limit: 2 });
  assert.equal(result.ok, false);
  assert.equal(result.error.reason, 'bad-request');
  assert.equal(result.error.code, 'gateway/bad-request');
  assert.equal(result.error.retryable, false);
  assert.equal(result.error.message, DEFAULT_MESSAGE, '默认消息逐字不变');
  assert.deepEqual(result.error.details.issues, ['$.params.kind: expected one of alpha, beta'], 'issues 明细逐字保留');
  assert.equal(result.error.details.reason, 'bad-request', 'details.reason 仍为 bad-request');
});

test('TK-212：函数型自定义消息按入参生成，分类仍 bad-request、issues 仍保留', async () => {
  const seen = [];
  const bus = makeBus({
    validationMessage: (issues, params) => {
      seen.push([Array.isArray(issues), params]);
      return `custom: unsupported kind ${params.kind}`;
    },
  });
  const result = await dispatch(bus, { kind: 'nope' });
  assert.equal(result.ok, false);
  assert.equal(result.error.reason, 'bad-request');
  assert.equal(result.error.code, 'gateway/bad-request');
  assert.equal(result.error.message, 'custom: unsupported kind nope');
  assert.deepEqual(result.error.details.issues, ['$.params.kind: expected one of alpha, beta']);
  assert.equal(seen.length, 1, '函数只在校验失败时调用一次');
  assert.equal(seen[0][0], true, '函数收到 issues 数组');
  assert.deepEqual(seen[0][1], { kind: 'nope' }, '函数收到原始入参');
});

test('TK-212：字符串型自定义消息生效，issues 与分类不变', async () => {
  const bus = makeBus({ validationMessage: 'custom: validation rejected this operation' });
  const result = await dispatch(bus, { kind: 'nope' });
  assert.equal(result.ok, false);
  assert.equal(result.error.reason, 'bad-request');
  assert.equal(result.error.code, 'gateway/bad-request');
  assert.equal(result.error.message, 'custom: validation rejected this operation');
  assert.deepEqual(result.error.details.issues, ['$.params.kind: expected one of alpha, beta']);
});

test('TK-212：函数返回空值/抛错、空字符串配置均回落默认消息（默认路径不变）', async () => {
  for (const [label, validationMessage] of [
    ['returns empty', () => ''],
    ['returns null', () => null],
    [
      'throws',
      () => {
        throw new Error('boom');
      },
    ],
    ['empty string config', ''],
  ]) {
    const result = await dispatch(makeBus({ validationMessage }), { kind: 'nope' });
    assert.equal(result.error.message, DEFAULT_MESSAGE, `${label} 应回落默认消息`);
    assert.equal(result.error.reason, 'bad-request');
    assert.equal(result.error.details.issues.length, 1, `${label} issues 仍保留`);
  }
});

test('TK-212：入参通过校验时自定义消息不参与成功路径', async () => {
  const bus = makeBus({ validationMessage: () => 'should never appear' });
  const result = await dispatch(bus, { kind: 'alpha', limit: 3 });
  assert.equal(result.ok, true);
  assert.deepEqual(result.data, { value: 'alpha' });
  assert.equal(result.error, null);
});

test('TK-212：output 校验失败仍走内部默认消息，不受 validationMessage 影响', async () => {
  const bus = makeBus({
    validationMessage: () => 'custom: input message',
    handler: () => ({ value: 42 }),
  });
  const result = await dispatch(bus, { kind: 'alpha' });
  assert.equal(result.ok, false);
  assert.equal(result.error.reason, 'internal');
  assert.equal(result.error.code, 'gateway/internal');
  assert.equal(result.error.message, 'operation output validation failed');
  assert.deepEqual(result.error.details.issues, ['$.data.value: expected string']);
});

test('TK-212：params 缺省为 {} 时函数消息仍可生成且分类不变', async () => {
  const bus = makeBus({
    input: { type: 'object', properties: { kind: { enum: ['alpha'] } }, required: ['kind'] },
    validationMessage: (issues, params) => `custom: ${Object.keys(params).length} keys`,
  });
  const result = await dispatch(bus, undefined);
  assert.equal(result.ok, false);
  assert.equal(result.error.message, 'custom: 0 keys');
  assert.equal(result.error.reason, 'bad-request');
  assert.deepEqual(result.error.details.issues, ['$.params.kind: required']);
});
