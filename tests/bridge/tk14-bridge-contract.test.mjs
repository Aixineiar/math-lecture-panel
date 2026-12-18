/* TK-14 [D3-#2] 桥消息/能力中央表与 schema 同源登记核对。
 * 权威单一来源：src/shared/bridge-contract.mjs（Node ESM）；桥脚本 mlp-bridge.js 由构建期
 * 注入中央表 JSON（占位符 __MLP_BRIDGE_CONTRACT_JSON__），client 监听侧读 iframe 挂载的
 * window.__MLP_BRIDGE_CONTRACT__。本文件核对：中央表 ↔ schema 枚举/方向/载荷/能力逐项一致，
 * 漂移即失败；并静态核对桥脚本无第二份硬编码枚举、跳过清单与共享常量一致（TK-64）。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRIDGE_CONTRACT, bridgeCapabilities, payloadParts } from '../../src/shared/bridge-contract.mjs';
import { PLAINTEXT_SKIP_SELECTOR } from '../../src/shared/constants.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const bridgeSrc = fs.readFileSync(path.join(ROOT, 'src/template/runtime/mlp-bridge.js'), 'utf8');
const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema/bridge-protocol.schema.json'), 'utf8'));
const bridgeMd = fs.readFileSync(path.join(ROOT, 'schema/bridge-protocol.md'), 'utf8');

/* TK-84：md 消息表 ↔ 中央表机检口径。md 只读（不改 md、不改 verify.mjs 的 checkBridgeContract——
 * 它只比 contract↔schema、不读 md），故断言落本测试侧并纳入 npm test。
 *   ① md 消息表类型集合 == 中央表 19 种（集合相等，不写「逐条一致」）；
 *   ② md「方向」列与中央表 dir 三值映射一致。 */
const MD_DIR_TEXT = {
  'to-frame': '面板 → iframe',
  'to-panel': 'iframe → 面板',
  bidirectional: '双向',
};

/* 解析 md「消息类型」小节的表格数据行：锚定 `| type | 方向 |` 表头，读到第一个非表格行止。
 * 只取前两列（type / 方向），载荷与应答列不参与本组断言。 */
function mdMessageRows() {
  const lines = bridgeMd.split(/\r?\n/);
  const head = lines.findIndex((l) => /^\|\s*type\s*\|\s*方向\s*\|/.test(l));
  assert.ok(head >= 0, 'md 应有 type / 方向 表头行');
  const rows = [];
  for (let i = head + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim().startsWith('|')) break;
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim());
    if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue; /* 表头分隔行 */
    rows.push({ type: cells[0].replace(/^`|`$/g, ''), dir: cells[1] });
  }
  return rows;
}

function branchOf(type) {
  return schema.allOf.find((b) => b.if.properties.type.const === type);
}

test('TK-14: 中央表登记 channel/version/messages，供 client 监听侧同源读取', () => {
  assert.equal(BRIDGE_CONTRACT.channel, 'mlp-bridge');
  assert.equal(BRIDGE_CONTRACT.version, 1);
  assert.ok(Array.isArray(BRIDGE_CONTRACT.messages));
  assert.ok(BRIDGE_CONTRACT.messages.length >= 10);
});

test('TK-14: 中央表消息类型与 schema type 枚举集合一致（无第二份消息枚举）', () => {
  const contractTypes = BRIDGE_CONTRACT.messages.map((m) => m.type).sort();
  const schemaTypes = [...schema.properties.type.enum].sort();
  assert.deepEqual(contractTypes, schemaTypes);
});

test('TK-14: 能力标志与 schema capabilities 枚举同源，pack 已补登', () => {
  const capSchema = branchOf('ready').then.properties.payload.properties.capabilities.items.enum;
  const capContract = bridgeCapabilities().sort();
  assert.deepEqual([...capSchema].sort(), capContract);
  assert.ok(capContract.includes('pack'), 'capabilities 应含 pack');
});

test('TK-14: pack-sync / pack-changed 双向消息与 ready.pack 已入 schema 契约', () => {
  for (const t of ['pack-sync', 'pack-changed']) {
    const branch = branchOf(t);
    assert.ok(branch, `schema 应登记 ${t} 分支`);
    assert.deepEqual(branch.then.properties.payload.required, ['pack']);
  }
  const readyProps = branchOf('ready').then.properties.payload.properties;
  assert.ok(readyProps.pack, 'ready 载荷应声明可选 pack');
  assert.equal(readyProps.pack.type, 'string');

  const packSync = BRIDGE_CONTRACT.messages.find((m) => m.type === 'pack-sync');
  const packChanged = BRIDGE_CONTRACT.messages.find((m) => m.type === 'pack-changed');
  assert.equal(packSync.dir, 'to-frame');
  assert.equal(packChanged.dir, 'to-panel');
  assert.deepEqual(packSync.payload, ['pack']);
  assert.deepEqual(packChanged.payload, ['pack']);
});

test('TK-14: 中央表每条登记方向/载荷/能力标志三要素', () => {
  for (const m of BRIDGE_CONTRACT.messages) {
    assert.ok(['to-frame', 'to-panel', 'bidirectional'].includes(m.dir), `${m.type} 方向合法`);
    assert.ok(Array.isArray(m.payload), `${m.type} 载荷键为数组`);
    assert.ok(m.capability === null || typeof m.capability === 'string', `${m.type} 能力标志合法`);
  }
});

