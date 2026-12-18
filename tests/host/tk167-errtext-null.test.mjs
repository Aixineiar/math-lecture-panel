/* TK-167/EX-3：errText 空值归一——null / undefined 统一回落 ''，Error 与裸字符串口径不变。
 * 覆盖 shared errText、host sanitizeErrorMessage 与 mapStoreError 的对外错误出口。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { errText } from '../../src/shared/errors.mjs';
import { sanitizeErrorMessage, mapStoreError } from '../../src/plugin/math-lecture/index.js';

test('EX-3 shared errText：null / undefined 回空串，Error 与裸字符串不变', () => {
  assert.equal(errText(null), '');
  assert.equal(errText(undefined), '');
  assert.equal(errText(new Error('boom')), 'boom');
  assert.equal(errText('plain'), 'plain');
  assert.equal(errText(''), '');
  assert.equal(errText(new Error('')), '');
});

test('EX-3 host sanitizeErrorMessage：空值回空串，路径脱敏保留', () => {
  assert.equal(sanitizeErrorMessage(null), '');
  assert.equal(sanitizeErrorMessage(undefined), '');
  assert.equal(sanitizeErrorMessage(''), '');
  assert.equal(sanitizeErrorMessage('D:\\tmp\\a.txt'), '<redacted-path>');
});

test('EX-3 host mapStoreError：空错误对象落 gateway/internal 且 message 为空串', () => {
  for (const bad of [null, undefined]) {
    const mapped = mapStoreError(bad);
    assert.equal(mapped.code, 'gateway/internal');
    assert.equal(mapped.message, '');
  }
  const bare = mapStoreError(new Error('plain failure'));
  assert.equal(bare.code, 'gateway/internal');
  assert.equal(bare.message, 'plain failure');
});
