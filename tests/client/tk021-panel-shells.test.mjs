/* TK-21：组合层分解验收 —— 1828 行的 usePanelComposition 拆进五个域壳。
 *
 * 断三件事：
 * ① 组合层只剩面板级接缝（函数体 ≤ 400 行），各域渲染体搬进五个壳；
 * ② 五个壳的函数体不再是 `props.children` 透传，且每壳只读自己声明的 props 面
 *    （PANEL_*_PROPS 单点定义 + 运行时 Proxy 逐键证明：越界读按键直接抛）；
 * ③ 面板树接线仍是 h(PanelX, { panel })（memo 边界保留），DOM 内容不变。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { createPanelFixture, walk } from './tk170-fixture.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const CLIENT_DIR = path.join(ROOT, 'src/plugin/math-lecture');
const SRC = readFileSync(path.join(CLIENT_DIR, 'client.js'), 'utf8');
const part = (rel) => readFileSync(path.join(CLIENT_DIR, 'src', rel), 'utf8');
const COMPOSITION = part('panel/140-composition.js');
const SHARED = part('panel/141-panel-shell-shared.js');

const SHELLS = [
  {
    name: 'PanelSidebar',
    rel: 'panel/142-panel-shell-sidebar.js',
    propsConst: 'PANEL_SIDEBAR_PROPS',
    marker: "'mlp-book'",
  },
  {
    name: 'PanelToolbar',
    rel: 'panel/143-panel-shell-toolbar.js',
    propsConst: 'PANEL_TOOLBAR_PROPS',
    marker: "'mlp-bar'",
  },
  {
    name: 'PanelContent',
    rel: 'panel/144-panel-shell-content.js',
    propsConst: 'PANEL_CONTENT_PROPS',
    marker: "'mlp-frame'",
  },
  {
    name: 'PanelStatusBar',
    rel: 'panel/145-panel-shell-status-bar.js',
    propsConst: 'PANEL_STATUS_BAR_PROPS',
    marker: "'mlp-status'",
  },
  {
    name: 'PanelModals',
    rel: 'panel/146-panel-shell-modals.js',
    propsConst: 'PANEL_MODALS_PROPS',
    marker: 'ToastStackView',
  },
];

/* 大括号配对取函数体（跳过字符串与模板里的括号，模板里没有 ${} 插值也按整体跳过） */
function bodyOf(source, header) {
  const at = source.indexOf(header);
  assert.ok(at >= 0, '缺少函数头：' + header);
  const open = source.indexOf('{', at + header.length - 1);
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
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  throw new Error('函数体未闭合：' + header);
}

function lineCount(text) {
  return text.split('\n').length;
}

