import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRIDGE_CONTRACT } from '../../src/shared/bridge-contract.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const bridge = read('src/template/runtime/mlp-bridge.js');
const core = read('src/template/runtime/reading-core.js');
const schema = JSON.parse(read('schema/bridge-protocol.schema.json'));

test('task-18: 旧14消息逐字保留，隔离所需消息只增', () => {
  assert.deepEqual(
    BRIDGE_CONTRACT.messages.slice(0, 14).map((m) => m.type),
    [
      'ready',
      'theme-sync',
      'pack-sync',
      'search',
      'mark',
      'jump',
      'reply',
      'progress',
      'wrongbook-add',
      'mark-add',
      'mark-remove',
      'pack-changed',
      'select',
      'viewport',
    ],
  );
  assert.deepEqual(BRIDGE_CONTRACT.messages.slice(14), [
    { type: 'host-tokens', dir: 'to-frame', payload: ['tokens'], capability: 'hostTokens' },
    {
      type: 'selection',
      dir: 'to-panel',
      payload: ['blockId', 'quote', 'prefix', 'suffix', 'anchor?'],
      capability: 'selection',
    },
    { type: 'frame', dir: 'to-frame', payload: ['action', 'html?', 'scrollRatio?'], capability: 'frame' },
    { type: 'digest-open', dir: 'to-panel', payload: ['lecture', 'blockId', 'anchor'], capability: 'digest' },
    { type: 'panel-event', dir: 'to-panel', payload: ['name'], capability: 'panelEvents' },
  ]);
  assert.equal(schema.$id, 'math-lecture-panel/bridge-protocol/1.0.0');
  assert.equal(schema.properties.version.const, 1);
  assert.deepEqual(
    schema.properties.type.enum,
    BRIDGE_CONTRACT.messages.map((m) => m.type),
  );
});

test('task-18: host-tokens 有真实面板发送与 reading-core 消费，不再读父页', () => {
  assert.match(bridge, /case 'host-tokens':/);
  assert.match(bridge, /syncHostTokens\(p\.tokens\)/);
  assert.match(core, /function syncHostTokens\(tokens\)/);
  assert.doesNotMatch(core, /window\.parent\.getComputedStyle|window\.parent\.document/);
  assert.match(core, /style\.setProperty\(/);
});

function withCore(fn) {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const written = {};
  const attrs = {};
  const root = {
    style: {
      setProperty(name, value) {
        written[name] = value;
      },
    },
    setAttribute(name, value) {
      attrs[name] = String(value);
    },
    getAttribute(name) {
      return attrs[name] || null;
    },
    hasAttribute(name) {
      return Object.hasOwn(attrs, name);
    },
    removeAttribute(name) {
      delete attrs[name];
    },
  };
  const document_ = {
    readyState: 'loading',
    documentElement: root,
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ setAttribute() {}, style: {} }),
    body: { hasAttribute: () => false },
  };
  const win = {
    document: document_,
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    scrollY: 0,
    innerHeight: 0,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    requestAnimationFrame: (fn) => {
      fn();
      return 1;
    },
  };
  win.parent = new Proxy(
    {},
    {
      get() {
        throw new Error('parent access forbidden');
      },
    },
  );
  win.window = win;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('theme/pack storage access forbidden');
    },
  });
  globalThis.window = win;
  globalThis.document = document_;
  try {
    // eslint-disable-next-line no-new-func
    new Function(core)();
    fn(win.MLP.core, { attrs, written });
  } finally {
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
    else delete globalThis.localStorage;
  }
}

test('task-18: 主题/pack/宿主令牌仅应用桥数据，localStorage 与父页零访问', () => {
  withCore((api, state) => {
    api.applyDark(true);
    api.applyDark(false);
    api.applyPack('host', { persist: true });
    api.syncHostTokens({
      '--dsw-alias-bg-base': ' rgb(18, 18, 20) ',
      '--dsw-alias-label-primary': 'rgb(240, 240, 242)',
      '--dsw-alias-empty': '   ',
    });
    assert.equal(state.attrs['data-mlp-theme'], 'light');
    assert.equal(state.attrs['data-mlp-pack'], 'host');
    assert.equal(state.written['--dsw-alias-bg-base'], 'rgb(18, 18, 20)');
    assert.equal(state.written['--dsw-alias-label-primary'], 'rgb(240, 240, 242)');
    assert.equal(Object.hasOwn(state.written, '--dsw-alias-empty'), false);
  });
});
