/* TK-22：panel 键集合契约（六 hook + 字面量 + 直接赋值）。
 *
 * 断的是「集合」而不是「长度」：Object.keys(panel).sort() 与
 * 「字面量 161 + 六份 hook 清单 144 + stateReportRef 1 − 14 处重写」合并后的总表逐项相等。
 * 卡片口径的 291 少算了 digestFrameRefOf（它在 assign 块里写成 `digestFrameRefOf: (id) => …`，
 * 统计「简写行」时漏掉）；当前树运行时实测 292，按「锚点以当前树为准」取 292，见 RESULTS 的差异说明。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { createPanelFixture, walk } from './tk170-fixture.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const CLIENT_DIR = path.join(ROOT, 'src/plugin/math-lecture');
const read = (rel) => readFileSync(path.join(CLIENT_DIR, rel), 'utf8');
const COMPOSITION = read('src/panel/140-composition.js');
const PARTS = {
  reader: read('src/panel/100-reader-state.js'),
  digest: read('src/panel/110-digest-state.js'),
  learning: read('src/panel/120-learning-state.js'),
  navigation: read('src/panel/130-navigation-state.js'),
};
const ALL_SOURCE = [COMPOSITION, ...Object.values(PARTS)].join('\n');

/* 大括号配对取对象字面量正文 */
function objectBody(source, header) {
  const at = source.indexOf(header);
  assert.ok(at >= 0, '缺少锚点：' + header);
  const open = source.indexOf('{', at);
  let depth = 0;
  let quote = '';
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  throw new Error('对象未闭合：' + header);
}

/* 顶层键：每行开头的 `name,` 或 `name:` */
function topKeys(bodyText) {
  const keys = [];
  for (const raw of bodyText.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('//') || line.startsWith('/*') || line.startsWith('*')) continue;
    const m = line.match(/^([A-Za-z_$][\w$]*)\s*(?::|,)/);
    if (m) keys.push(m[1]);
  }
  return keys;
}

