/* task-8 回归：工具条「收起」按钮必须真的能收起/展开（tk170 夹具真实执行组件体与 onClick）。
 * 根因：PanelSidebar / PanelToolbar 从 surface 解构时漏了 toggleBar（PANEL_*_PROPS 清单里有它），
 * 点击收起按钮时裸 toggleBar(name) 抛 ReferenceError；PanelToolbar 的收起与窄条展开都走裸 toggleBar，
 * 因此正文栏收起/展开都失效。本文件断言：点击后状态切换、LS bars 落盘（true=收起）、按钮 aria-expanded、
 * 窄条展开入口的可访问名与点击恢复；LS 预置四条全收起时逐个展开的完整链路。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPanelFixture, walk } from './tk170-fixture.mjs';

const BARS_LS = 'mlp.panel.bars';
const DOC_TABS = 'mlp.panel.doc-tabs';
const ONE_TAB = JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] });
const ALL_OPEN = { query: false, tabs: false, reader: false, status: false };
const ALL_COLLAPSED = { query: true, tabs: true, reader: true, status: true };

function buttonsByLabel(fx, label) {
  return walk(fx.tree).filter((n) => n && n.type === 'button' && n.props && n.props['aria-label'] === label);
}

function buttonByLabel(fx, label) {
  return buttonsByLabel(fx, label)[0] || null;
}

function requireButton(fx, label) {
  const node = buttonByLabel(fx, label);
  if (!node) {
    const labels = walk(fx.tree)
      .filter((n) => n && n.type === 'button' && n.props && n.props['aria-label'])
      .map((n) => String(n.props['aria-label']));
    assert.fail('找不到按钮 aria-label=' + label + '；现有按钮：' + labels.join(' | '));
  }
  return node;
}

function barsOf(fx) {
  return JSON.parse(fx.storage.getItem(BARS_LS) || 'null');
}

function panelOf(fx) {
  const node = walk(fx.tree).find(
    (n) => n && n.props && n.props.panel && typeof n.props.panel.openDigestTab === 'function',
  );
  assert.ok(node, '夹具里没有带 panel 的壳节点');
  return node.props.panel;
}

function hasClass(fx, cls) {
  return walk(fx.tree).some(
    (n) => n && n.props && typeof n.props.className === 'string' && n.props.className.split(/\s+/).includes(cls),
  );
}

function hasInputLabel(fx, label) {
  return walk(fx.tree).some((n) => n && n.type === 'input' && n.props && n.props['aria-label'] === label);
}

test('task-8：点「收起检索与识别工具条」真的收起（不再 ReferenceError）；窄条「展开检索与识别」aria 正确且可恢复', async (t) => {
  const fx = createPanelFixture({ storage: { [DOC_TABS]: ONE_TAB } });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const collapse = requireButton(fx, '收起检索与识别工具条');
  assert.equal(collapse.props['aria-expanded'], true, '展开态收起按钮 aria-expanded=true');
  assert.equal(collapse.props.type, 'button', '收起按钮是原生 button');
  assert.ok(hasClass(fx, 'mlp-book-head'), '前置：检索与识别工具条在位');
  assert.ok(hasInputLabel(fx, '检索关键词'), '前置：检索输入框在位');
  assert.ok(hasInputLabel(fx, '讲义原始文件夹'), '前置：识别目录输入框在位');
  assert.deepEqual(panelOf(fx).bars, ALL_OPEN, '前置：四条工具条都展开');

  fx.click(collapse); /* 修复前这里抛 ReferenceError: toggleBar is not defined */

  assert.equal(buttonByLabel(fx, '收起检索与识别工具条'), null, '收起后原按钮随工具条一起消失');
  assert.equal(hasClass(fx, 'mlp-book-head'), false, '检索与识别工具条已从树上消失');
  assert.equal(hasInputLabel(fx, '检索关键词'), false, '检索输入框已隐藏');
  assert.equal(hasInputLabel(fx, '讲义原始文件夹'), false, '识别目录输入框已隐藏');
  assert.ok(hasClass(fx, 'mlp-strip'), '收起后显示窄条');
  assert.deepEqual(
    barsOf(fx),
    { query: true, tabs: false, reader: false, status: false },
    'LS bars.query=true（true=收起）且其余三条不变',
  );
  assert.equal(panelOf(fx).bars.query, true, '面板状态 bars.query=true');

  const expand = requireButton(fx, '展开检索与识别');
  assert.equal(expand.props.type, 'button', '展开入口是原生 button');
  assert.equal(expand.props['aria-expanded'], false, '收起态展开入口 aria-expanded=false');
  assert.ok(hasClass(fx, 'mlp-strip-btn'), '窄条展开入口样式类仍在');

  fx.click(expand);
  const restored = requireButton(fx, '收起检索与识别工具条');
  assert.equal(restored.props['aria-expanded'], true, '展开后收起按钮 aria-expanded 回到 true');
  assert.ok(hasInputLabel(fx, '检索关键词'), '检索输入框恢复');
  assert.ok(hasInputLabel(fx, '讲义原始文件夹'), '识别目录输入框恢复');
  assert.equal(buttonByLabel(fx, '展开检索与识别'), null, '展开入口随窄条消失');
  assert.equal(hasClass(fx, 'mlp-strip'), false, '窄条消失');
  assert.deepEqual(barsOf(fx), ALL_OPEN, 'LS bars.query=false（恢复展开）');
  assert.equal(panelOf(fx).bars.query, false, '面板状态 bars.query=false');

  /* 再收一次：证明是可反复切换的状态链路，不是一次性的补丁 */
  fx.click(restored);
  assert.ok(buttonByLabel(fx, '展开检索与识别'), '再次点击收起仍然有效');
  assert.equal(barsOf(fx).query, true);
});

