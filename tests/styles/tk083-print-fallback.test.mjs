/* TK-83（C-N-1）：打印兜底行为断言。
 * 验收要求：@media print 下 `page-break-inside: avoid` 仍在。
 * 口径：按大括号配对切出 @media print 块（不能用跨块的正则，否则块外的
 * page-break-inside 也会被误判为「在打印块内」），要求 break-inside/page-break-inside
 * 成对出现在同一打印块，且三份生成物与 base.css 同口径。
 * 红绿证明见 fix-styles-RESULTS：临时删 base.css 该声明 → 本测试红，还原 → 绿。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/* 去注释后按大括号配对提取所有 @media print 块的内容。 */
function printBlocks(src) {
  const s = src.replace(/\/\*[\s\S]*?\*\//g, '');
  const blocks = [];
  const re = /@media\s+print\b/g;
  let m;
  while ((m = re.exec(s))) {
    const open = s.indexOf('{', m.index);
    if (open < 0) break;
    let depth = 0;
    let end = -1;
    for (let i = open; i < s.length; i += 1) {
      if (s[i] === '{') depth += 1;
      else if (s[i] === '}') {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end < 0) break;
    blocks.push(s.slice(open + 1, end));
    re.lastIndex = end + 1;
  }
  return blocks;
}

const PAIR = /break-inside:\s*avoid;\s*page-break-inside:\s*avoid;/;

function assertPrintFallback(rel) {
  const blocks = printBlocks(read(rel));
  assert.ok(blocks.length > 0, `${rel} 应至少有一个 @media print 块`);
  assert.ok(
    blocks.some((b) => PAIR.test(b)),
    `${rel} 的 @media print 块内应成对保留 break-inside: avoid 与 page-break-inside: avoid`,
  );
}

test('TK-83：base.css 的 @media print 保留 page-break-inside: avoid 打印兜底', () => {
  assertPrintFallback('src/template/styles/base.css');
});

test('TK-83：三份生成物的 @media print 同口径保留打印兜底', () => {
  assertPrintFallback('src/template/styles/generated/host/style.css');
  assertPrintFallback('src/template/styles/generated/lecture-paper/style.css');
  assertPrintFallback('src/template/styles/generated/dual.css');
});
