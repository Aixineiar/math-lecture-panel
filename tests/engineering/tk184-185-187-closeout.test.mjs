/* TK-184 / TK-185 / TK-187（批次6 三张「只收口确认」卡）：零改确认的静态取证。
 *
 * 三卡的共同点是不新增代码动作，只把「现状已符合处置口径」这件事钉成可复跑的断言：
 *   TK-184（D160 / PX-2=a）readBlock 保留描述符不接线：注册表条目在、面板方法表含
 *          catalog.block 的 wire（rpcName=readBlock），但 createApi 不暴露、全文件无调用。
 *   TK-185（D160 / D6-#5）能力门控：hasCapability 有定义**且有消费点**（TK-57 已接线），
 *          原「定义后无调用点」的判断不成立。
 *   TK-187（D160）跨讲义全文搜索：随 NX-03 闭合（searchFulltext 挂面板表尾、query.unified
 *          的 fulltext 分支复用其函数体），本卡只复验收口确认零漂移。
 * 只读源码，不写盘、不读 data/。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ALL_MATH_LECTURE_OPERATION_SPECS,
  PANEL_APPENDED_ALIASES,
  panelRemoteMethods,
} from '../../src/math/operations.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const CLIENT_BUNDLE = read('src/plugin/math-lecture/client.js');
const CLIENT_PARTS = [
  'contract/10-panel-contract.js',
  'core/20-reading-core.js',
  'panel/100-reader-state.js',
  'panel/120-learning-state.js',
  'panel/130-navigation-state.js',
  'panel/140-composition.js',
  'transport/40-bridge-rpc.js',
  'views/90-learning.js',
  'views/95-search-reader.js',
].map((part) => read(`src/plugin/math-lecture/src/${part}`));
const HOST_SRC = read('src/plugin/math-lecture/index.js');

/* ─────────────── TK-184：readBlock 保留描述符不接线 ─────────────── */

test('TK-184① readBlock 的注册表条目与面板 wire 面仍在（PX-2=a 保留描述符）', () => {
  const block = ALL_MATH_LECTURE_OPERATION_SPECS.find((op) => op.name === 'catalog.block');
  assert.ok(block, 'catalog.block 条目在注册表里');
  assert.equal(block.rpcName, 'readBlock', 'rpcName 逐字（13 冻结别名）');
  assert.deepEqual([...block.parameters], ['key', 'blockId'], '参数名逐字');
  assert.equal(block.client, true, '条目可挂面板（client!==false）');

  /* 面板方法表：readBlock 在前缀 12 项内（§4.2 冻结面），位置与参数逐字。 */
  const methods = panelRemoteMethods();
  const index = methods.findIndex(([name]) => name === 'readBlock');
  assert.ok(index >= 0 && index < 12, 'readBlock 在前缀 12 项内');
  assert.deepEqual(methods[index][1], ['key', 'blockId']);
  assert.deepEqual(
    methods.slice(0, 12).map(([name]) => name),
    [
      'listLectures',
      'readLecture',
      'readLectureFile',
      'readBlock',
      'query',
      'listExamples',
      'wrongbookSummary',
      'readSidecar',
      'writeSidecar',
      'recognizeFolder',
      'renderDigest',
      'renderDigestChunk',
    ],
    '前缀 12 项逐字（顺序即注册表序）',
  );
});

