/* TK-56（D1-#9）：compose-css 无消费导出清理。
 * 覆盖发现: D1-#9 / BEQUAL-#6。核验卡: REVIEW-VERIFY TK-56（清理无消费导出；
 * writeAll CLI 内部消费保留；防回归：构建产物不变）。
 * 要点: PACKS / compose / composeDual 仅模块内部使用，去掉导出；checkAll 被
 * build.mjs 与 verify 脚本消费，保留导出；writeAll 为 CLI main 内部调用，保留。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as css from '../../src/template/styles/compose-css.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const src = readFileSync(path.join(ROOT, 'src/template/styles/compose-css.mjs'), 'utf8');

test('TK-56：对外导出仅 checkAll 与 writeAll', () => {
  assert.deepEqual(Object.keys(css).sort(), ['checkAll', 'writeAll'].sort());
  assert.equal(typeof css.checkAll, 'function');
  assert.equal(typeof css.writeAll, 'function');
});

test('TK-56：PACKS/compose/composeDual 保留内部定义但不再导出', () => {
  /* TK-169 S6⑫：PACKS 改由 subject 描述符派生（styles.packs），仍为模块内部定义不导出。 */
  assert.match(src, /const PACKS =/, 'PACKS 内部定义保留（派生形态）；');
  assert.match(src, /function compose\(/, 'compose 内部定义保留');
  assert.match(src, /function composeDual\(/, 'composeDual 内部定义保留');
  assert.doesNotMatch(src, /export const PACKS/);
  assert.doesNotMatch(src, /export function compose\(/);
  assert.doesNotMatch(src, /export function composeDual\(/);
});

test('TK-56：checkAll 仍是可调用的同步校验入口', () => {
  const problems = css.checkAll();
  assert.ok(Array.isArray(problems), '返回问题数组');
});
