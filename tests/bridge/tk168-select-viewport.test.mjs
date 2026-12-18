import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRIDGE_CONTRACT } from '../../src/shared/bridge-contract.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const bridge = fs.readFileSync(path.join(ROOT, 'src/template/runtime/mlp-bridge.js'), 'utf8');
const clientBridge = fs.readFileSync(path.join(ROOT, 'src/plugin/math-lecture/src/transport/40-bridge-rpc.js'), 'utf8');
const reader = fs.readFileSync(path.join(ROOT, 'src/plugin/math-lecture/src/panel/100-reader-state.js'), 'utf8');
const aiPanel = fs.readFileSync(path.join(ROOT, 'src/plugin/math-lecture/src/panel/140-composition.js'), 'utf8');
const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema/bridge-protocol.schema.json'), 'utf8'));

test('TK-168/task-18: 旧12不变，select/viewport逐字，隔离消息只增', () => {
  assert.deepEqual(
    BRIDGE_CONTRACT.messages.slice(0, 12).map((m) => m.type),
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
    ],
  );
  assert.deepEqual(BRIDGE_CONTRACT.messages.slice(12, 14), [
    { type: 'select', dir: 'to-frame', payload: ['blockId', 'quote', 'prefix?', 'suffix?'], capability: 'select' },
    { type: 'viewport', dir: 'to-panel', payload: ['visibleBlocks', 'scrollRatio'], capability: 'viewport' },
  ]);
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
  assert.ok(schema.properties.type.enum.includes('select'));
  assert.ok(schema.properties.type.enum.includes('viewport'));
  for (const type of ['host-tokens', 'selection', 'frame', 'digest-open', 'panel-event']) {
    assert.ok(schema.properties.type.enum.includes(type));
  }
});

test('TK-168: select有面板发送与iframe真实Range消费，失败有应答', () => {
  assert.match(aiPanel, /request\('select'/);
  assert.match(bridge, /case 'select':/);
  assert.match(bridge, /function selectQuote\(/);
  assert.match(bridge, /createRange\(\)/);
  assert.match(bridge, /removeAllRanges\(\)/);
  assert.match(bridge, /addRange\(range\)/);
});

test('TK-168: viewport有iframe发送、面板消费和state.report状态上报', () => {
  assert.match(bridge, /post\('viewport'/);
  assert.match(bridge, /visibleBlocks/);
  assert.match(clientBridge, /viewport: \[\]/);
  assert.match(clientBridge, /onViewport\(fn\)/);
  assert.match(reader, /viewport\(docId, payload\)/);
  assert.match(aiPanel, /stateReport/);
  assert.match(aiPanel, /30000/);
});

test('TK-168: 不预加math-action/overlay空消息', () => {
  assert.ok(!BRIDGE_CONTRACT.messages.some((m) => m.type === 'math-action' || m.type === 'overlay'));
});
