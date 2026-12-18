/* W5 / D-28（S-04·U-07 客户端写盘闸）：进度只在真实用户滚动/跳转时写且等价去重。
 * 红前：桥启动/恢复的无条件 reportProgress 每打开一次都写 progress（仅 updatedAt 变），
 *       合成上报与旧桥无 origin 上报也会写，等价记录重复 bump revision/updatedAt。
 * 绿后：origin 仅 user/jump 可持久化；与载入基线或 lastWritten 等价（blockId/anchor/四舍五入
 *       scrollRatio）直接跳过；真正变化才写且写后记忆 lastWritten。
 * 使用真实 1.5s 防抖等待（夹具不写真实数据）。 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createPanelFixture, walk } from './tk170-fixture.mjs';

const DOC_TABS = 'mlp.panel.doc-tabs';
const CAPS = ['theme', 'pack', 'search', 'mark', 'jump', 'progress'];

function panelOf(fx) {
  const node = walk(fx.tree).find(
    (n) => n && n.props && n.props.panel && typeof n.props.panel.openDigestTab === 'function',
  );
  assert.ok(node, '夹具里没有带 panel 的面板壳');
  return node.props.panel;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('W5 D-28：init/旧桥无 origin 不写；基线等价跳过；user 真变化写一次；重复等价再跳过', async (t) => {
  let progress = {
    revision: 7,
    kind: 'progress',
    lectures: {
      l1: { blockId: 'l1-b05', anchor: 'a5', scrollRatio: 0.3, updatedAt: '2026-12-15T18:36:16.057Z' },
    },
  };
  const progressWrites = [];
  const fx = createPanelFixture({
    storage: { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }) },
    api: {
      async readSidecar(kind) {
        if (kind === 'progress') return JSON.parse(JSON.stringify(progress));
        return { revision: 1, entries: [] };
      },
      async writeSidecar(kind, data, expectedRevision) {
        if (kind !== 'progress') return { revision: (Number(expectedRevision) || 0) + 1 };
        progressWrites.push(JSON.parse(JSON.stringify(data)));
        progress = JSON.parse(JSON.stringify(data));
        return { revision: (Number(data.revision) || 7) + 1 };
      },
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const docId = fx.docIds()[0];
  assert.ok(docId, '前置：l1 正文帧挂上');
  fx.emit(docId, 'ready', { blocks: [], capabilities: CAPS });
  await fx.settle();

  /* 1) 启动/恢复合成上报（同基线） → 不写 */
  fx.emit(docId, 'progress', { blockId: 'l1-b05', anchor: 'a5', scrollRatio: 0.3, origin: 'init' });
  /* 2) 旧烘焙桥遗留的无 origin 上报（内容还变了）→ 只更新内存位置，不写盘 */
  fx.emit(docId, 'progress', { blockId: 'l1-b09', anchor: 'a9', scrollRatio: 0.55 });
  /* 3) 跳转回同一基线记录 → 等价跳过 */
  fx.emit(docId, 'progress', { blockId: 'l1-b05', anchor: 'a5', scrollRatio: 0.3, origin: 'jump' });
  /* 4) 用户上报但与基线等价（末尾微差在 4 位小数内）→ 等价跳过 */
  fx.emit(docId, 'progress', { blockId: 'l1-b05', anchor: 'a5', scrollRatio: 0.30001, origin: 'user' });
  await sleep(1700);
  assert.equal(progressWrites.length, 0, '合成/旧桥/等价记录都不写盘（旧实现至少写 3 次）');
  assert.equal(progress.revision, 7, '基线 revision 不变');
  assert.equal(progress.lectures.l1.updatedAt, '2026-12-15T18:36:16.057Z', '基线 updatedAt 不被刷新');

  /* 5) 真实用户滚动到新块 → 1500ms 防抖后写一次 */
  fx.emit(docId, 'progress', { blockId: 'l1-b06', anchor: 'a6', scrollRatio: 0.42, origin: 'user' });
  await sleep(1700);
  assert.equal(progressWrites.length, 1, '真实滚动写一次');
  const saved1 = progressWrites[0].lectures.l1;
  assert.equal(saved1.blockId, 'l1-b06', '块写入新值');
  assert.equal(saved1.anchor, 'a6');
  assert.equal(saved1.scrollRatio, 0.42);
  assert.match(String(saved1.updatedAt), /^\d{4}-\d{2}-\d{2}T/, '写入时刷新 updatedAt（ISO）');

  /* 6) 同一记录重复上报（如重建/切回后的重复 user 上报）→ 等价跳过，不再 bump revision */
  fx.emit(docId, 'progress', { blockId: 'l1-b06', anchor: 'a6', scrollRatio: 0.42, origin: 'user' });
  await sleep(1700);
  assert.equal(progressWrites.length, 1, 'lastWritten 等价跳过第二次写盘');

  /* 7) 真实跳转到另一块 → 写第二次 */
  fx.emit(docId, 'progress', { blockId: 'l1-b10', anchor: 'a10', scrollRatio: 0.73, origin: 'jump' });
  await sleep(1700);
  assert.equal(progressWrites.length, 2, 'jump 属于可持久化的真实跳转');
  assert.equal(progressWrites[1].lectures.l1.blockId, 'l1-b10', '第二次写入新块');
});