test('task-8：点「收起正文工具条」真的收起；窄条「展开正文工具条」可恢复，正文栏收起/展开两条路径都通', async (t) => {
  const fx = createPanelFixture({ storage: { [DOC_TABS]: ONE_TAB } });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const collapse = requireButton(fx, '收起正文工具条');
  assert.equal(collapse.props['aria-expanded'], true, '展开态收起按钮 aria-expanded=true');
  assert.ok(hasClass(fx, 'mlp-bar'), '前置：正文工具条（两行）在位');
  assert.ok(hasClass(fx, 'mlp-bar-row'), '前置：正文工具条行在位');

  fx.click(collapse); /* 修复前：PanelToolbar 里裸 toggleBar 未解构 → ReferenceError */

  assert.equal(buttonByLabel(fx, '收起正文工具条'), null, '收起后原按钮消失');
  assert.equal(hasClass(fx, 'mlp-bar'), false, '正文工具条两行已隐藏');
  assert.ok(hasClass(fx, 'mlp-strip'), '正文栏收起后显示窄条');
  assert.deepEqual(
    barsOf(fx),
    { query: false, tabs: false, reader: true, status: false },
    'LS bars.reader=true（true=收起）且其余三条不变',
  );
  assert.equal(panelOf(fx).bars.reader, true, '面板状态 bars.reader=true');

  const expand = requireButton(fx, '展开正文工具条');
  assert.equal(expand.props.type, 'button', '展开入口是原生 button');
  assert.equal(expand.props['aria-expanded'], false, '收起态展开入口 aria-expanded=false');

  fx.click(expand); /* 修复前：窄条展开按钮 onClick 里同样是裸 toggleBar → ReferenceError */
  const restored = requireButton(fx, '收起正文工具条');
  assert.equal(restored.props['aria-expanded'], true, '展开后收起按钮 aria-expanded 回到 true');
  assert.ok(hasClass(fx, 'mlp-bar'), '正文工具条两行恢复');
  assert.ok(hasClass(fx, 'mlp-bar-row'), '正文工具条行恢复');
  assert.equal(buttonByLabel(fx, '展开正文工具条'), null, '展开入口消失');
  assert.deepEqual(barsOf(fx), ALL_OPEN, 'LS bars.reader=false（恢复展开）');
  assert.equal(panelOf(fx).bars.reader, false, '面板状态 bars.reader=false');

  /* 恢复后再次收起：可反复切换 */
  fx.click(restored);
  assert.equal(hasClass(fx, 'mlp-bar'), false, '恢复后的收起按钮仍有效');
  assert.ok(buttonByLabel(fx, '展开正文工具条'), '再次收起后窄条入口回来');
  assert.equal(barsOf(fx).reader, true);
});

