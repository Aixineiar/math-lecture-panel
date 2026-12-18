/* 覆盖 TK-28（D1-#2）自用导出降内部；棘轮形态照 tests/host/tk052-query-parse.test.mjs:1-16。
 * 核验卡: REVIEW-VERIFY TK-28（D-54 修订为 8→3 口径）。
 * 断言: 5 个只在定义文件内自用的符号不再是所在模块的导出（内部实现保留，同模块对外入口仍在）。
 * D-54 修订面: SUBSET_KEYS 保留导出（tests/engineering/tk046-merge-params.test.mjs:19/:99 真实消费），
 *   不在本棘轮名单；figKey / nxLectureLabel 待描述符 labels.figureRef / labels.lectureLabel 供值，
 *   本轮同样不动。两个 vendor 目标树各有一份 lib/assets.mjs，两者同改（D-54）；本用例锁主链。
 * 变异证明: 去 export 前本文件 5 条断言全红（见 03-deliverables/fix-exports-RESULTS.md 第 3 节）。 */
import test from 'node:test';
import assert from 'node:assert/strict';

import * as toolDefinitions from '../../src/math/tool-definitions.mjs';
import * as blockRender from '../../src/shared/block-render.mjs';
import * as nxRow from '../../src/shared/nx-row.mjs';
import * as assets from '../../src/plugin/math-lecture/lib/assets.mjs';
import * as hostIndex from '../../src/plugin/math-lecture/index.js';

const PRIVATE = [
  [toolDefinitions, 'toToolSchema', 'src/math/tool-definitions.mjs'],
  [blockRender, 'BLOCK_RENDERER_KEYS', 'src/shared/block-render.mjs'],
  [assets, 'VENDOR_STYLES_DIR', 'src/plugin/math-lecture/lib/assets.mjs'],
  [hostIndex, 'renderCollectedDocument', 'src/plugin/math-lecture/index.js'],
  [nxRow, 'nxPath', 'src/shared/nx-row.mjs'],
];

test('TK-28: 5 个仅自用符号不再是所在模块的导出（D-54：SUBSET_KEYS 保留导出）', () => {
  const stillExported = PRIVATE.filter(([mod, name]) => Object.prototype.hasOwnProperty.call(mod, name)).map(
    ([, name, file]) => `${file} 仍导出 ${name}`,
  );
  assert.deepEqual(stillExported, [], `仍可从模块命名空间取到的自用符号：${stillExported.join('；')}`);
});

test('TK-28: 同模块既有对外入口保留（去 export 未误删内部实现）', () => {
  assert.equal(typeof toolDefinitions.buildToolSchemas, 'function');
  assert.equal(typeof toolDefinitions.resolveToolAction, 'function');
  assert.equal(typeof toolDefinitions.TOOL_GROUP_STATS, 'object');
  /* D-54: SUBSET_KEYS 必须仍是导出（tk046 的集合一致性断言依赖它） */
  assert.equal(Object.prototype.hasOwnProperty.call(toolDefinitions, 'SUBSET_KEYS'), true);
  assert.equal(typeof blockRender.renderMappedBlock, 'function');
  assert.equal(typeof blockRender.loadChrome, 'function');
  assert.equal(typeof nxRow.nxRow, 'function');
  assert.equal(typeof nxRow.nxTagLectureOf, 'function');
  assert.equal(typeof assets.missingDigestAssets, 'function');
  assert.equal(typeof assets.assertDigestAssets, 'function');
  assert.equal(typeof hostIndex.renderDigestDocument, 'function');
});
