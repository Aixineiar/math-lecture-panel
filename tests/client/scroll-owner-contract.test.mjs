/* 滚动所有者唯一契约静态守卫（回归门禁 · 弹层双滚动条）。
 *
 * 背景：本讲例题弹层曾有两层可滚——中转层 .mlp-lecpop-body（overflow:auto）与列表视口
 * .mlp-ex-viewport（overflow:auto + 独立 max-height），同屏两条滑轨。收口口径：删掉中转层，
 * 滚动职责落到列表根本身：例题视口自承滚动（mlp-pop-list → 内部 .mlp-ex-viewport），
 * 错题/标记纯列表由列表根 mlp-pop-scroll 自承滚动；集合弹窗列表体 mlp-pop-body 自承滚动。
 * 一个弹层内可滚动元素恰为 1；不得以隐藏 scrollbar 掩盖双层。
 *
 * 本用例扫源码片做结构断言；运行时可滚动元素计数与两层 scrollTop 记录在 CDP 真机 harness 里跑，
 * 数值表见证据 regression-scroll-owner/REPORT.md。
 */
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

  // 1) 中转层旧类名不得残留：JSX className 挂点与 CSS 规则都不允许（注释提及不算）。
  if (/className:\s*'mlp-lecpop-body'/.test(source) || /\.mlp-lecpop-body\s*\{/.test(source)) {
    violations.push('残留中转层类名 mlp-lecpop-body（滚动所有者必须落到列表根，不再中转层）');
  }

  // 2) 三类列表根承载类必须落位。
  for (const cls of ['mlp-pop-list', 'mlp-pop-scroll', 'mlp-pop-body']) {
    if (!source.includes(cls)) violations.push(`缺少列表根承载类 ${cls}`);
  }

  // 3) 例题：弹层内视口占满剩余空间、去掉重复限高；纯列表根自承滚动。
  if (!/\.mlp-lecpop > \.mlp-pop-list \.mlp-ex-viewport/.test(source)) {
    violations.push('缺少弹层内例题视口占满规则（mlp-pop-list → .mlp-ex-viewport）');
  }
  if (!/\.mlp-lecpop > \.mlp-pop-scroll\{[^}]*overflow:auto/.test(source)) {
    violations.push('错题/标记列表根 mlp-pop-scroll 未自承滚动（overflow:auto）');
  }
  if (!/\.mlp-pop > \.mlp-pop-body\{[^}]*overflow:auto/.test(source)) {
    violations.push('集合弹窗列表体 mlp-pop-body 未自承滚动（overflow:auto）');
  }

  // 4) 弹层本体只裁切圆角，不自己滚；不得用隐藏式 scrollbar 掩盖双层。
  if (!/\.mlp-lecpop\{[^}]*overflow:hidden/.test(source)) {
    violations.push('.mlp-lecpop 缺少 overflow:hidden 裁切规则');
  }
  if (/::-webkit-scrollbar\s*\{\s*display:\s*none/.test(source)) {
    violations.push('存在隐藏式 scrollbar（display:none），不得以隐藏掩盖双层滚动问题');
  }

  return violations;
}

test('滚动所有者契约：源码片无违规（绿）', () => {
  const files = readSourceFiles();
  const combined = files.map((f) => f.text).join('\n');
  const violations = analyze(combined);
  assert.deepEqual(violations, [], '契约违规：\n' + violations.join('\n'));
});

/* 守卫自检：旧形态「中转层 .mlp-lecpop-body 包列表」必须被红出来。 */
test('滚动所有者守卫：旧形态中转层包列表判红', () => {
  const oldForm = [
    'const lecturePopLayer = h("div", { className: "mlp-lecpop" },',
    '  h("div", { className: "mlp-lecpop-body" }, renderExamples(jumpFromLecturePop, false, {}))',
    ');',
    '.mlp-lecpop-body{flex:1 1 auto;min-height:0;overflow:auto}',
  ].join('\n');
  const violations = analyze(oldForm);
  assert.ok(violations.length > 0, '中转层旧形态必须被守卫判红');
  assert.ok(
    violations.some((v) => v.includes('mlp-lecpop-body')),
    '应指出残留中转层类名',
  );
});