test('task-8：LS 预置四条工具条全收起时，四个窄条入口的可访问名/aria 正确，逐个真实点击全部恢复', async (t) => {
  const fx = createPanelFixture({
    storage: {
      [DOC_TABS]: ONE_TAB,
      [BARS_LS]: JSON.stringify(ALL_COLLAPSED),
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  /* 两个壳的入口 + 141 renderBarStrip 的入口都带 aria-label「展开…」且 aria-expanded=false */
  for (const label of ['展开检索与识别', '展开页签', '展开正文工具条', '展开状态栏']) {
    const node = requireButton(fx, label);
    assert.equal(node.props['aria-expanded'], false, label + ' aria-expanded=false');
    assert.ok(
      String(node.props.className || '')
        .split(/\s+/)
        .includes('mlp-strip-btn'),
      label + ' 是窄条按钮（mlp-strip-btn）',
    );
  }
  assert.equal(hasClass(fx, 'mlp-book-head'), false, '检索与识别工具条收起');
  assert.equal(hasClass(fx, 'mlp-tabs'), false, '页签工具条收起');
  assert.equal(hasClass(fx, 'mlp-bar'), false, '正文工具条收起');
  assert.equal(hasClass(fx, 'mlp-status'), false, '状态栏收起');
  assert.deepEqual(panelOf(fx).bars, ALL_COLLAPSED, '面板状态四条都折叠');

  fx.click(requireButton(fx, '展开页签'));
  assert.ok(hasClass(fx, 'mlp-tabs'), '页签工具条恢复');
  assert.equal(buttonByLabel(fx, '展开页签'), null, '页签展开入口消失');
  assert.equal(barsOf(fx).tabs, false, 'LS bars.tabs=false');

  fx.click(requireButton(fx, '展开状态栏'));
  assert.ok(hasClass(fx, 'mlp-status'), '状态栏恢复');
  assert.equal(buttonByLabel(fx, '展开状态栏'), null, '状态栏展开入口消失');
  assert.equal(barsOf(fx).status, false, 'LS bars.status=false');

  fx.click(requireButton(fx, '展开正文工具条'));
  assert.ok(hasClass(fx, 'mlp-bar'), '正文工具条恢复');
  assert.ok(buttonByLabel(fx, '收起正文工具条'), '正文栏收起按钮回来');
  assert.equal(buttonByLabel(fx, '展开正文工具条'), null, '正文栏展开入口消失');
  assert.equal(barsOf(fx).reader, false, 'LS bars.reader=false');

  fx.click(requireButton(fx, '展开检索与识别'));
  assert.ok(hasClass(fx, 'mlp-book-head'), '检索与识别工具条恢复');
  assert.ok(buttonByLabel(fx, '收起检索与识别工具条'), '检索与识别收起按钮回来');
  assert.equal(buttonByLabel(fx, '展开检索与识别'), null, '检索与识别展开入口消失');
  assert.deepEqual(barsOf(fx), ALL_OPEN, '四条全部恢复展开并落盘');

  /* 恢复后从展开态收起正文栏，证明两向后状态一致 */
  fx.click(requireButton(fx, '收起正文工具条'));
  assert.ok(buttonByLabel(fx, '展开正文工具条'), '恢复后收起仍有效');
  assert.equal(JSON.parse(fx.storage.getItem(BARS_LS)).reader, true);
});
