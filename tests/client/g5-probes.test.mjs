/* 阶段3 W5-G5（主题单源与嵌入态，域 X）client 侧定向探针：TK-33 / TK-74 / TK-147。
 * 修法卡：REVIEW-TASKS 对应条目；核验卡：REVIEW-VERIFY 对应条目；决策：lead D52（按波次棘轮）。
 *
 * 手法：tk170 可渲染夹具真跑面板组件体（按钮标签 / 首载下发 / 点击切换），client-fixture 取
 * __mlpTest 纯函数接缝（resolveTheme）。宿主暗色标记用临时 document.body 桩注入，finally 还原，
 * 不污染同进程其他用例。不写盘、不读 data/。
 *
 * 红线：既有测试只读，本文件只增断言。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPanelFixture, walk } from './tk170-fixture.mjs';
import { loadClientModule, resetMemoryStorage } from './client-fixture.mjs';

const DOC_TABS = 'mlp.panel.doc-tabs';
const THEME_KEY = 'mlp.panel.theme';
const ONE_TAB = JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] });

/* 临时宿主文档桩：只给 resolveTheme 渲染路径用到的 body.hasAttribute / activeElement，
 * 其余 document 消费点在组件体里都有 typeof 守卫或落在未触发的 effect 分支。 */
function withHostDocument(dark, fn) {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: {
      activeElement: null,
      body: { hasAttribute: (name) => dark && name === 'data-ds-dark-theme' },
      addEventListener() {},
      removeEventListener() {},
      getElementById: () => null,
    },
  });
  try {
    return fn();
  } finally {
    if (prev) Object.defineProperty(globalThis, 'document', prev);
    else delete globalThis.document;
  }
}

/* 面板「明暗」按钮：工具条上文字恰为「暗」或「亮」的可点控件（tip 回退把提示挂 title）。 */
function themeButton(fx) {
  return (
    walk(fx.tree).find(
      (n) =>
        n &&
        n.props &&
        typeof n.props.onClick === 'function' &&
        n.text == null &&
        ['暗', '亮'].includes(String((n.children || []).join('')).trim()),
    ) || null
  );
}

async function loadAfterClick(fx, docId) {
  const layer = walk(fx.tree).find((n) => n && n.props && n.props.className === 'mlp-layer' && n.props.key === docId);
  const frameNode = walk(layer).find((n) => n && n.props && typeof n.props.onLoad === 'function');
  frameNode.props.onLoad();
  await new Promise((resolve) => {
    setTimeout(resolve, 220);
  });
  fx.render();
}

/* ─────────────────── TK-33：初始化归一 + 首载下发归一值 ─────────────────── */
test('TK-33：空配置首载也下发归一后的明暗（不再因空串跳过 theme-sync）', async (t) => {
  const fx = createPanelFixture({ storage: { [DOC_TABS]: ONE_TAB } });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const [docId] = fx.docIds();
  await loadAfterClick(fx, docId);
  const sent = fx.sentTo(docId);
  const sync = sent.filter((m) => m.type === 'theme-sync');
  assert.ok(sync.length >= 1, '首载应下发一次 theme-sync（空串旧实现会跳过，正文与汇总明暗相反）');
  assert.ok(
    sync.every((m) => m.payload.theme === 'dark' || m.payload.theme === 'light'),
    '下发的必须是归一后的 dark/light，不能是空串',
  );
});

/* ─────────────────── TK-74：LS 空串读宿主暗色标记作初值 ─────────────────── */
test('TK-74：resolveTheme 空串时读宿主 data-ds-dark-theme（暗色宿主初值跟随）', async () => {
  resetMemoryStorage();
  const { helpers } = await loadClientModule();
  withHostDocument(true, () => {
    assert.equal(helpers.resolveTheme(''), 'dark', '宿主暗色标记在位、LS 空串 → 初值 dark');
    assert.equal(helpers.resolveTheme(undefined), 'dark');
  });
  withHostDocument(false, () => {
    assert.equal(helpers.resolveTheme(''), 'light', '宿主无暗色标记、LS 空串 → 初值 light');
  });
});

test('TK-74：已存偏好仍优先于宿主标记（不覆盖用户手动选择）', async () => {
  resetMemoryStorage();
  const { helpers } = await loadClientModule();
  globalThis.localStorage.setItem(THEME_KEY, 'light');
  withHostDocument(true, () => {
    assert.equal(helpers.resolveTheme(''), 'light', 'LS 已存 light 优先于宿主暗色标记');
  });
  globalThis.localStorage.setItem(THEME_KEY, 'dark');
  withHostDocument(false, () => {
    assert.equal(helpers.resolveTheme(''), 'dark', 'LS 已存 dark 优先于宿主亮色');
  });
});

test('TK-74：暗色宿主新配置按钮显「暗」，点一次即切到亮（验收摘要）', async (t) => {
  await withHostDocument(true, async () => {
    const fx = createPanelFixture({ storage: { [DOC_TABS]: ONE_TAB } });
    t.after(() => fx.dispose());
    fx.render();
    await fx.settle();
    const btn = themeButton(fx);
    assert.ok(btn, '工具条上能找到明暗按钮');
    assert.equal(String((btn.children || []).join('')).trim(), '暗', '暗色宿主新配置按钮显「暗」');
    const [docId] = fx.docIds();
    fx.click(btn);
    await fx.settle();
    const sent = fx.sentTo(docId);
    assert.ok(
      sent.some((m) => m.type === 'theme-sync' && m.payload.theme === 'light'),
      '第一次点击即切到亮并下发（旧实现第一次点暗→暗，视觉不变）',
    );
  });
});

/* ─────────────────── TK-147：明暗按钮 aria-pressed + 目标提示 ─────────────────── */
test('TK-147：明暗按钮 aria-pressed 表达当前态，tooltip 写明切换目标', async (t) => {
  const fx = createPanelFixture({ storage: { [THEME_KEY]: 'dark', [DOC_TABS]: ONE_TAB } });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const btn = themeButton(fx);
  assert.ok(btn, '找到明暗按钮');
  assert.equal(btn.props['aria-pressed'], true, '暗色态 aria-pressed=true（与风格 pill 同口径）');
  assert.match(String(btn.props.title || ''), /切换为正文明亮/, '暗色态 tooltip 写明目标「切换为正文明亮」');
  fx.click(btn);
  await fx.settle();
  const lit = themeButton(fx);
  assert.equal(lit.props['aria-pressed'], false, '切到亮色后 aria-pressed=false');
  assert.match(String(lit.props.title || ''), /切换为正文暗色/, '亮色态 tooltip 写明目标「切换为正文暗色」');
});
