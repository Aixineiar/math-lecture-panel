/* TK-183（D160 取「补面板入口」）：桥 mark{action:'clear'} 的面板发送点。
 *
 * 权威：REVIEW-TASKS TK-183（三选一：补入口 / 删契约 / 标内部 API）＋D160（取补面板入口，
 * 桥 19 冻结 extend-only 不可删）＋REVIEW-VERIFY TK-183（人工核对桥契约与面板发送点）。
 *
 * 断言面：
 *   ① 桥侧 clear 分支仍在（mlp-bridge.js 的 clearMarks 与 action==='clear' 分派）——冻结面零改；
 *   ② 桥中央表 mark 消息载荷逐字未变（action 是既有键，19 消息零新增）；
 *   ③ 面板存在 mark{action:'clear'} 的发送点，且只清本篇（sidecar 过滤按 activeKey）；
 *   ④ 入口挂在标记列表上（MarksList 收到 onClearMarks），文案写明「本篇」；
 *   ⑤ 无标记时不动 sidecar（不白写 revision）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { BRIDGE_CONTRACT, payloadParts } from '../../src/shared/bridge-contract.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const BRIDGE_JS = read('src/template/runtime/mlp-bridge.js');
const LEARNING_SRC = read('src/plugin/math-lecture/src/panel/120-learning-state.js');
const LEARNING_VIEW = read('src/plugin/math-lecture/src/views/90-learning.js');
/* TK-21：标记列表的接线点随渲染体搬进侧栏壳（142），根侧不再有 renderMarks */
const SIDEBAR_SHELL = read('src/plugin/math-lecture/src/panel/142-panel-shell-sidebar.js');
const CLIENT_BUNDLE = read('src/plugin/math-lecture/client.js');

test('TK-183① 桥侧 clear 分支在位且行为不变（冻结面零改）', () => {
  assert.match(BRIDGE_JS, /function clearMarks\(\)/, 'clearMarks 实现仍在');
  assert.match(
    BRIDGE_JS,
    /else if \(p\.action === 'clear'\) result = \{ ok: true, applied: clearMarks\(\) \}/,
    'mark 消息的 clear 分派逐字未变',
  );
  assert.match(BRIDGE_JS, /mark\.mlp-mark/g, 'clearMarks 按 mark.mlp-mark 选择器拆高亮');
});

test('TK-183② 桥中央表 mark 消息载荷逐字未变（19 消息零新增）', () => {
  const mark = BRIDGE_CONTRACT.messages.find((message) => message.type === 'mark');
  assert.ok(mark, 'mark 消息在中央表里');
  assert.deepEqual([...mark.payload], ['action', 'mark?', 'markId?'], '载荷键逐字：clear 走 action 的既有取值');
  assert.equal(mark.capability, 'mark');
  assert.deepEqual(payloadParts(mark), { required: ['action'], optional: ['mark', 'markId'] });
  assert.equal(BRIDGE_CONTRACT.messages.length, 19, '桥 19 消息零新增');
  assert.equal(
    BRIDGE_CONTRACT.messages.some((message) => message.type === 'mark-clear' || message.type === 'clear'),
    false,
    '不新增桥消息（clear 复用 mark 的 action 载荷）',
  );
});