test('TK-14: 桥侧 ready 上报的 capabilities 取自中央表（无硬编码第二份能力表）', () => {
  assert.match(bridgeSrc, /capabilities:\s*CAPABILITIES/);
  assert.doesNotMatch(bridgeSrc, /capabilities:\s*\[/);
  assert.match(bridgeSrc, /__MLP_BRIDGE_CONTRACT_JSON__/, '中央表由构建期注入占位符');
});

test('TK-14: 载荷必需/可选键与 schema 分支逐项一致（门禁口径与 verify/checkBridgeContract 相同）', () => {
  for (const m of BRIDGE_CONTRACT.messages) {
    const branch = branchOf(m.type);
    assert.ok(branch, `schema 应登记 ${m.type} 分支`);
    const payload = branch.then.properties.payload;
    const { required, optional } = payloadParts(m);
    assert.deepEqual([...(payload.required || [])].sort(), [...required].sort(), `${m.type} 必需键`);
    assert.deepEqual(
      Object.keys(payload.properties || {}).sort(),
      [...required, ...optional].sort(),
      `${m.type} 属性键`,
    );
  }
});

test('TK-14 补充: reply 应答载荷声明可选 pack（pack-sync 回带），与中央表同源', () => {
  const replyBranch = branchOf('reply');
  const replyProps = replyBranch.then.properties.payload.properties;
  assert.ok(replyProps.pack, 'reply 载荷应声明可选 pack');
  assert.equal(replyProps.pack.type, 'string');
  assert.ok(!replyBranch.then.properties.payload.required.includes('pack'), 'pack 为可选字段');

  const reply = BRIDGE_CONTRACT.messages.find((m) => m.type === 'reply');
  assert.ok(reply.payload.includes('pack?'), '中央表 reply 载荷应登记 pack?');

  /* 镜像 schema additionalProperties:false 的校验态：reply {ok,pack} 通过；夹带未声明字段拒绝。 */
  const allowed = Object.keys(replyProps);
  const unknown = (payload) => Object.keys(payload).filter((k) => !allowed.includes(k));
  assert.deepEqual(unknown({ ok: true, pack: 'host' }), []);
  assert.ok(unknown({ ok: true, hacked: 1 }).includes('hacked'));
});

test('TK-81: ready 载荷不再携带旧字段 lectureKey（bridge/contract/schema 同源移除）', () => {
  const ready = BRIDGE_CONTRACT.messages.find((m) => m.type === 'ready');
  assert.ok(!ready.payload.includes('lectureKey'), '中央表 ready 载荷不应登记 lectureKey');

  const readyBranch = branchOf('ready');
  const readyProps = readyBranch.then.properties.payload.properties;
  assert.ok(!('lectureKey' in readyProps), 'schema ready 载荷不应声明 lectureKey');
  assert.ok(!readyBranch.then.properties.payload.required.includes('lectureKey'), 'lectureKey 不在 ready required');

  assert.doesNotMatch(bridgeSrc, /lectureKey/, '桥脚本 ready 载荷不应残留 lectureKey');
});

test('TK-64: 桥脚本纯文本跳过清单与共享 PLAINTEXT_SKIP_SELECTOR 一致', () => {
  assert.ok(bridgeSrc.includes(`'${PLAINTEXT_SKIP_SELECTOR}'`), '桥脚本跳过选择器应镜像共享常量');
});

test('TK-84: md 消息表类型集合与中央表 19 种集合相等（集合相等口径，不写逐条一致）', () => {
  const rows = mdMessageRows();
  const mdTypes = rows.map((r) => r.type);
  const contractTypes = BRIDGE_CONTRACT.messages.map((m) => m.type);

  assert.equal(new Set(mdTypes).size, mdTypes.length, 'md 消息表不应有重复类型行');
  assert.equal(new Set(contractTypes).size, contractTypes.length, '中央表不应有重复类型');
  assert.equal(mdTypes.length, 19, `md 消息表数据行应为 19 条（实得 ${mdTypes.length}）`);
  assert.equal(contractTypes.length, 19, `中央表应为 19 条（实得 ${contractTypes.length}）`);

  /* 集合相等：md 少了哪条 / 多了哪条都会在这里显式列出。 */
  const mdSet = new Set(mdTypes);
  const contractSet = new Set(contractTypes);
  const missing = [...contractSet].filter((t) => !mdSet.has(t));
  const extra = [...mdSet].filter((t) => !contractSet.has(t));
  assert.deepEqual(missing, [], `md 消息表漏登：${missing.join('、')}`);
  assert.deepEqual(extra, [], `md 消息表多登：${extra.join('、')}`);
  assert.deepEqual([...mdSet].sort(), [...contractSet].sort());
});

test('TK-84: md「方向」列与中央表 dir 三值映射一致', () => {
  const rows = mdMessageRows();
  const byType = new Map(rows.map((r) => [r.type, r.dir]));
  const allowedDirs = Object.values(MD_DIR_TEXT);

  for (const m of BRIDGE_CONTRACT.messages) {
    assert.ok(byType.has(m.type), `md 消息表应登记 ${m.type}`);
    assert.equal(byType.get(m.type), MD_DIR_TEXT[m.dir], `${m.type} 方向应与 dir=${m.dir} 对应`);
  }
  for (const { type, dir } of rows) {
    assert.ok(allowedDirs.includes(dir), `${type} 的方向写法应属三值之一（实得「${dir}」）`);
  }
  /* 三值映射本身不空转：中央表三条 dir 各有对应文案。 */
  for (const dir of ['to-frame', 'to-panel', 'bidirectional']) {
    assert.ok(allowedDirs.includes(MD_DIR_TEXT[dir]), `dir=${dir} 应有 md 文案`);
  }
});
