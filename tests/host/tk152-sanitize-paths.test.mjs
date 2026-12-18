/* 覆盖 TK-152（D8-#7）：错误消息脱敏补 POSIX 任意根与 UNC 路径。
 * 核验卡: REVIEW-VERIFY TK-152。锚点: host/index.js::sanitizeErrorMessage / ABS_PATH_RE。
 * 缺陷: POSIX 分支只列 home|Users|root|var|tmp|etc|mnt 七个根，部署在 /opt 一类目录时
 *       绝对路径原样送 client；UNC \\server\share 未覆盖。
 * 边界: 错误码（store/config-corrupt 一类）与相对路径不得被误脱敏。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeErrorMessage, mapStoreError } from '../../src/plugin/math-lecture/index.js';

test('TK-152: POSIX 任意根绝对路径脱敏（不限七个常见根）', () => {
  const roots = ['/opt', '/srv', '/usr/local', '/data', '/app', '/home', '/tmp', '/mnt', '/var/lib', '/etc'];
  for (const root of roots) {
    const msg = sanitizeErrorMessage(`cannot open ${root}/mlp/data/sidecar/wrongbook.json`);
    assert.doesNotMatch(msg, new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `${root} 路径应被脱敏`);
    assert.match(msg, /<redacted-path>/, `${root} 应替换为占位`);
    assert.match(msg, /cannot open/, '非路径部分保持原样');
  }
});

test('TK-152: UNC 路径脱敏', () => {
  for (const p of ['\\\\fileserver\\share\\mlp\\out\\data\\manifest.json', '\\\\?\\D:\\secret\\x.json']) {
    const msg = sanitizeErrorMessage(`read failed at ${p}`);
    assert.doesNotMatch(msg, /fileserver|secret/, `UNC 路径应被脱敏：${p}`);
    assert.match(msg, /<redacted-path>/);
  }
});

test('TK-152: 消息首位与中文标点后的绝对路径同样脱敏', () => {
  for (const msg of [
    '/opt/mlp/out/data/manifest.json 不存在',
    '配置文件不可读：/opt/mlp/out/data/manifest.json',
    '读取失败（/srv/mlp/x.json）',
    'path=/opt/mlp/x.json',
  ]) {
    const out = sanitizeErrorMessage(msg);
    assert.doesNotMatch(out, /\/opt\/|\/srv\//, `应脱敏：${msg}`);
    assert.match(out, /<redacted-path>/);
  }
});

test('TK-152: Windows 盘符路径与既有口径保持不变', () => {
  const msg = sanitizeErrorMessage('write failed at D:\\work\\math-lecture-panel\\data\\sidecar\\progress.json');
  assert.doesNotMatch(msg, /D:\\work/);
  assert.match(msg, /<redacted-path>/);
});

test('TK-152: 错误码与相对路径不被误脱敏', () => {
  for (const msg of [
    'failed: store/config-corrupt',
    'sidecar/invalid-entry 条目校验失败',
    'math-lecture/config-invalid: projectDir must be a non-empty string.',
    'sidecar revision conflict: expected 2, current 1',
    'built file missing for l3: lecture-paper/l3.html',
  ]) {
    assert.equal(sanitizeErrorMessage(msg), msg, `非绝对路径消息应原样保留：${msg}`);
  }
});

test('TK-152: mapStoreError 出口对 POSIX 任意根与 UNC 同样脱敏（消息与 details）', () => {
  const err = new Error('配置文件不可读：/opt/mlp/out/data/manifest.json');
  err.code = 'store/unreadable';
  err.path = '/opt/mlp/out/data/manifest.json';
  const mapped = mapStoreError(err, { kind: 'wrongbook' });
  assert.equal(mapped.code, 'store/unreadable');
  assert.doesNotMatch(mapped.message, /\/opt\//);
  assert.doesNotMatch(JSON.stringify(mapped.details), /\/opt\//);
  assert.match(mapped.message, /<redacted-path>/);
});
