/* 覆盖 TK-28 / D11-#1：RPC 层统一封装 store/sidecar 分类错误码。
 * 发现: 损坏/缺字段/不可读/越界路径/非法条目分类码在 RPC 层透传为 RemoteError，
 * 消息脱敏；未分类落 gateway/internal；RemoteError 不二次包装。
 * 核验卡: REVIEW-VERIFY TK-28（RPC 层封装）。store.mjs 分类码落地属 TK-42/be-b 所有权。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol';
import { mapStoreError } from '../../src/plugin/math-lecture/index.js';

function fakeErr(code, message, extra = {}) {
  const err = new Error(message);
  err.code = code;
  Object.assign(err, extra);
  return err;
}

test('store/ 分类码透传保留，消息与路径脱敏', () => {
  const err = fakeErr(
    'store/config-corrupt',
    `配置文件损坏（JSON 解析失败）：D:\\work\\math-lecture-panel\\out\\data\\manifest.json`,
    { path: 'D:\\work\\math-lecture-panel\\out\\data\\manifest.json' },
  );
  const mapped = mapStoreError(err, { kind: 'wrongbook' });
  assert.equal(mapped.code, 'store/config-corrupt');
  assert.doesNotMatch(mapped.message, /D:\\work/);
  assert.match(mapped.message, /<redacted-path>/);
  assert.doesNotMatch(JSON.stringify(mapped.details), /D:\\work/);
  assert.equal(mapped.details.kind, 'wrongbook');
});

test('store/unreadable / store/missing-fields / store/invalid-path / sidecar/invalid-entry 分类码保留', () => {
  for (const code of ['store/unreadable', 'store/missing-fields', 'store/invalid-path', 'sidecar/invalid-entry']) {
    const mapped = mapStoreError(fakeErr(code, `failed: ${code}`), { kind: 'marks' });
    assert.equal(mapped.code, code, `code 应透传：${code}`);
    assert.equal(mapped.details.kind, 'marks');
  }
});

test('sidecar/revision-conflict 映射为既有 math-lecture/revision-conflict', () => {
  const mapped = mapStoreError(fakeErr('sidecar/revision-conflict', 'expected 2, current 1'), { kind: 'wrongbook' });
  assert.equal(mapped.code, 'math-lecture/revision-conflict');
});

test('未分类错误落 gateway/internal，不抛原始堆栈', () => {
  const mapped = mapStoreError(new Error('boom'), { kind: 'wrongbook' });
  assert.equal(mapped.code, 'gateway/internal');
  assert.match(mapped.message, /boom/);
});

test('RemoteError 原样透传，不二次包装', () => {
  const original = new RemoteError('math-lecture/not-found', 'lecture x has no manifest', { key: 'x' });
  assert.strictEqual(mapStoreError(original), original);
});