test('TK-183③ 面板发送点：clearMarks 发 mark{action:"clear"}，sidecar 只清本篇', () => {
  const start = LEARNING_SRC.indexOf('const clearMarks = useCallback');
  assert.ok(start >= 0, '面板存在 clearMarks 入口');
  const end = LEARNING_SRC.indexOf('}, [markEntries, markDocFor, bridgeFor, loadMarks, pushToast]);', start);
  assert.ok(end > start, 'clearMarks 的函数体可定位');
  const body = LEARNING_SRC.slice(start, end);

  assert.match(
    body,
    /request\('mark', \{ action: 'clear' \}, 1500\)/,
    '发送 mark{action:"clear"}（桥冻结载荷的既有取值）',
  );
  assert.match(body, /item\.lecture !== key/, 'sidecar 过滤按当前讲次，只清本篇');
  assert.match(body, /stateRef\.current\.activeKey/, '讲次取活动页签的 key');
  assert.match(body, /markDocFor\(key\)/, '桥目标按讲次路由（与 deleteMark 同一口径）');
  assert.match(body, /undoRef\.current = \{ kind: 'mark'/, '清空后登记撤销条目（复用既有 undoRef 栈）');
  assert.match(body, /loadMarks\(\)/, '清空后刷新列表');
  /* 无标记时不写 sidecar：scoped.length 判空在 patchSidecar 之前。 */
  const guardAt = body.indexOf('if (!key || !scoped.length)');
  const patchAt = body.indexOf("api.patchSidecar('marks'");
  assert.ok(guardAt >= 0 && patchAt > guardAt, '空集守卫在写 sidecar 之前（不白写 revision）');
});

test('TK-183④ 入口挂在标记列表上，文案写明「本篇」', () => {
  /* MarksList 接 onClearMarks，标题行尾部给按钮。 */
  const viewStart = LEARNING_VIEW.indexOf('const MarksList = memo(function MarksList(props)');
  const viewEnd = LEARNING_VIEW.indexOf('/* ── 进度域', viewStart);
  assert.ok(viewStart >= 0 && viewEnd > viewStart, 'MarksList 组件可定位');
  const view = LEARNING_VIEW.slice(viewStart, viewEnd);
  assert.match(view, /const onClearMarks = props\.onClearMarks/, 'MarksList 从 props 取清空回调');
  assert.match(view, /typeof onClearMarks === 'function'/, '回调缺席时不渲染按钮（回退面干净）');
  assert.match(view, /'清空本篇'/, '按钮文案写明范围是「本篇」');
  assert.match(view, /'aria-label': '清空本篇标记'/, '按钮有无障碍名称');
  assert.match(view, /onClick: \(\) => onClearMarks\(\)/, '点击调回调');

  /* 根侧接线：标记列表（侧栏壳的 renderMarks）传 onClearMarks。 */
  assert.match(SIDEBAR_SHELL, /onClearMarks: clearMarks/, 'renderMarks 把 clearMarks 传给列表');
  /* TK-21 后根侧不再有一张全量解构表：clearMarks 由 learning 域经键清单挂进 panel，
   * 侧栏壳的 props 面登记它——两处清单就是「根侧拿得到」的现行判据。 */
  assert.match(LEARNING_SRC, /^\s+'clearMarks',$/m, 'learning 域键清单含 clearMarks');
  assert.match(SIDEBAR_SHELL, /^\s+'clearMarks',$/m, '侧栏壳 props 面登记 clearMarks');

  /* 学习域导出 clearMarks（与 deleteMark 同一张返回值表）。 */
  assert.match(LEARNING_SRC, /^\s+clearMarks,$/m, 'usePanelLearning 的返回值含 clearMarks');
});

test('TK-183⑤ 构建产物含发送点（client.js 由源片确定性拼接）', () => {
  assert.match(CLIENT_BUNDLE, /action: 'clear'/, '产物里能看到 clear 发送点');
  assert.match(CLIENT_BUNDLE, /清空本篇/, '产物里能看到入口文案');
  /* 桥脚本由构建期投影进闭包，clear 分支随之进产物。 */
  assert.match(CLIENT_BUNDLE, /clearMarks/, '产物里的桥脚本仍带 clearMarks');
});

test('TK-183⑥ 整批撤销：清空 N 条后撤销整批写回，旧单条形态继续可用', () => {
  /* clearMarks 撤销记录承载整批被清条目（不再只存 scoped[0]）。 */
  assert.match(
    LEARNING_SRC,
    /undoRef\.current = \{ kind: 'mark', entries: scoped\.slice\(\) \}/,
    '清空撤销记录用 entries 整批承载',
  );
  /* 撤销分支识别批量形态：逐条归一化后整批写回 sidecar 并重放高亮。 */
  const undoStart = LEARNING_SRC.indexOf('const undoDeleteEntry = useCallback');
  const undoEnd = LEARNING_SRC.indexOf('const deleteBookmark = useCallback', undoStart);
  const undoBody = LEARNING_SRC.slice(undoStart, undoEnd);
  assert.match(undoBody, /const batch = cached && Array\.isArray\(cached\.entries\)/, '撤销读取批量 entries 形态');
  /* W5/S-30：撤销实际走 activeBatch（pinnedBatch 优先，其次 cached 批量）；仍要求逐条归一化。 */
  assert.match(
    undoBody,
    /cleaned\.map\(\(item\) => normalizeRestoredEntry|activeBatch\s*\.map\(\(item\) => normalizeRestoredEntry|batch\s*\.map\(\(item\) => normalizeRestoredEntry/,
    '批量条目逐条归一化',
  );
  assert.match(undoBody, /cleaned\.forEach\(replayMarkEntry\)/, '批量条目逐条重放高亮');
  assert.match(undoBody, /cached && cached\.entry/, '旧单条 entry 形态分支保留');
  /* 批量撤销动作不带过期闭包实参，以 undoRef 缓存为权威来源。 */
  assert.match(LEARNING_SRC, /onAction: \(\) => undoDeleteEntry\('mark', undefined\)/, '清空撤销回调回退缓存整批记录');
});
