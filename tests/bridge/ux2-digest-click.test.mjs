/* UX-2：题目汇总页「展开解析」连带跳转讲义页修复测试。
 *
 * 根因：桥在捕获阶段监听 document click，只要命中 [data-lecture][data-block] 就 preventDefault
 * 并 post('digest-open')；点 summary 展开答案时 target 在块内，于是边展开边跳讲义。
 * 修法：只认显式入口 [data-mlp-open]；summary/details/a/button/表单控件/[data-mlp-no-open]
 * 一律短路，不跳、不拦截默认行为。digest-open 载荷仍是 lecture/blockId/anchor 三字段。
 *
 * 手法：与 g4-bridge.test.mjs 同口径——把桥脚本放进最小 window/document 桩真跑，
 * 用支持 closest 的极简元素桩派发 click，断言实际 postMessage 与 preventDefault 调用。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRIDGE_CONTRACT } from '../../src/shared/bridge-contract.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BRIDGE_PATH = path.join(ROOT, 'src/template/runtime/mlp-bridge.js');
const bridgeSrc = fs.readFileSync(BRIDGE_PATH, 'utf8');

/* ── 极简元素桩：支持 closest（标签 + 属性选择器，含逗号并列） ── */
function matches(node, selector) {
  return selector.split(',').some((part) => {
    const attrs = [...part.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]);
    const tag = part.replace(/\[[^\]]+\]/g, '').trim();
    if (tag && node.tagName !== tag.toUpperCase()) return false;
    return attrs.every((a) => Object.prototype.hasOwnProperty.call(node.attrs, a));
  });
}

function el(tag, attrs, parent) {
  const node = {
    tagName: String(tag).toUpperCase(),
    attrs: attrs || {},
    parent: parent || null,
    children: [],
    offsetTop: 0,
    offsetParent: null,
    getBoundingClientRect() {
      return { top: 0, left: 0, bottom: 0, height: 0 };
    },
    closest(sel) {
      let n = node;
      while (n) {
        if (matches(n, sel)) return n;
        n = n.parent;
      }
      return null;
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
    },
  };
  if (parent) parent.children.push(node);
  return node;
}

/* 跑一份桥脚本，返回已注册的监听与已发送消息；blocks 供 jump 定位题块。 */
function runWorld(digestFlag, blocks = []) {
  const sent = [];
  const docListeners = new Map();
  const winListeners = new Map();
  const blockEls = blocks.map((b) => el('section', { 'data-block-id': b.id, id: b.id }));
  const main = el('main');
  main.querySelectorAll = (sel) => (sel === '[data-block-id]' ? blockEls : []);
  main.querySelector = (sel) => {
    const m = String(sel || '').match(/^\[data-block-id="([^"]+)"\]$/);
    return m ? blockEls.find((e) => e.attrs['data-block-id'] === m[1]) || null : null;
  };
  const doc = {
    readyState: 'complete',
    documentElement: el('html'),
    getElementById: (id) => blockEls.find((e) => e.attrs.id === id) || main,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => el('div'),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener() {},
  };
  const win = {
    parent: { postMessage: (msg) => sent.push(msg) },
    document: doc,
    __MLP__: { digest: digestFlag, blocks: [] },
    MLP: undefined,
    innerHeight: 800,
    scrollY: 0,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener() {},
    requestAnimationFrame: (fn) => {
      fn();
      return 1;
    },
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  };
  win.window = win;
  globalThis.window = win;
  globalThis.document = doc;
  const src = bridgeSrc.replace('__MLP_BRIDGE_CONTRACT_JSON__', JSON.stringify(BRIDGE_CONTRACT));
  // eslint-disable-next-line no-new-func
  new Function(src)();
  return { sent, docListeners, winListeners, win, blockEls };
}

function click(world, target) {
  const ev = {
    target,
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
  };
  for (const fn of world.docListeners.get('click') || []) fn(ev);
  return ev;
}

/* 按桥的消息口径向 iframe 侧发一条（source 必须是 window.parent，否则来源校验丢弃）。 */
function postMessage(world, type, payload, id) {
  const ev = {
    source: world.win.parent,
    data: { channel: 'mlp-bridge', version: 1, type, payload: payload || {}, id },
  };
  for (const fn of world.winListeners.get('message') || []) fn(ev);
  return ev;
}

const digestOpens = (world) => world.sent.filter((m) => m.type === 'digest-open');

