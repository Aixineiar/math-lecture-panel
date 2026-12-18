import test from 'node:test';
import assert from 'node:assert/strict';
import * as build from '../../src/template/build/build.mjs';
import * as verify from '../../src/template/verify/scripts/verify.mjs';

test('TK-131：loadInputs 有真实测试消费，checkBridgeContract 收回内部', () => {
  assert.equal(typeof build.loadInputs, 'function', 'G5 注入测试直接消费 loadInputs');
  assert.equal('checkBridgeContract' in verify, false);
});
