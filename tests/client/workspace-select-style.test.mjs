/* task-7/8 约定：工作区选择保留原生 <select aria-label="工作区">。
 * DSH 0.3.0-rc.4 没有公开 Select 组件，官方文档禁止插件直接 import 宿主 Client 包；DSH 设置表单
 * ConfigField 的枚举本身就是原生 <select>。配色/边框/聚焦/禁用按 DSH ConfigField.module.css /
 * settings-form fields.module.css 的令牌（border-l4 / bg-layer-3 / business 聚焦描边 / tertiary 禁用）；
 * 尺寸按用户反馈「太大了，用标准大小」对齐面板标准控件 .mlp-input/.mlp-btn（26px 高、12px 字号、8px 圆角）。
 * 静态锁：原生控件接线不被换成自绘下拉或宿主 import；尺寸/配色不回退成大控件或旧的胶囊。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const SRC_ROOT = path.resolve(import.meta.dirname, '../../src/plugin/math-lecture/src');
const hostSource = readFileSync(path.join(SRC_ROOT, 'panel/147-workspace-host.js'), 'utf8');
const cssSource = readFileSync(path.join(SRC_ROOT, 'style/30-panel-css.js'), 'utf8');

test('task-8：工作区选择仍是原生 <select aria-label="工作区">，不引入宿主 Client 包 import / 自绘下拉', () => {
  assert.match(
    hostSource,
    /h\(\s*'select',\s*\{[\s\S]{0,400}?'aria-label': lt\('workspace'\)/,
    'WorkspaceHost 仍渲染原生 select，aria-label 经 lt(workspace)（中文=工作区）',
  );
  assert.ok(hostSource.includes("className: 'mlp-ws-select'"), '原生 select 仍挂 .mlp-ws-select');
  assert.ok(/h\(\s*'option',/.test(hostSource), '选项仍是原生 <option>（保留名称 + N 讲/未构建文案）');
  assert.equal(/@deepseek-ai\/dsh-client/.test(hostSource), false, '不 import 宿主 Client 包');
  assert.equal(/require\(\s*['"]@deepseek-ai\//.test(hostSource), false, '不 require 宿主包');
  assert.equal(/^\s*(?:import|export)\s/m.test(hostSource), false, '单闭包源片不含 runtime import/export');
  assert.equal(/role:\s*['"]listbox['"]/.test(hostSource), false, '没有另造自定义下拉/列表框');
});

test('用户反馈：.mlp-ws-select 用面板标准控件尺寸（26px 高 / 12px 字号 / 8px 圆角），保留 DSH ConfigField 的配色与边框令牌', () => {
  const match = cssSource.match(/\.mlp-ws-select\{([^}]*)\}/);
  assert.ok(match, 'CSS 有 .mlp-ws-select 规则');
  const rule = match[1];
  const required = [
    'box-sizing:border-box',
    'height:26px',
    'min-width:160px',
    'max-width:100%',
    'padding:0 8px',
    'border:.5px solid var(--dsw-alias-border-l4)',
    'border-radius:var(--dsw-radius-sm,8px)',
    'background:var(--dsw-alias-bg-layer-3)',
    'color:var(--dsw-alias-label-primary)',
    'font:inherit',
    'font-size:var(--mlp-fs-3)',
    'cursor:pointer',
  ];
  for (const needle of required) {
    assert.ok(rule.includes(needle), '.mlp-ws-select 缺：' + needle);
  }

  /* 与面板标准输入/按钮同尺寸（.mlp-input 的 26px 高、0 8px 内边距、radius-sm 8px、12px 字号）； */
  const input = cssSource.match(/\.mlp-input\{([^}]*)\}/);
  assert.ok(input, 'CSS 有 .mlp-input 规则');
  for (const needle of [
    'height:26px',
    'padding:0 8px',
    'border-radius:var(--dsw-radius-sm,8px)',
    'font-size:var(--mlp-fs-3)',
  ]) {
    assert.ok(input[1].includes(needle), '.mlp-input 标准尺寸前提变化：' + needle);
    assert.ok(rule.includes(needle), '.mlp-ws-select 应沿用 .mlp-input 标准尺寸：' + needle);
  }
  /* 不再沿用 DSH 设置页 .input 的 34px/13px/radius-md 大控件尺寸（用户反馈「太大了，用标准大小」） */
  assert.equal(rule.includes('height:34px'), false, '不用设置页 34px 大控件高度');
  assert.equal(rule.includes('padding:0 12px'), false, '不用设置页 12px 大内边距');
  assert.equal(rule.includes('min-width:180px'), false, '不用 180px 大最小宽度');
  assert.equal(rule.includes('font-size:13px'), false, '不用 13px 大字号');
  assert.equal(rule.includes('radius-md'), false, '不用 radius-md 大圆角');

  /* 配色/边框/聚焦/禁用仍按 DSH ConfigField 令牌 */
  assert.equal(rule.includes('var(--dsw-alias-bg-base)'), false, '不再用旧的 bg-base 底');
  assert.equal(rule.includes('var(--dsw-alias-border-l3)'), false, '不再用旧的 border-l3 边框');
  assert.equal(rule.includes('appearance'), false, '保留原生 select 外观（不抹掉原生箭头）');
  assert.equal(rule.includes('border-radius:999'), false, '不画自定义胶囊');

  assert.match(
    cssSource,
    /\.mlp-ws-select:focus-visible\{outline:none;border-color:var\(--dsw-alias-state-business-primary\)\}/,
    '聚焦态对齐 settings-form .input:focus-visible（outline:none + business 主色描边）',
  );
  assert.match(
    cssSource,
    /\.mlp-ws-select:disabled\{color:var\(--dsw-alias-label-tertiary\);cursor:default\}/,
    '禁用态对齐 settings-form .input:disabled（label-tertiary + 默认光标）',
  );
  assert.equal(
    /\.mlp-ws-select:disabled\{[^}]*opacity/.test(cssSource),
    false,
    '禁用态改用 DSH 的 label-tertiary 文本色，不再整体降透明度',
  );

  /* 外层壳布局规则保留（内层 .mlp-root 撑满剩余高度） */
  assert.ok(cssSource.includes('.mlp-ws-host{height:100%;min-height:520px;display:flex;flex-direction:column}'));
  assert.ok(cssSource.includes('.mlp-ws-host>.mlp-root{flex:1 1 auto;min-height:0;height:auto}'));
});
