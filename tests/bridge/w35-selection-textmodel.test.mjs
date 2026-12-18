/* W5 / D-30（S-29）：标记选区快照与定位共用「跳过 .katex 的纯文本」口径。
 * 红前：selectionSnapshot / MK_INJECT snapSel 用 range.toString()（含 KaTeX 渲染文字与零宽字符），
 *       addMark/selectQuote 的 textNodes 跳过 .katex → quote 永远找不到（基线 mk-l13-… 即如此）。
 * 绿后：quote/prefix/suffix 来自同一 textNodes 口径；跨公式普通文字的选择跳过公式后前后拼接；
 *       纯公式/纯空白选区返回 empty+reason 而不产生非法 quote。
 * 用假 DOM 世界直接执行源码里的 selectionSnapshot 函数体（不经真实浏览器）。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BRIDGE_SRC = fs.readFileSync(path.join(ROOT, 'src/template/runtime/mlp-bridge.js'), 'utf8');
const INJECTION_SRC = fs.readFileSync(path.join(ROOT, 'src/plugin/math-lecture/src/reader/50-injection.js'), 'utf8');
const CLIENT_SRC = fs.readFileSync(path.join(ROOT, 'src/plugin/math-lecture/client.js'), 'utf8');

function balanced(text, openIdx) {
  let depth = 0;
  let quote = '';
  let i = openIdx;
  while (i < text.length) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) quote = '';
      i += 1;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i);
      i = nl < 0 ? text.length : nl;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      i += 1;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  throw new Error('大括号未闭合');
}

function extractFunction(name) {
  const head = 'function ' + name + '(';
  const idx = BRIDGE_SRC.indexOf(head);
  assert.ok(idx >= 0, '找不到 ' + head);
  const parenClose = BRIDGE_SRC.indexOf(')', idx + head.length);
  const open = BRIDGE_SRC.indexOf('{', parenClose);
  const end = balanced(BRIDGE_SRC, open);
  return BRIDGE_SRC.slice(open, end + 1);
}

function buildWorld(spec) {
  /* spec: { nodes: [{type:'text'|'katex', text}], blockId, anchor } 按 DOM 顺序 */
  const blockEl = {
    nodeType: 1,
    tagName: 'DIV',
    id: spec.anchor || 'blk-anchor',
    getAttribute(name) {
      if (name === 'data-block-id') return spec.blockId || 'b1';
      if (name === 'class') return 'mlp-block';
      return null;
    },
  };
  blockEl.closest = (selector) => (selector === '[data-block-id]' ? blockEl : null);
  blockEl.ownerDocument = null;
  const allTextNodes = [];
  const makeText = (text, parent) => {
    const node = { nodeType: 3, nodeValue: text, parentNode: parent };
    allTextNodes.push(node);
    return node;
  };
  const kids = [];
  for (const part of spec.nodes) {
    if (part.type === 'katex') {
      const span = {
        nodeType: 1,
        tagName: 'SPAN',
        className: 'katex',
        parentNode: blockEl,
        getAttribute(name) {
          return name === 'class' ? 'katex' : null;
        },
      };
      span.children = [makeText(part.text, span)];
      kids.push(span);
    } else {
      kids.push(makeText(part.text, blockEl));
    }
  }
  blockEl.children = kids;
  blockEl.firstChild = kids[0];
  function flatten(node, out) {
    if (node.nodeType === 3) {
      out.push(node);
      return;
    }
    for (const child of node.children || []) flatten(child, out);
  }
  const doc = {
    createTreeWalker(root, whatToShow) {
      const list = [];
      flatten(root, list);
      let index = -1;
      return {
        nextNode() {
          index += 1;
          return index < list.length ? list[index] : null;
        },
      };
    },
  };
  blockEl.ownerDocument = doc;
  const starts = new Map();
  let cursor = 0;
  for (const node of allTextNodes) {
    starts.set(node, cursor);
    cursor += node.nodeValue.length;
  }
  function makeRange(startNode, startOffset, endNode, endOffset) {
    const startAbs = starts.get(startNode) + startOffset;
    const endAbs = starts.get(endNode) + endOffset;
    return {
      startContainer: startNode,
      startOffset,
      endContainer: endNode,
      endOffset,
      comparePoint(node, offset) {
        const abs = starts.get(node) + offset;
        if (abs < startAbs) return -1;
        if (abs > endAbs) return 1;
        return 0;
      },
    };
  }
  const sent = [];
  const win = {
    getSelection: () => ({
      rangeCount: 1,
      isCollapsed: false,
      getRangeAt: () => win._range,
    }),
  };
  const scope = { window: win, post: (type, payload) => sent.push({ type, payload }) };
  // eslint-disable-next-line no-new-func
  const snapshot = new Function(
    'window',
    'post',
    'return function (full) ' + extractFunction('selectionSnapshot') + ';',
  )(scope.window, scope.post);
  return { blockEl, makeRange, win, sent, snapshot, allTextNodes };
}

