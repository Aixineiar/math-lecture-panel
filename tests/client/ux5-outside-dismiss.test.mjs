/* UX-5：顶部工具条弹层「点弹窗外收不起来」的收敛修复（外部点击统一收起）。
 *
 * 症状（用户实测）：顶部「本讲例题 / 本讲错题 / 本篇标记」下拉打开后，点弹层外面不收起。
 * 根因（四条各能单独否决，旧实现只覆盖了一半）：
 *   ① 旧实现只听 mousedown，触屏/笔只有 pointerdown 时不触发；
 *   ② 旧监听挂在 document 捕获阶段，宿主若在中间层 stopPropagation 就收不到；
 *   ③ 面板被包进 shadow root 时 ev.target 被重定向，closest() 判不出「里面」；
 *   ④ Esc 与多弹层互斥各写各的，后开的弹层不关先开的。
 * 本文件两条腿取证：
 *   A 结构断言（client 单闭包里只剩一条关闭路径，不再有零散的 document.mousedown 判定）；
 *   B 行为断言（tk170 夹具真跑面板：开层 → 外部 pointerdown 收起、层内 pointerdown 不收起、
 *     Esc 收起、多弹层互斥、滚动容器内点击不误关）。
 * 红线：不新增桥消息、不动 __mlpTest 既有键（只增 bindOutsideDismiss / dismissHits / dismissStackSize）。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CLIENT_PATH } from './client-fixture.mjs';
import { createPanelFixture, walk } from './tk170-fixture.mjs';

/* 夹具只装了 window 桩；document 由各测试文件自备。这里给一份能登记/派发监听的桩，
 * 让 bindOutsideDismiss 挂上去的监听既可见又可触发（真实宿主里是同一个 document）。 */
const documentListeners = new Map();
if (typeof globalThis.document === 'undefined') {
  globalThis.document = {};
}
const docStub = globalThis.document;
function noop() {}
docStub.addEventListener = (type, fn) => {
  if (!documentListeners.has(type)) documentListeners.set(type, new Set());
  documentListeners.get(type).add(fn);
};
docStub.removeEventListener = (type, fn) => {
  const set = documentListeners.get(type);
  if (set) set.delete(fn);
};
if (typeof docStub.querySelector !== 'function') docStub.querySelector = () => null;
if (typeof docStub.createElement !== 'function') {
  docStub.createElement = () => ({ setAttribute: noop, appendChild: noop, style: {}, contentDocument: null });
}
if (!docStub.head) docStub.head = { appendChild: noop, removeChild: noop };
if (!docStub.body) docStub.body = { appendChild: noop };

const SRC = readFileSync(CLIENT_PATH, 'utf8');

function layers(tree) {
  return walk(tree).filter(
    (n) =>
      n &&
      n.props &&
      String(n.props.className || '')
        .split(/\s+/)
        .includes('mlp-lecpop'),
  );
}

/* 事件桩：path 里的节点只要 matches 命中就算「里面」，等价于真实 composedPath 上的匹配元素 */
function ev(path, extra) {
  const nodes = path.map((sel) => ({
    nodeType: 1,
    matches: (needle) =>
      sel
        .split(',')
        .map((s) => s.trim())
        .includes(needle),
  }));
  return Object.assign(
    {
      __mlpPath: nodes,
      target: { closest: () => null },
      preventDefault: noop,
      stopPropagation: noop,
    },
    extra || {},
  );
}