test('TK-184② 不接线：面板 createApi 不暴露 readBlock，全文件无调用点', () => {
  for (const [index, source] of CLIENT_PARTS.entries()) {
    assert.doesNotMatch(
      source,
      /\bapi\.readBlock\s*\(/,
      `源片 ${index} 不得调用 readBlock（PX-2=a：保留描述符不接线）`,
    );
  }
  /* createApi 的暴露名单不含 readBlock（名单按 REMOTE_METHODS 生成，readBlock 在表里但
   * 面板侧从未取用；这里断的是「没有显式别名/快捷方法」）。 */
  assert.doesNotMatch(CLIENT_BUNDLE, /\breadBlock\s*:\s*\(/, '产物里没有 readBlock 的快捷方法');
  /* 处置归属写在方法表注释里（tk120 已锁，这里复验同一处不漂移）。 */
  assert.match(CLIENT_BUNDLE, /TK-184/, '处置归属（TK-184 / 6a）写在方法表注释里');
});

/* ─────────────── TK-185：能力门控已接线（D6-#5 原判不成立） ─────────────── */

test('TK-185① hasCapability 有定义且有消费点（TK-57 已接线）', () => {
  const readerState = read('src/plugin/math-lecture/src/panel/100-reader-state.js');
  assert.match(readerState, /const hasCapability = useCallback\(/, 'hasCapability 定义在 reader 域');

  /* 消费点：至少四处（搜索 / 跳转 / 标记 / 按钮门控），且分布在不同域。 */
  const consumers = [
    ['panel/130-navigation-state.js', /hasCapability\('search'\)/],
    ['panel/120-learning-state.js', /hasCapability\('mark'\)/],
    ['panel/100-reader-state.js', /hasCapability\('jump'/],
    ['panel/140-composition.js', /panel\(\)\.hasCapability\(/],
  ];
  for (const [part, pattern] of consumers) {
    const source = read(`src/plugin/math-lecture/src/${part}`);
    assert.match(source, pattern, `${part} 有 hasCapability 的消费点`);
  }

  /* 能力清单来源单一：ready.capabilities，不回读 iframe 挂载表。 */
  assert.match(readerState, /capabilities: Array\.isArray\(payload\.capabilities\)/, '能力清单取 ready.capabilities');
  assert.doesNotMatch(readerState, /__MLP_BRIDGE_CONTRACT__\.capabilities/, '不读 iframe 挂载表的能力清单');

  /* 门控语义：声明了能力就按清单过滤；未声明（空清单）时放行（旧正文不声明也不误挡）。 */
  assert.match(readerState, /return !list\.length \|\| list\.indexOf\(cap\) >= 0;/, '空清单放行、有清单按清单过滤');
});

/* ─────────────── TK-187：全文搜索随 NX-03 闭合 ─────────────── */

test('TK-187① searchFulltext 挂面板表尾（PX-1=a），query.unified 的 fulltext 分支复用其函数体', () => {
  assert.deepEqual([...PANEL_APPENDED_ALIASES], ['searchFulltext'], '末挂清单只有 searchFulltext');
  const methods = panelRemoteMethods();
  /* D159 收口态：方法面全量 64/64 归零（前缀 12 逐字 + NX host 八条 + phase2/3 追加 +
   * 末挂 searchFulltext 在表尾）；ST-57 3d 并入六条后 64→70，末挂位次不动。
   * 差集门禁在 tk120 / nx03，本处只断末挂位次与 wire 逐字。 */
  assert.equal(methods.length, 70, '方法面全量 70（D159 归零态 + ST-57 3d 六条）');
  assert.equal(methods.at(-1)[0], 'searchFulltext', 'searchFulltext 在表尾（NX-03 第四步）');
  assert.deepEqual(methods.at(-1)[1], ['text', 'filter'], 'wire 参数逐字');

  /* 别名条目自身保持 client:false（13 别名逐字冻结）。 */
  const alias = ALL_MATH_LECTURE_OPERATION_SPECS.find((op) => op.rpcName === 'searchFulltext');
  assert.equal(alias.client, false, '别名条目 client:false 不动');

  /* query.unified 的 fulltext 分支复用 searchFulltext 的函数体（不另写一份检索）。 */
  assert.match(HOST_SRC, /searchFulltext\(service\.store/, 'unified 的 fulltext 分支直调 searchFulltext');
  const hostQuery = read('src/plugin/math-lecture/lib/query.mjs');
  assert.match(hostQuery, /export function searchFulltext\(/, 'searchFulltext 的实现仍在 query.mjs');
});

test('TK-187② 面板消费面零漂移：查询 UI 走统一查询，篇内搜索走桥 search', () => {
  /* 跨讲检索走 query.unified（NX-05 结果面），不再各自直调 searchFulltext。 */
  const nav = read('src/plugin/math-lecture/src/panel/130-navigation-state.js');
  assert.match(nav, /api\.call\('queryUnified'/, '跨讲检索走 queryUnified');
  /* 篇内搜索仍走桥 search 消息（未改动）。 */
  assert.match(nav, /request\('search'/, '篇内搜索仍走桥 search');
});
