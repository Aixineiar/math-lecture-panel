/* 桥契约中央表（TK-14 权威单一来源）。
 *
 * 消息类型 / 方向 / 载荷键 / 能力标志只在本文件登记一处；schema/bridge-protocol.schema.json
 * 的枚举与载荷声明、桥脚本 ready.capabilities、client 监听侧均以此表为准。
 *
 * 跨运行时落点：桥脚本 mlp-bridge.js 运行在讲义 iframe（浏览器独立脚本，无模块加载器），
 * 不能直引本 Node ESM；构建期由 build.mjs 把本表 JSON 注入桥脚本占位符（生成式单源）。
 * verify/scripts/verify.mjs 与 tests/bridge 一致性门禁直接读本模块，与 schema 逐项比对，
 * 漂移即失败。client 侧由构建期投影同一张表并在桥收发中使用；不读 iframe 挂载的
 * window.__MLP_BRIDGE_CONTRACT__。
 *
 * 字段约定：
 *   type: 消息类型；dir: to-frame=面板→iframe，to-panel=iframe→面板，bidirectional=双向；
 *   payload: 载荷字段键（后缀 ? 表示可选）；capability: 对应 ready.capabilities 标志，无则 null。
 */

const BRIDGE_CHANNEL = 'mlp-bridge';
const BRIDGE_VERSION = 1;

export const BRIDGE_CONTRACT = {
  channel: BRIDGE_CHANNEL,
  version: BRIDGE_VERSION,
  messages: [
    {
      type: 'ready',
      dir: 'to-panel',
      payload: ['pack?', 'lectureNumber', 'title', 'blocks', 'capabilities'],
      capability: null,
    },
    { type: 'theme-sync', dir: 'to-frame', payload: ['theme'], capability: 'theme' },
    { type: 'pack-sync', dir: 'to-frame', payload: ['pack'], capability: 'pack' },
    { type: 'search', dir: 'to-frame', payload: ['query', 'caseSensitive?', 'limit?'], capability: 'search' },
    { type: 'mark', dir: 'to-frame', payload: ['action', 'mark?', 'markId?'], capability: 'mark' },
    { type: 'jump', dir: 'to-frame', payload: ['blockId?', 'anchor?', 'behavior?'], capability: 'jump' },
    {
      type: 'reply',
      dir: 'bidirectional',
      payload: ['ok', 'error?', 'hits?', 'total?', 'found?', 'blockId?', 'applied?', 'pack?'],
      capability: null,
    },
    { type: 'progress', dir: 'to-panel', payload: ['blockId', 'anchor', 'scrollRatio'], capability: 'progress' },
    { type: 'wrongbook-add', dir: 'to-panel', payload: ['blockId', 'label?', 'difficulty?'], capability: null },
    /* UX-8：mark-add 除 color/markId 外可附带当场序列化的选区（selection），
     * 右键那一刻的选区在 iframe 里只活到菜单收起，随点击一起带过来才不信竞态。属附加字段。 */
    { type: 'mark-add', dir: 'to-panel', payload: ['color?', 'markId?', 'selection?'], capability: null },
    { type: 'mark-remove', dir: 'to-panel', payload: ['markId'], capability: null },
    { type: 'pack-changed', dir: 'to-panel', payload: ['pack'], capability: null },
    {
      type: 'select',
      dir: 'to-frame',
      payload: ['blockId', 'quote', 'prefix?', 'suffix?'],
      capability: 'select',
    },
    {
      type: 'viewport',
      dir: 'to-panel',
      payload: ['visibleBlocks', 'scrollRatio'],
      capability: 'viewport',
    },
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
  ],
};

/* 中央表派生：能力标志清单（与 ready.capabilities 同源）。 */
export function bridgeCapabilities() {
  return BRIDGE_CONTRACT.messages.filter((m) => m.capability).map((m) => m.capability);
}

/* 载荷键拆必需/可选（去掉 `?` 后缀），供 schema 一致性门禁比对。 */
export function payloadParts(message) {
  const required = [];
  const optional = [];
  for (const key of message.payload) {
    if (key.endsWith('?')) optional.push(key.slice(0, -1));
    else required.push(key);
  }
  return { required, optional };
}