test('UX-5 A：关闭路径收敛成 bindOutsideDismiss（pointerdown 捕获 + composedPath）', () => {
  assert.match(SRC, /function bindOutsideDismiss\(/, '统一控制器在位');
  assert.match(
    SRC,
    /target\.addEventListener\('pointerdown', onDismissPointerDown, true\)/,
    'pointerdown 走捕获（不是 mousedown-only）',
  );
  assert.match(
    SRC,
    /target\.addEventListener\('mousedown', onDismissPointerDown, true\)/,
    'mousedown 作为老环境兜底同时保留',
  );
  assert.match(SRC, /composedPath\(\)/, '内外判定走 composedPath（跨 shadow boundary）');
  assert.match(SRC, /'\.mlp-lecp', '\.mlp-lecpop'/, '本讲下拉的边界选择器在控制器注册项里');
  assert.match(SRC, /addEventListener\('blur', onDismissWindowBlur\)/, '窗口失焦兜住「点进正文 iframe」那条真机路径');
  /* 旧的散装判定必须消失：源码里不再有「onDown + document.mousedown」那一段 */
  assert.doesNotMatch(SRC, /document\.addEventListener\('mousedown', onDown, true\)/, '旧的 mousedown 判定已移除');
  assert.match(SRC, /bindOutsideDismiss,\n/, '__mlpTest 接缝暴露控制器（只增）');
});

test('UX-5 B1：本讲例题弹层点外面收起、点层内不收起', async () => {
  const fixture = createPanelFixture();
  try {
    fixture.render();
    await fixture.settle(3);
    const trigger = fixture.buttonLabel('本讲例题');
    assert.ok(trigger, '工具条上有「本讲例题」按钮');
    fixture.click(trigger);
    await fixture.settle(2);
    assert.equal(layers(fixture.tree).length, 1, '弹层已打开');

    /* 层内 pointerdown：路径里有 .mlp-lecpop → 不收起 */
    fixture.window.dispatch('pointerdown', ev(['.mlp-lecpop', '.mlp-lecp-body', 'div']));
    fixture.render();
    assert.equal(layers(fixture.tree).length, 1, '点弹层里面不收起（含内部滚动区）');

    /* 层外 pointerdown：路径里既没有 .mlp-lecp 也没有 .mlp-lecpop → 收起 */
    fixture.window.dispatch('pointerdown', ev(['.mlp-sidebar', 'div']));
    fixture.render();
    assert.equal(layers(fixture.tree).length, 0, '点弹层外面收起');

    /* 只有 target.closest 的老事件形态（没有 composedPath）也要能收起 */
    fixture.click(fixture.buttonLabel('本讲例题'));
    await fixture.settle(2);
    assert.equal(layers(fixture.tree).length, 1, '再开一次');
    fixture.window.dispatch('mousedown', { target: { closest: () => null } });
    fixture.render();
    assert.equal(layers(fixture.tree).length, 0, '无 composedPath 时按 closest 判外部并收起');
  } finally {
    fixture.dispose();
  }
});

test('UX-5 B2：Esc 收起最上层弹层', async () => {
  const fixture = createPanelFixture();
  try {
    fixture.render();
    await fixture.settle(3);
    fixture.click(fixture.buttonLabel('本讲例题'));
    await fixture.settle(2);
    assert.equal(layers(fixture.tree).length, 1, '弹层已打开');
    fixture.window.dispatch('keydown', { key: 'Escape' });
    fixture.render();
    assert.equal(layers(fixture.tree).length, 0, 'Esc 收起弹层');
  } finally {
    fixture.dispose();
  }
});

test('UX-5 B3：多弹层互斥——后开的先把先开的收掉', () => {
  const fixture = createPanelFixture();
  try {
    const helpers = fixture.helpers;
    const bind = helpers.bindOutsideDismiss;
    assert.equal(typeof bind, 'function', '接缝上有 bindOutsideDismiss');
    const closed = [];
    const unbindA = bind({ within: ['.a'], onClose: () => closed.push('a') });
    assert.equal(helpers.dismissStackSize(), 1, '第一层已登记');
    const unbindB = bind({ within: ['.b'], onClose: () => closed.push('b') });
    assert.deepEqual(closed, ['a'], '后开的一层把先开的收掉');
    assert.equal(helpers.dismissStackSize(), 1, '同一时刻只留一层');
    unbindB();
    assert.equal(helpers.dismissStackSize(), 0, '注销后栈清空');
    /* 注销函数不触发 onClose（卸载不该改状态） */
    unbindA();
    assert.deepEqual(closed, ['a'], '已关闭的层再注销不重复回调');
  } finally {
    fixture.dispose();
  }
});

test('UX-5 B5：点进讲义正文 iframe 时面板收不到 pointerdown——窗口失焦同样收起', async () => {
  const fixture = createPanelFixture();
  try {
    fixture.render();
    await fixture.settle(3);
    fixture.click(fixture.buttonLabel('本讲例题'));
    await fixture.settle(2);
    assert.equal(layers(fixture.tree).length, 1, '弹层已打开');

    /* 真机路径：pointerdown 落在 srcdoc iframe 里，事件被子文档吃掉，面板窗口一条都收不到，
     * 只有 window 的 blur 会来（focus 进了 iframe）。 */
    fixture.window.dispatch('blur', { target: fixture.window });
    fixture.render();
    assert.equal(layers(fixture.tree).length, 0, '窗口失焦即收起（正文 iframe 抢焦点这条真机路径）');

    /* 没有弹层时失焦不该出错、也不该有状态变化 */
    fixture.window.dispatch('blur', { target: fixture.window });
    fixture.render();
    assert.equal(layers(fixture.tree).length, 0, '空栈失焦是空操作');
  } finally {
    fixture.dispose();
  }
});

test('UX-5 B4：dismissHits 判据——path 命中 / closest 兜底 / 无匹配', () => {
  const fixture = createPanelFixture();
  try {
    const hits = fixture.helpers.dismissHits;
    const within = ['.mlp-lecp', '.mlp-lecpop'];
    assert.equal(hits(within, ev(['span', '.mlp-lecpop'])), true, 'path 命中算里面');
    assert.equal(hits(within, ev(['.mlp-sidebar'])), false, 'path 不命中算外面');
    const closestOnly = (sel) => ({
      target: { closest: (needle) => (needle === sel ? {} : null) },
    });
    assert.equal(hits(within, closestOnly('.mlp-lecp')), true, 'closest 兜底认出里面');
    assert.equal(hits(within, closestOnly('#nowhere')), false, 'closest 兜底认出外面');
  } finally {
    fixture.dispose();
  }
});
