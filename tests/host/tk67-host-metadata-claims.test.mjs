/* 覆盖 TK-67（D3-#9 / D3-#24，含 be-dsh-13 覆盖桩）：host 元数据「另行交付」过时宣称五处更新。
 * 核验卡: REVIEW-VERIFY TK-67。锚点: host/locale/{zh,en}.json::meta.description、
 *       host/docs/DETAIL.zh.md(+EN)::限制、host/index.js 头注释。
 * 缺陷: Client UI 已随 @local/math-lecture-panel 交付，host 文档/注释/locale 仍宣称面板 UI 另行交付，
 *       读者据此误判插件可用状态或重复实现。
 *
 * TK-37（D12-#1）切换：断言对象从旧回滚包（src/plugin 下的 host 包）切到交付物 src/plugin/math-lecture。
 * 旧包口径（「Client UI 已交付（@local/math-lecture-panel），本 bundle 仅供数」——两包分立时代的
 * 说法）在单包双半的新包里已不成立：locale meta 改成「单包双半插件：Host 半…Client 半…」，
 * docs 改成「本包把 Host 供数半与 Client UI 半装在同一个插件包里」。故预期随之适配，
 * 被锁的性质不变——**五处元数据都不得再宣称面板 UI 另行交付 / 后续阶段交付 / 属 held 任务**，
 * 且必须写明 Host 与 Client 同包、预留功能仍标注暂缓。
 * 已知遗留（不改 src，仅记录，见交付清单「新发现」）：src/plugin/math-lecture/index.js 头注释
 * 仍逐字带着旧两包时代的「Client UI 已交付（@local/math-lecture-panel），本 bundle 仅供数」，
 * 对单包而言该表述已过时；本用例不对它做正向断言，避免把过时说法锁成预期。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PKG = path.join(ROOT, 'src/plugin/math-lecture');
const read = (rel) => fs.readFileSync(path.join(PKG, rel), 'utf8');
const zhLocale = JSON.parse(read('locale/zh.json'));
const enLocale = JSON.parse(read('locale/en.json'));
const zhDoc = read('docs/DETAIL.zh.md');
const enDoc = read('docs/DETAIL.md');
const indexSrc = read('index.js');
const header = indexSrc.slice(0, indexSrc.indexOf('import fs'));

test('TK-67: zh locale 描述改「单包双半：Host 半 + Client 半同包」，不再宣称另行交付', () => {
  const d = zhLocale.meta.description;
  assert.doesNotMatch(d, /另行交付/, '不得再宣称面板 UI 另行交付');
  assert.match(d, /单包双半/, '应写明单包双半');
  assert.match(d, /Host 半/, '应写明 Host 供数半');
  assert.match(d, /Client 半/, '应写明 Client UI 半同包');
  assert.match(d, /ctx\.remote\.mathLecture/, '应写明供数命名空间');
});

test('TK-67: en locale 描述与 zh 同口径', () => {
  const d = enLocale.meta.description;
  assert.doesNotMatch(d, /delivered separately/, '不得再宣称 delivered separately');
  assert.match(d, /Single-package plugin/, '应写明单包双半');
  assert.match(d, /Host half/, '应写明 Host 供数半');
  assert.match(d, /Client half/, '应写明 Client UI 半同包');
  assert.match(d, /ctx\.remote\.mathLecture/, '应写明供数命名空间');
});

test('TK-67: 两份 HDET 改同包口径，预留功能仍标注暂缓', () => {
  assert.doesNotMatch(zhDoc, /面板 Client UI[^。]*后续阶段交付/, 'zh 不得再宣称 Client UI 后续阶段交付');
  assert.match(zhDoc, /同一个插件包/, 'zh 应写明 Host 与 Client 装在同一个插件包里');
  assert.match(zhDoc, /Client UI 半/, 'zh 应写明 Client UI 半');
  assert.match(zhDoc, /AI 总结、编辑、拖拽、导出固化四个按钮为禁用态占位/, 'zh 预留功能应仍标注占位');
  assert.match(zhDoc, /编辑与拖拽逻辑未实现/, 'zh 预留功能应仍标注未实现');

  assert.doesNotMatch(enDoc, /Client UI[^.]*delivered in later phases/, 'en 不得再宣称 Client UI later phases');
  assert.match(enDoc, /carries the Host data half and the Client UI half in one plugin/, 'en 应写明两半同包');
  assert.match(
    enDoc,
    /AI summary, edit, drag, and export stay as disabled placeholders/,
    'en 预留功能应仍标注 placeholders',
  );
  assert.match(enDoc, /no edit or drag logic is implemented/, 'en 预留功能应仍标注未实现');
});

test('TK-67: index.js 头注释不再宣称 Client UI 属 held 任务 / 另行交付', () => {
  assert.doesNotMatch(header, /held 任务/, '头注释不得再宣称 Client 视觉 UI 属 held 任务');
  assert.doesNotMatch(header, /另行交付/, '头注释不得再宣称面板 UI 另行交付');
  assert.match(header, /ctx\.remote\.mathLecture/, '头注释写明供数命名空间');
});

test('TK-67: 五处宣称覆盖齐全（locale×2 + HDET×2 + 头注释）', () => {
  const stale = [
    ['locale/zh.json', /另行交付/.test(zhLocale.meta.description)],
    ['locale/en.json', /delivered separately/.test(enLocale.meta.description)],
    ['docs/DETAIL.zh.md', /后续阶段交付/.test(zhDoc)],
    ['docs/DETAIL.md', /delivered in later phases/.test(enDoc)],
    ['index.js', /held 任务/.test(header)],
  ].filter(([, hit]) => hit);
  assert.deepEqual(stale, [], `过时宣称应全部更新，残留：${JSON.stringify(stale)}`);
});
