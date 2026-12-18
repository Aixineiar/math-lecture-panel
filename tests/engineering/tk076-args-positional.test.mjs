/* TK-76（D-#32）：src/shared/args.mjs positional 分支补覆盖。
 * 核验卡: REVIEW-VERIFY TK-76 —— positional 顺序保留、布尔/取值分支成立。
 * 口径: 纯函数单测，不落盘、不跑构建；布尔旗标与 --out 的既有覆盖见
 * tests/engineering/tk44-script-defaults.test.mjs:39-47 与 tests/verify/tk103-batch-args.test.mjs:34-39。
 *
 * 卡面示例 `parseArgs(['a','--dual','b'])` 写「顺序保留且 dual:true」，与 args.mjs 头注释
 * 明示的「`--flag value`（value 不以 `--` 开头）→ 取值」语义冲突：实测该入参得
 * `{positional:['a'], dual:'b'}`（b 被 --dual 吞为取值）。本任务不改生产代码，故用例按
 * 现行语义断言，另以 `['a','b','--dual']` 覆盖「位置参数保序 + 布尔 true」的卡面意图。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseArgs } from '../../src/shared/args.mjs';

test('TK-76: 单个位置参数进 positional，多个保持命令行顺序', () => {
  assert.deepEqual(parseArgs(['file.html']), { positional: ['file.html'] });
  assert.deepEqual(parseArgs(['a.html', 'b.html']), { positional: ['a.html', 'b.html'] });
});

test('TK-76: 位置参数保序，尾部布尔旗标不吞位置参数', () => {
  const args = parseArgs(['a', 'b', '--dual']);
  assert.deepEqual(args.positional, ['a', 'b'], '位置参数顺序保留');
  assert.equal(args.dual, true, '--dual 位于尾端为布尔 true');
});

test('TK-76: 旗标夹在位置参数中间时按「--flag value」取值语义，不产生伪位置参数', () => {
  const args = parseArgs(['a', '--dual', 'b']);
  assert.deepEqual(args.positional, ['a'], 'b 被 --dual 作为取值吞掉，不进 positional');
  assert.equal(args.dual, 'b', 'args.mjs 头注释：value 不以 -- 开头即取值');
});

test('TK-76: 取值分支与布尔分支，取值后位置参数续接', () => {
  assert.equal(parseArgs(['--content', 'src/content/l3']).content, 'src/content/l3');
  assert.equal(parseArgs(['--dual']).dual, true);
  const mixed = parseArgs(['first.html', '--out', 'out/x', 'second.html', '--flag']);
  assert.deepEqual(mixed.positional, ['first.html', 'second.html']);
  assert.equal(mixed.out, 'out/x');
  assert.equal(mixed.flag, true);
});

test('TK-76: 取值旗标后紧跟另一旗标时走布尔分支，不误吞', () => {
  const args = parseArgs(['--out', 'out/x', '--dual']);
  assert.equal(args.out, 'out/x');
  assert.equal(args.dual, true);
});