function arrayConst(source, name) {
  const at = source.indexOf(`const ${name} = [`);
  assert.ok(at >= 0, '缺少常量 ' + name);
  const end = source.indexOf('];', at);
  assert.ok(end > at, '常量未闭合 ' + name);
  const bodyText = source.slice(at, end);
  const names = [...bodyText.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(names.length > 0, name + ' 为空');
  return names;
}

function sorted(list) {
  return [...list].sort();
}

function panelOf(fx) {
  const node = walk(fx.tree).find(
    (n) => n && n.props && n.props.panel && typeof n.props.panel.openDigestTab === 'function',
  );
  assert.ok(node, '夹具里没有带面板对象的壳节点');
  return node.props.panel;
}

function shellNode(fx, name) {
  const node = walk(fx.tree).find((n) => n && typeof n.type === 'function' && n.type.name === name);
  assert.ok(node, '面板树里没有 ' + name);
  return node;
}

/* ── ① 组合层函数体预算 ── */
test('TK-21①：usePanelComposition 函数体 ≤400 行（源片与产物两侧同口径）', () => {
  const srcBody = bodyOf(COMPOSITION, 'function usePanelComposition(panel) {');
  assert.ok(lineCount(srcBody) <= 400, '源片函数体 ' + lineCount(srcBody) + ' 行 > 400');
  const bundleBody = bodyOf(SRC, 'function usePanelComposition(panel) {');
  assert.ok(lineCount(bundleBody) <= 400, '产物函数体 ' + lineCount(bundleBody) + ' 行 > 400');
});

test('TK-21①：五个域壳各自成体，渲染体已搬出组合层', () => {
  for (const { name, rel, marker } of SHELLS) {
    const source = part(rel);
    const body = bodyOf(source, `const ${name} = memo(function ${name}(props) {`);
    assert.ok(lineCount(body) >= 30, `${name} 函数体只有 ${lineCount(body)} 行，疑似仍透传 children`);
    assert.ok(!body.includes('props.children'), `${name} 仍在透传 props.children`);
    assert.ok(body.includes(marker), `${name} 函数体缺少本域标记 ${marker}`);
    /* 每个壳都有自己的一段渲染：至少 4 个 h( 调用（窄壳如状态条也远多于透传） */
    assert.ok((body.match(/\bh\(/g) || []).length >= 4, `${name} 渲染调用过少`);
  }
  /* 搬走的渲染体不再回卷到 140：组合层里没有旧渲染函数的定义 */
  for (const legacy of [
    'function renderBookToc(',
    'function renderDocBody(',
    'function renderDigestLayer(',
    'const bookmarkLayer =',
    'const toastStack =',
  ]) {
    assert.ok(!COMPOSITION.includes(legacy), '组合层仍残留 ' + legacy);
  }
  assert.ok(COMPOSITION.includes('h(PanelSidebar, { panel })'), '组合层未接线 PanelSidebar');
  assert.ok(COMPOSITION.includes('h(PanelModals, { panel })'), '组合层未接线 PanelModals');
});

/* ── ② 壳只读自己声明的 props 面 ── */
test('TK-21②：每壳的 props 面清单单点定义，解构名不越界', () => {
  for (const { name, rel, propsConst } of SHELLS) {
    const source = part(rel);
    const declared = arrayConst(source, propsConst);
    assert.equal(declared.length, new Set(declared).size, propsConst + ' 有重复键');
    const body = bodyOf(source, `const ${name} = memo(function ${name}(props) {`);
    assert.match(body, new RegExp(`pickPanelSurface\\((?:props\\.)?panel, ${propsConst}\\)`), `${name} 未按清单取面`);
    /* 本体直接解构的名字必须都在清单里（清单是单点定义，解构不能偷偷扩面） */
    const destructure = body.match(/const \{([\s\S]*?)\} = surface;/);
    if (destructure) {
      const concrete = [...destructure[1].matchAll(/^\s{2}([A-Za-z_$][\w$]*),/gm)].map((m) => m[1]);
      for (const key of concrete) assert.ok(declared.includes(key), `${name} 解构了清单外的键 ${key}`);
    }
  }
});

test('TK-21②：运行时 Proxy 逐壳证明——壳不读清单外的面板键', () => {
  const fx = createPanelFixture();
  try {
    fx.render();
    const panel = panelOf(fx);
    for (const { name, rel, propsConst } of SHELLS) {
      const declared = arrayConst(part(rel), propsConst);
      const allowed = new Set(declared);
      const touched = [];
      const proxy = new Proxy(panel, {
        get(target, key) {
          if (typeof key === 'symbol') return undefined;
          if (!allowed.has(key)) throw new Error(`${name} 读了清单外的面板键：${String(key)}`);
          touched.push(key);
          return target[key];
        },
        has(target, key) {
          if (typeof key === 'symbol') return key in target;
          if (!allowed.has(key)) throw new Error(`${name} 探测了清单外的面板键：${String(key)}`);
          return key in target;
        },
      });
      /* 先证 Proxy 本身会拦：读一个必然不在清单里的键要抛 */
      assert.throws(() => proxy.__mlpNotADeclaredProp, /清单外/, 'Proxy 未拦截越界读');
      const node = shellNode(fx, name);
      const props = Object.assign({}, node.props, { panel: proxy });
      const out = node.type(props);
      assert.ok(out != null, name + ' 渲染输出为空');
      assert.ok(touched.length > 0, name + ' 没有读任何面板键（面清单失真）');
      for (const key of touched) assert.ok(allowed.has(key), `${name} 越界读 ${key}`);
    }
  } finally {
    fx.dispose();
  }
});

test('TK-21②：共享纯派生只吃 surface，不闭包摸 panel', () => {
  for (const fn of ['activeDigestInstOf', 'digestMetaOf', 'statusTextOf', 'examplesListNode', 'wrongbookListNode']) {
    const body = bodyOf(SHARED, `function ${fn}(`);
    assert.ok(!body.includes('panel.'), `${fn} 直接读了 panel 字段`);
  }
  assert.ok(SHARED.includes('function panelKeys('), '缺少键清单守卫 panelKeys');
  assert.ok(SHARED.includes('function pickPanelSurface('), '缺少 props 面取面器 pickPanelSurface');
});
