/* 覆盖 TK-88（D7-#3 / FEFUNC-#6）：主题空串不压 light，回退已存偏好/默认档。
 * 核验卡 REVIEW-VERIFY TK-88：空串不压 light，回退偏好/默认；空串注入走查。
 * 纯逻辑接缝：resolveTheme(theme)；下发侧空串跳过 theme-sync 的静态断言见 static 用例。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClientModule, resetMemoryStorage } from './client-fixture.mjs';

const THEME_KEY = 'mlp.panel.theme';

test('空串/非法值回退默认 light，不被压成其他档', async () => {
  resetMemoryStorage();
  const { helpers } = await loadClientModule();
  assert.equal(helpers.resolveTheme(''), 'light');
  assert.equal(helpers.resolveTheme(undefined), 'light');
  assert.equal(helpers.resolveTheme(null), 'light');
  assert.equal(helpers.resolveTheme('bogus'), 'light');
});

test('已存偏好优先：空串回退到 localStorage 里的暗色档', async () => {
  resetMemoryStorage();
  const { helpers } = await loadClientModule();
  globalThis.localStorage.setItem(THEME_KEY, 'dark');
  assert.equal(helpers.resolveTheme(''), 'dark');
  assert.equal(helpers.resolveTheme(undefined), 'dark');
});

test('已存偏好为非法值时回落默认 light', async () => {
  resetMemoryStorage();
  const { helpers } = await loadClientModule();
  globalThis.localStorage.setItem(THEME_KEY, 'auto');
  assert.equal(helpers.resolveTheme(''), 'light');
});

test('合法档原样透传：dark / light 不被改写', async () => {
  resetMemoryStorage();
  const { helpers } = await loadClientModule();
  assert.equal(helpers.resolveTheme('dark'), 'dark');
  assert.equal(helpers.resolveTheme('light'), 'light');
});