test('W5 D-30：跨公式普通文字选择的 quote/prefix/suffix 只含可定位纯文本（不含 KaTeX 文字/零宽）', () => {
  const t1 = '① 写全增量 ';
  const k1 = 'Δz=f(x0\u200b+Δx)';
  const t2 = '；\n    ② 写线性增量 ';
  const k2 = 'AΔx+BΔy=fx\u200b(x0\u200b,y0\u200b)Δx+';
  const t3 = '；\r\n    ③ 作极限';
  const world = buildWorld({
    blockId: 'l13-note-007',
    anchor: 'l13-note-007',
    nodes: [
      { type: 'text', text: t1 },
      { type: 'katex', text: k1 },
      { type: 'text', text: t2 },
      { type: 'katex', text: k2 },
      { type: 'text', text: t3 },
    ],
  });
  const [n1, , n2] = world.allTextNodes;
  world.win._range = world.makeRange(n1, 3, n2, 5);

  /* 轻量快照（selectionchange）：只给 quote，不算 prefix/suffix */
  const light = world.snapshot(false);
  const plain = t1 + t2 + t3;
  assert.equal(light.blockId, 'l13-note-007');
  assert.equal(light.anchor, 'l13-note-007');
  assert.equal(light.quote, t1.slice(3) + t2.slice(0, 5), '跨公式选区跳过公式文字后直接拼接两侧普通文字');
  assert.equal(light.prefix, '', '轻量快照不算前缀');
  assert.equal(light.suffix, '', '轻量快照不算后缀');
  assert.equal(light.quote.includes('Δz='), false, 'quote 不含 KaTeX 公式文本');
  assert.equal(light.quote.includes('\u200b'), false, 'quote 不含 KaTeX 零宽字符');
  assert.equal(world.sent.length, 1);
  assert.equal(world.sent[0].type, 'selection');

  /* 完整快照（右键/加标记）：prefix/suffix 来自同一份 plainText，不来自 range.toString()/DOM 片段 */
  const full = world.snapshot(true);
  assert.equal(full.quote, t1.slice(3) + t2.slice(0, 5));
  assert.equal(full.prefix, t1.slice(0, 3), '前缀=plainText 中首个所选片段前的纯文本');
  assert.equal(full.suffix, (t2.slice(5) + t3).slice(0, 32), '后缀=plainText 中最后片段后的纯文本（可含换行/空格）');
  assert.equal(full.suffix.includes('AΔx'), false, '后缀也跳过公式文字');
  assert.ok(plain.includes(full.quote), '契约不变量：quote 必是同一 plainText 的子串（host W1b 校验同口径）');
  assert.equal(world.sent.length, 2, '完整快照再上报一次 selection');
});

test('W5 D-30：纯公式选区返回 empty+reason=formula-only（空 quote），不把零宽/公式文字当原文', () => {
  const world = buildWorld({
    blockId: 'l13-note-007',
    anchor: 'n7',
    nodes: [
      { type: 'text', text: '① 写全增量 ' },
      { type: 'katex', text: 'Δz=f(x0\u200b+Δx,y0\u200b+Δy)' },
      { type: 'text', text: '；② 写线性增量 ' },
      { type: 'katex', text: 'AΔx+BΔy' },
    ],
  });
  const [t1, k1] = world.allTextNodes;
  world.win._range = world.makeRange(k1, 2, k1, k1.nodeValue.length - 1);
  const res = world.snapshot(true);
  assert.equal(res.blockId, 'l13-note-007');
  assert.equal(res.quote, '', '纯公式选区不产生 quote');
  assert.equal(res.empty, true, '标 empty 供面板明确拒绝');
  assert.equal(res.reason, 'formula-only', 'reason=formula-only');
  assert.equal(res.prefix, '');
  assert.equal(res.suffix, '');
  assert.equal(world.sent.length, 1, '仍上报一次 selection（面板清空旧快照）');
  assert.equal(world.sent[0].payload.empty, true);
  assert.equal(world.sent[0].payload.reason, 'formula-only');
  assert.ok(t1.nodeValue.includes('写全增量'), '对照：普通文本节点存在但未与选区相交');
});

test('W5 D-30：只选中普通空白文字时 reason=whitespace-only，不误标为公式选区', () => {
  const world = buildWorld({
    blockId: 'b1',
    anchor: 'a1',
    nodes: [
      { type: 'text', text: '   \n  ' },
      { type: 'katex', text: 'x^2' },
      { type: 'text', text: '正文' },
    ],
  });
  const [ws] = world.allTextNodes;
  world.win._range = world.makeRange(ws, 1, ws, 3);
  const res = world.snapshot(true);
  assert.equal(res.quote, '');
  assert.equal(res.empty, true);
  assert.equal(res.reason, 'whitespace-only');
});

test('W5 D-30 接线：右键脚本只调共享快照；桥导出 window.__mlpSelectionSnapshot；产物含同实现', () => {
  const mkStart = INJECTION_SRC.indexOf('const MK_INJECT =');
  const mkEnd = INJECTION_SRC.indexOf('/* ── 首帧两针', mkStart);
  assert.ok(mkStart >= 0 && mkEnd > mkStart, 'MK_INJECT 锚点可切出');
  const mk = INJECTION_SRC.slice(mkStart, mkEnd);
  assert.match(mk, /window\.__mlpSelectionSnapshot\(true\)/, '右键快照委托共享实现');
  assert.doesNotMatch(mk, /range\.toString\(\)/, 'MK_INJECT 不再自带 range.toString() 快照（两份口径）');
  assert.match(BRIDGE_SRC, /window\.__mlpSelectionSnapshot = selectionSnapshot;/, '桥导出共享快照');
  const snapFn = extractFunction('selectionSnapshot');
  assert.match(snapFn, /katex/, '快照跳过 .katex');
  assert.match(snapFn, /mlp-fig-frame/, '快照跳过 .mlp-fig-frame（与 textNodes skip 清单同口径）');
  assert.match(CLIENT_SRC, /window\.__mlpSelectionSnapshot/, 'client.js 构建产物含新桥（build:client 已执行）');
  assert.match(CLIENT_SRC, /window\.__mlpSelectionSnapshot\(true\)/, 'client.js 注入脚本调用共享快照');
});
