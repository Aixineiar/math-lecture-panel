/* TK-95（D9-#3 / FEPERF-#2）：TOC 高亮改 IntersectionObserver。
 * 覆盖发现: D9-#3。核验卡: REVIEW-VERIFY TK-95（取代逐帧读 rect；核对 IO 实现与
 * 滚动高亮）。
 * 要点: initTocHighlight 不再逐帧 getBoundingClientRect / rAF 轮询，改用
 * IntersectionObserver 观察顶部 30% 视口带状区域；高亮仍跟随滚动，当前项取带状
 * 区域内文档序最靠后的块，无命中回退首块；.is-active 切换契约不变。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const src = readFileSync(path.join(ROOT, 'src/template/runtime/reading-core.js'), 'utf8');

function tocHighlightBody() {
  const start = src.indexOf('function initTocHighlight()');
  assert.ok(start >= 0, '存在 initTocHighlight');
  const end = src.indexOf('function initAnswerMotion()', start);
  return src.slice(start, end);
}

test('TK-95：initTocHighlight 使用 IntersectionObserver 观察 30% 视口带状区域', () => {
  const body = tocHighlightBody();
  assert.match(body, /new IntersectionObserver\(/, '构造 IntersectionObserver');
  assert.match(body, /rootMargin:\s*'-30% 0px -70% 0px'/, 'rootMargin 裁出顶部 30% 带状区域');
  assert.match(body, /observer\.observe\(/, '逐个观察目录目标块');
});

test('TK-95：不再逐帧读 rect、不再 rAF 轮询、不再挂 scroll/resize 监听', () => {
  const body = tocHighlightBody();
  assert.doesNotMatch(body, /getBoundingClientRect/, '无逐目标布局读取');
  assert.doesNotMatch(body, /requestAnimationFrame/, '无 rAF 轮询');
  assert.doesNotMatch(body, /addEventListener\(\s*['"]scroll/, '无 scroll 被动监听');
  assert.doesNotMatch(body, /addEventListener\(\s*['"]resize/, '无 resize 被动监听');
});

test('TK-95：高亮切换契约保留——is-active 增删、无命中回退首块', () => {
  const body = tocHighlightBody();
  assert.match(body, /classList\.remove\('is-active'\)/, '旧项移除 is-active');
  assert.match(body, /classList\.add\('is-active'\)/, '当前项加 is-active');
  assert.match(body, /active = targets\[0\]/, '无可见块时回退首块');
});