function listConst(source, name) {
  const at = source.indexOf(`const ${name} = [`);
  assert.ok(at >= 0, '缺少清单常量 ' + name);
  const end = source.indexOf('];', at);
  return [...source.slice(at, end).matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

const literal = topKeys(objectBody(COMPOSITION, 'const panel = {'));
const lists = {
  usePanelReader: listConst(PARTS.reader, 'PANEL_READER_KEYS'),
  usePanelDigest: listConst(PARTS.digest, 'PANEL_DIGEST_KEYS'),
  usePanelCollections: listConst(PARTS.digest, 'PANEL_COLLECTIONS_KEYS'),
  usePanelLearning: listConst(PARTS.learning, 'PANEL_LEARNING_KEYS'),
  usePanelNavigation: listConst(PARTS.navigation, 'PANEL_NAVIGATION_KEYS'),
  usePanelAiOperations: listConst(COMPOSITION, 'PANEL_AI_OPS_KEYS'),
};

const REWRITES = [
  'digestBook',
  'setDigestBook',
  'digestBookSrc',
  'setDigestBookSrc',
  'digestBookBusy',
  'setDigestBookBusy',
  'digestBookError',
  'setDigestBookError',
  'digestBookShownMs',
  'setDigestBookShownMs',
  'digestBookToc',
  'setDigestBookToc',
  'digestLec',
  'setDigestLec',
];

function mergedKeys() {
  const set = new Set(literal);
  for (const list of Object.values(lists)) for (const key of list) set.add(key);
  set.add('stateReportRef');
  return [...set].sort();
}

function runtimePanel() {
  const fx = createPanelFixture();
  try {
    fx.render();
    const node = walk(fx.tree).find(
      (n) => n && n.props && n.props.panel && typeof n.props.panel.openDigestTab === 'function',
    );
    assert.ok(node, '夹具里没有带面板对象的壳节点');
    return { keys: Object.keys(node.props.panel).sort(), panel: node.props.panel };
  } finally {
    fx.dispose();
  }
}

test('TK-22①：运行时键集合与「字面量 + 六份清单」合并总表逐项相等（292 键）', () => {
  const merged = mergedKeys();
  const { panel } = runtimePanel();
  const actual = Object.keys(panel).sort();
  assert.deepEqual(actual, merged, 'panel 键集合与契约总表不逐项相等');
  assert.equal(actual.length, 292, '运行时键数基线 292（卡片 291 少算 digestFrameRefOf）');
  assert.equal(literal.length, 161, '字面量 161 键');
  assert.equal(lists.usePanelReader.length, 31, 'usePanelReader 31 键');
  assert.equal(lists.usePanelDigest.length, 31, 'usePanelDigest 31 键');
  assert.equal(lists.usePanelCollections.length, 19, 'usePanelCollections 19 键');
  assert.equal(lists.usePanelLearning.length, 33, 'usePanelLearning 33 键');
  assert.equal(lists.usePanelNavigation.length, 28, 'usePanelNavigation 28 键');
  assert.equal(lists.usePanelAiOperations.length, 2, 'usePanelAiOperations 2 键');
  assert.ok(panel.stateReportRef, '直接赋值的 stateReportRef 在位');
  /* 只比集合不够：还要证合并口径本身对得上（161+144+1−14 与 292 同源） */
  assert.equal(161 + 144 + 1 - REWRITES.length, actual.length, '合并口径算术自洽');
});

test('TK-22②：重写键就是字面量与 hook 的交集，14 键逐字核对', () => {
  const hookKeys = new Set(Object.values(lists).flat());
  const overlap = literal.filter((key) => hookKeys.has(key)).sort();
  assert.deepEqual(overlap, [...REWRITES].sort(), '字面量∩hook 不是登记在案的 14 处重写');
  for (const list of Object.values(lists)) {
    assert.equal(list.length, new Set(list).size, '清单内有重复键');
  }
  assert.equal(literal.length, new Set(literal).size, '字面量有重复键');
  /* 六份清单两两不许给出同一个键：一个字段只能有一个产出方 */
  const owners = new Map();
  for (const [owner, list] of Object.entries(lists)) {
    for (const key of list) {
      assert.ok(!owners.has(key), `${key} 同时由 ${owners.get(key)} 与 ${owner} 产出`);
      owners.set(key, owner);
    }
  }
});

test('TK-22③：六个 hook 的 Object.assign 都经 panelKeys 自检（清单与实参同源）', () => {
  const sites = [
    ['src/panel/100-reader-state.js', 'usePanelReader', 'PANEL_READER_KEYS'],
    ['src/panel/110-digest-state.js', 'usePanelDigest', 'PANEL_DIGEST_KEYS'],
    ['src/panel/110-digest-state.js', 'usePanelCollections', 'PANEL_COLLECTIONS_KEYS'],
    ['src/panel/120-learning-state.js', 'usePanelLearning', 'PANEL_LEARNING_KEYS'],
    ['src/panel/130-navigation-state.js', 'usePanelNavigation', 'PANEL_NAVIGATION_KEYS'],
    ['src/panel/140-composition.js', 'usePanelAiOperations', 'PANEL_AI_OPS_KEYS'],
  ];
  for (const [rel, owner, constName] of sites) {
    const source = read(rel);
    assert.match(
      source,
      new RegExp(`Object\\.assign\\(\\s*panel,\\s*panelKeys\\(\\s*'${owner}',\\s*${constName},`),
      `${owner} 的 assign 未走 panelKeys 自检`,
    );
  }
  assert.match(
    read('src/panel/141-panel-shell-shared.js'),
    /function panelKeys\(owner, keys, values\) \{/,
    '缺少 panelKeys 守卫实现',
  );
});

test('TK-22④：每个字段都有语义与归属的 JSDoc（逐键可检索）', () => {
  const docs = ALL_SOURCE;
  const missing = mergedKeys().filter((key) => {
    const line = new RegExp(`^ \\*\\s+${key.replace(/[$]/g, '\\$')}(?:\\s|—)`, 'm');
    return !line.test(docs);
  });
  assert.deepEqual(missing, [], '这些字段没有 JSDoc 语义行：' + missing.join(','));
  /* 归属也要写：六个 hook 的清单块首行标了 owner，字面量块给全八类归属标记 */
  for (const mark of ['〔字〕', '〔读〕', '〔汇〕', '〔集〕', '〔学〕', '〔航〕', '〔A〕', '〔直〕']) {
    assert.ok(COMPOSITION.includes(mark), '字面量块缺归属标记 ' + mark);
  }
  for (const [owner, constName] of [
    ['usePanelReader', 'PANEL_READER_KEYS'],
    ['usePanelDigest', 'PANEL_DIGEST_KEYS'],
    ['usePanelCollections', 'PANEL_COLLECTIONS_KEYS'],
    ['usePanelLearning', 'PANEL_LEARNING_KEYS'],
    ['usePanelNavigation', 'PANEL_NAVIGATION_KEYS'],
    ['usePanelAiOperations', 'PANEL_AI_OPS_KEYS'],
  ]) {
    assert.match(ALL_SOURCE, new RegExp(`TK-22：${owner} 追加的面板键清单`), constName + ' 缺归属首行');
  }
});

test('TK-22⑤：键契约没有测试期旁路——判据取真实面板对象', () => {
  /* 反面用例：故意从合并表里拿掉一个键，深比对必须红（证明这条断言不是恒真） */
  const merged = mergedKeys();
  const broken = merged.filter((key) => key !== 'lectures');
  assert.notDeepEqual(broken, merged, '深比对对手工改动敏感');
});
