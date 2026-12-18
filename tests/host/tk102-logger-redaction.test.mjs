/* 覆盖 TK-102：Host logger 补齐 + 错误 message 本机绝对路径脱敏。
 * 发现: D11-#5（Host 无 logger，message 原样透传可能含本机绝对路径）。
 * 核验卡: REVIEW-VERIFY TK-102。锚点: host/index.js::writeSidecar#34badb。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeErrorMessage, createHostLogger } from '../../src/plugin/math-lecture/index.js';

test('Windows 绝对路径在错误消息中脱敏', () => {
  const msg = sanitizeErrorMessage('write failed at D:\\work\\math-lecture-panel\\data\\sidecar\\progress.json');
  assert.doesNotMatch(msg, /D:\\work/);
  assert.match(msg, /<redacted-path>/);
});

test('POSIX 绝对路径在错误消息中脱敏', () => {
  const msg = sanitizeErrorMessage('cannot open /home/user/data/sidecar/wrongbook.json');
  assert.doesNotMatch(msg, /\/home\//);
  assert.match(msg, /<redacted-path>/);
});

test('无路径的普通消息保持原样', () => {
  const msg = sanitizeErrorMessage('sidecar revision conflict: expected 2, current 1');
  assert.match(msg, /revision conflict/);
  assert.doesNotMatch(msg, /<redacted-path>/);
});

test('logger 记录前对 message 与 meta 中的路径脱敏', () => {
  const sink = { entries: [] };
  const logger = createHostLogger({ error: (msg, meta) => sink.entries.push({ msg, meta }) });
  logger.error('boom', { path: 'D:\\secret\\file.json', kind: 'wrongbook' });
  assert.equal(sink.entries.length, 1);
  assert.doesNotMatch(sink.entries[0].msg, /D:\\secret/);
  assert.doesNotMatch(JSON.stringify(sink.entries[0].meta), /D:\\secret/);
  assert.equal(sink.entries[0].meta.kind, 'wrongbook');
});
