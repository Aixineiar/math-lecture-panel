/* FrameSurface 布局契约静态守卫（回归门禁 · 汇总/正文帧宽度塌缩）。
 *
 * 背景：只有汇总页帧塌成 300px 窄条、其余正常，根因是「层内正文容器布局契约不统一」——
 * 各面可以自造一层无 CSS 规则的 wrapper，iframe 作为被收缩的 flex item 拿不到可用宽度，
 * 退回 replaced element 默认 300×150。收口后：所有 srcdoc/url 帧统一走 FrameSurface（.mlp-surface），
 * 讲义正文 / 总汇总 / 本讲汇总 / 集合页不得自造 wrapper。
 *
 * 本用例扫源码片做结构断言；运行时宽度断言（iframe 宽/高与容器差 ≤2px）在 CDP 真机 harness 里跑，
 * 数值表见证据 REPORT.md。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(__dirname, '../../src/plugin/math-lecture/src');

function readSourceFiles() {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|mjs)$/.test(entry.name)) out.push({ full, text: fs.readFileSync(full, 'utf8') });
    }
  };
  walk(SRC_ROOT);
  return out;
}

/* 契约分析：返回违规列表；空列表即绿。 */
function analyze(source) {
  const violations = [];

  // 1) 直接创建 iframe 的位置必须只有一处，且在 FrameSurface 内。
  const iframeCalls = [...source.matchAll(/h\('iframe'/g)];
  if (iframeCalls.length !== 1) {
    violations.push(`iframe 直接创建处应为 1 处（FrameSurface），实际 ${iframeCalls.length} 处`);
  }
  const frameSurfaceIdx = source.indexOf('const FrameSurface');
  if (frameSurfaceIdx === -1) {
    violations.push('缺少 FrameSurface 承载组件');
  } else if (iframeCalls.length === 1 && iframeCalls[0].index < frameSurfaceIdx) {
    violations.push('iframe 创建处不在 FrameSurface 定义内');
  }

  // 2) 三类既有消费面必须复用 FrameSurface，不得自造 wrapper。
  const consumers = ['ReaderFrame', 'DigestLayer', 'CollectionLayer'];
  for (const name of consumers) {
    const re = new RegExp(`const ${name} = memo\\(function ${name}\\(props\\)`, 'g');
    const m = re.exec(source);
    if (!m) {
      violations.push(`找不到消费面组件 ${name}`);
      continue;
    }
    const bodyStart = m.index;
    const nextConsumer = consumers
      .map((n) => source.indexOf(`const ${n} = memo`, bodyStart + 1))
      .filter((i) => i > -1)
      .sort((a, b) => a - b)[0];
    const body = source.slice(bodyStart, nextConsumer || source.length);
    if (!body.includes('FrameSurface')) {
      violations.push(`${name} 未复用 FrameSurface（自造帧承载）`);
    }
  }

  // 3) 旧别名 wrapper 不得残留。
  if (source.includes('mlp-layer-body')) {
    violations.push('残留旧 wrapper 类名 mlp-layer-body');
  }

  // 4) 样式契约必须落位。
  if (!/\.mlp-layer > \.mlp-surface/.test(source)) {
    violations.push('缺少 .mlp-layer > .mlp-surface 撑满规则');
  }
  if (!/\.mlp-surface > iframe/.test(source)) {
    violations.push('缺少 .mlp-surface > iframe 铺满规则');
  }

  return violations;
}

test('FrameSurface 契约：源码片无违规（绿）', () => {
  const files = readSourceFiles();
  const combined = files.map((f) => f.text).join('\n');
  const violations = analyze(combined);
  assert.deepEqual(violations, [], '契约违规：\n' + violations.join('\n'));
});

/* 守卫自检验证：两种旧形态都必须被红出来。 */
test('FrameSurface 守卫：旧形态①「无规则 wrapper 包帧」判红', () => {
  const oldWrapper = [
    'const DigestLayer = memo(function DigestLayer(props) {',
    '  return h("div", { className: "mlp-layer-body" }, h("iframe", iframeProps));',
    '});',
  ].join('\n');
  const violations = analyze(oldWrapper);
  assert.ok(violations.length > 0, '无规则 wrapper 必须被守卫判红');
  assert.ok(
    violations.some((v) => v.includes('iframe 直接创建处')),
    '应指出 iframe 直挂处',
  );
});

test('FrameSurface 守卫：旧形态②「消费面自造帧、不走 FrameSurface」判红', () => {
  const oldConsumer = [
    'const FrameSurface = memo(function FrameSurface(props) { return null; });',
    'const ReaderFrame = memo(function ReaderFrame(props) {',
    '  return h("iframe", { src: props.frameUrl });',
    '});',
    'const DigestLayer = memo(function DigestLayer(props) { return null; });',
    'const CollectionLayer = memo(function CollectionLayer(props) { return null; });',
  ].join('\n');
  const violations = analyze(oldConsumer);
  assert.ok(violations.length > 0, '自造帧消费面必须被守卫判红');
  assert.ok(
    violations.some((v) => v.includes('ReaderFrame')),
    '应点名 ReaderFrame 未复用 FrameSurface',
  );
});