test('UX-2 静态：digest-open 仍只带 lecture/blockId/anchor 三字段，消息名未新增未改名', () => {
  const contract = BRIDGE_CONTRACT.messages.find((m) => m.type === 'digest-open');
  assert.ok(contract, '中央表保留 digest-open 消息');
  assert.deepEqual(contract.payload, ['lecture', 'blockId', 'anchor'], '载荷三字段不变');
  assert.match(bridgeSrc, /post\('digest-open'/, '桥仍回报 digest-open');
  assert.match(bridgeSrc, /lecture: item\.getAttribute\('data-lecture'\)/, 'lecture 字段来自 data-lecture');
  assert.match(bridgeSrc, /blockId: item\.getAttribute\('data-block'\)/, 'blockId 字段来自 data-block');
  assert.match(bridgeSrc, /anchor: item\.getAttribute\('data-anchor'\)/, 'anchor 字段来自 data-anchor');
});

test('UX-2 静态：只认 [data-mlp-open] 显式入口；交互元素与免跳标记进短路清单', () => {
  assert.match(bridgeSrc, /closest\('\[data-mlp-open\]'\)/, '点击判定锚点为 [data-mlp-open]');
  assert.match(bridgeSrc, /INTERACTIVE_SELECTOR/, '短路清单抽成常量');
  for (const sel of [
    'summary',
    'details',
    'a',
    'button',
    'label',
    'input',
    'select',
    'textarea',
    '[data-mlp-no-open]',
  ]) {
    assert.match(bridgeSrc, new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `短路清单含 ${sel}`);
  }
  /* 旧逻辑：target.closest('[data-lecture][data-block]') 即跳；新逻辑该匹配只用于找入口所属块。 */
  assert.doesNotMatch(
    bridgeSrc,
    /var item = t\.closest\('\[data-lecture\]\[data-block\]'\)/,
    '不再拿原始 target 匹配块就跳',
  );
});

test('UX-2 行为：点 summary 展开答案不产生 digest-open，也不拦截默认行为', () => {
  const world = runWorld(true);
  const article = el('article', { 'data-lecture': 'l1', 'data-block': 'b1', 'data-anchor': 'ex-l1-1' });
  const details = el('details', {}, article);
  const summary = el('summary', {}, details);
  const ev = click(world, summary);
  assert.equal(digestOpens(world).length, 0, 'summary 点击不回跳讲义');
  assert.equal(ev.defaultPrevented, false, '未 preventDefault，details 正常展开');
});

test('UX-2 行为：点题干普通文字不产生 digest-open，不拦截', () => {
  const world = runWorld(true);
  const article = el('article', { 'data-lecture': 'l1', 'data-block': 'b1', 'data-anchor': 'ex-l1-1' });
  const stem = el('span', {}, article);
  const ev = click(world, stem);
  assert.equal(digestOpens(world).length, 0, '题干文字点击不回跳');
  assert.equal(ev.defaultPrevented, false, '未拦截默认行为');
});

test('UX-2 行为：点显式入口 [data-mlp-open] 产生一次 digest-open，载荷三字段正确', () => {
  const world = runWorld(true);
  const article = el('article', { 'data-lecture': 'l1', 'data-block': 'b1', 'data-anchor': 'ex-l1-1' });
  const opener = el('a', { 'data-mlp-open': '', href: '#digest-l1-b1' }, article);
  const ev = click(world, opener);
  const opens = digestOpens(world);
  assert.equal(opens.length, 1, '显式入口只触发一次回跳');
  assert.deepEqual(opens[0].payload, { lecture: 'l1', blockId: 'b1', anchor: 'ex-l1-1' }, '载荷三字段与块属性一致');
  assert.equal(ev.defaultPrevented, true, '入口点击拦截默认锚点行为，不发生页内跳转');
});

test('UX-2 行为：入口不在任何题目块内时不产生 digest-open', () => {
  const world = runWorld(true);
  const section = el('section', {});
  const opener = el('a', { 'data-mlp-open': '' }, section);
  click(world, opener);
  assert.equal(digestOpens(world).length, 0, '块外入口不回跳');
});

test('UX-2 行为：目录链接 <a> 在汇总页内不连带回跳讲义', () => {
  const world = runWorld(true);
  const section = el('section', { 'data-lecture': 'l1', 'data-block': 'b1', 'data-anchor': 'ex-l1-1' });
  const tocLink = el('a', { href: '#digest-lec-l1' }, section);
  click(world, tocLink);
  assert.equal(digestOpens(world).length, 0, 'TOC 链接走页内锚点，不触发 digest-open');
});

test('UX-2 行为：非汇总页（讲义正文）点击块内不产生 digest-open', () => {
  const world = runWorld(false);
  const article = el('article', { 'data-block-id': 'b1' });
  el('span', {}, article);
  click(world, article);
  assert.equal(digestOpens(world).length, 0, '正文页没有 digest-open 上报路径');
});

/* ── jump 消息 behavior 透传（契约 jump payload: blockId?/anchor?/behavior?） ── */

test('jump 行为：带 behavior:"auto" 时 core.jumpTo 第三参为 {behavior:"auto"}', () => {
  const world = runWorld(false, [{ id: 'b1' }]);
  const calls = [];
  world.win.MLP = { core: { jumpTo: (el, link, opts) => calls.push(opts) } };
  postMessage(world, 'jump', { blockId: 'b1', behavior: 'auto' }, 'r1');
  assert.equal(calls.length, 1, 'core.jumpTo 被调一次');
  assert.deepEqual(calls[0], { behavior: 'auto' }, 'behavior 原样透传给阅读核心');
  const reply = world.sent.find((m) => m.type === 'reply' && m.id === 'r1');
  assert.ok(reply, 'jump 回执在位');
  assert.equal(reply.payload.ok, true, '命中题块');
  assert.equal(reply.payload.found, true, 'found 形状不变');
  assert.equal(reply.payload.blockId, 'b1', '回执 blockId 形状不变');
});

test('jump 行为：不带 behavior 时第三参 behavior 为 undefined（缺省沿用核心现行行为）', () => {
  const world = runWorld(false, [{ id: 'b1' }]);
  const calls = [];
  world.win.MLP = { core: { jumpTo: (el, link, opts) => calls.push(opts) } };
  postMessage(world, 'jump', { blockId: 'b1' }, 'r2');
  assert.equal(calls.length, 1, 'core.jumpTo 被调一次');
  assert.equal(calls[0].behavior, undefined, '未传 behavior 时不注入默认值，由核心沿用现行行为');
});
