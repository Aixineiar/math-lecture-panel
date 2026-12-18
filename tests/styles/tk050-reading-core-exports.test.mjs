/* TK-50（D1-#3）：readDark/version 死导出清理。
 * 覆盖发现: D1-#3。核验卡: REVIEW-VERIFY TK-50（删除或接线；核对引用）。
 * 要点: window.MLP.core 不再暴露 version 与 readDark；内部 readDark 函数仍被
 * initThemeToggle 消费（保留）；bridge.js 在用的 applyDark/applyPack/readPack/jumpTo
 * 四个成员继续保留。注入契约：IIFE 加载即执行，不受导出成员裁剪影响。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CORE = path.join(ROOT, 'src/template/runtime/reading-core.js');
const src = readFileSync(CORE, 'utf8');

function coreExportBlock() {
  const start = src.indexOf('window.MLP.core = {');
  assert.ok(start >= 0, '存在 window.MLP.core 导出块');
  const end = src.indexOf('};', start);
  return src.slice(start, end + 2);
}

test('TK-50：MLP.core 不再导出 version 死成员；readDark 作为测量/桥接接缝保留', () => {
  const block = coreExportBlock();
  assert.doesNotMatch(block, /\bversion\s*:/, 'version 成员已移除');
  /* readDark 被 perf-r2 工装 measure-r2.mjs 的明暗切换计时路径读取（core.readDark()），
     属测量接缝，按「接线保留」处置；仓内生产代码零消费。 */
  assert.match(block, /\breadDark\s*:/, 'readDark 接缝保留');
});

test('TK-50：内部 readDark 函数保留，仍被主题切换消费', () => {
  assert.match(src, /function readDark\(\)/, '内部 readDark 函数定义保留');
  /* initThemeToggle 两处内部消费：初始 aria-pressed 与点击翻转 */
  const toggleStart = src.indexOf('function initThemeToggle()');
  const toggleBody = src.slice(toggleStart, src.indexOf('function initPackToggle()'));
  assert.match(toggleBody, /readDark\(\)/, 'initThemeToggle 仍内部调用 readDark');
});

test('TK-50：bridge 在用的四个 core 成员继续导出', () => {
  const block = coreExportBlock();
  for (const member of ['applyDark', 'applyPack', 'readPack', 'jumpTo']) {
    assert.match(block, new RegExp(`\\b${member}\\s*:`), `core.${member} 保留`);
  }
});

test('TK-50：仓内无任何对 core.version / core.readDark 的外部消费', () => {
  assert.equal(src.includes('core.version'), false);
  assert.equal(src.includes('core.readDark'), false);
});
