/* 覆盖 TK-89 / TK-94 / TK-98 / TK-99 / TK-48 / TK-49 / TK-76 的静态断言。
 * 这些项行为落在宿主 webview DOM / React 渲染路径上，Node 无渲染环境；按核验卡以
 * 源码走查 + 静态断言举证（监听注销、Blob 释放、缓存守卫、繁忙禁用、死状态/死注释清理）。
 * 核验卡：REVIEW-VERIFY TK-48/49/76/89/94/98/99。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { CLIENT_PATH } from './client-fixture.mjs';

const src = readFileSync(CLIENT_PATH, 'utf8');
const BRIDGE_PATH = path.resolve(path.dirname(CLIENT_PATH), '../../template/runtime/mlp-bridge.js');
/* TK-136（lead D90 授权演进）：client.js 已按 .prettierrc 全量重排，折行与缩进随格式化变——本文件是纯源码
 * 结构断言，取块与邻接断言统一改在「空白归一」副本上做：记号序列与窗口宽度不变，只是不再绑定某一次折行。
 * 重排语义零变化由 acorn AST 逐节点相等举证（evidence/flash-g7/tk136-ast-equal.txt）。 */
const flat = src.replace(/\s+/g, ' ').replace(/\(\s+/g, '(');

function blockOf(fnName) {
  const start = src.indexOf(fnName);
  assert.ok(start >= 0, `未找到 ${fnName}`);
  return src.slice(start, start + 5200);
}

/* 空白归一副本上的同名取块（窗口仍是 4000 字符） */
function flatBlockOf(fnName) {
  const start = flat.indexOf(fnName);
  assert.ok(start >= 0, `未找到 ${fnName}`);
  return flat.slice(start, start + 5200);
}

test('TK-7：loadExamples 回包后按序号守卫丢弃旧响应', () => {
  const body = blockOf('const loadExamples');
  assert.match(body, /examplesSeqRef\.current\.next\(\)/, '取数前自增序号');
  assert.match(body, /isLatest\(seq\)/, '旧序号响应不落渲染');
});

test('TK-8：gradeRedo 答错清零 mastered，状态转移走 gradeEntry', () => {
  const body = blockOf('const gradeRedo');
  assert.match(body, /gradeEntry\(hit, correct\)/, '转移函数接线');
  assert.match(body, /hit\.mastered = next\.mastered/, 'mastered 按转移结果写回');
});

test('TK-94：正文 Blob 按页签释放，取件失败不留悬挂 URL', () => {
  const body = blockOf('const loadLectureDoc');
  const catchIdx = body.indexOf('} catch (err) {');
  assert.ok(catchIdx >= 0, 'loadLectureDoc 存在 catch 分支');
  const catchBlock = body.slice(catchIdx, catchIdx + 200);
  assert.match(catchBlock, /patchDoc\(id, \{ error: err, loading: false \}\)/, '失败路径只记错误');
  assert.doesNotMatch(catchBlock, /createObjectURL/, '失败路径不创建 Blob URL');
  /* TK-1：正文 Blob 的生命周期改由 docBlobCacheRef 接管——关页签与正文帧 LRU 淘汰都不撤销 URL，
   * 只有缓存按条数上限淘汰和面板卸载两处撤销；否则重开同一讲会拿到已撤销的 URL、正文空白。 */
  assert.doesNotMatch(src, /URL\.revokeObjectURL\(doc\.url\)/, '关页签不再撤销正文 Blob URL（缓存接管）');
  assert.match(src, /URL\.revokeObjectURL\(entry\.url\)/, '缓存淘汰与面板卸载经缓存条目撤销 Blob URL');
  assert.match(src, /const DOC_BLOB_CACHE_LIMIT = \d+;/, '缓存条数上限落成具名常量');
});

test('TK-98：extractToc 按讲缓存，命中不重复 DOMParser 全量重抽', () => {
  const body = blockOf('const applyToc');
  assert.match(body, /tocCacheRef\.current\.get\(key\)/, '目录缓存按 key 读取');
  assert.match(body, /tocCacheRef\.current\.set\(key, data\)/, '未命中才写缓存');
  /* extractToc 仅在缓存未命中（或正文指纹变化）分支调用 */
  const missBranch = body.slice(body.indexOf('if (!data'));
  assert.match(missBranch, /extractToc\(html\)/, '未命中才解析 HTML');
});

test('TK-99/task-18：选区监听由桥内绑定，卸载时经桥 dispose 注销', () => {
  const bridge = readFileSync(BRIDGE_PATH, 'utf8');
  for (const type of ['selectionchange', 'mouseup', 'keyup']) {
    assert.match(bridge, new RegExp(`addEventListener\\('${type}'`), `桥内绑定 ${type} 监听`);
  }
  assert.match(src, /selCleanupRef/, '面板保留既有选区清理句柄（无直访后仅作兼容清理链）');
  /* 桥对象按页签存在 bridgesRef，面板卸载时逐个 dispose（dispose 内 unbind message 监听） */
  assert.match(flat, /bridgesRef\.current\.forEach\(\(bridge\) => \{/);
  assert.match(
    flat,
    /typeof bridge\.dispose === 'function'\) bridge\.dispose\(\); else bridge\.unbind\(\);/,
    '面板卸载时逐个注销桥监听',
  );
  const dispose = src.slice(src.indexOf('dispose() {'));
  assert.match(dispose, /removeEventListener\('message'/, '桥 dispose 注销 message 监听');
});

test('TK-89：两处识别按钮均接繁忙禁用（识别进行中不可重复点击）', () => {
  const onClickRecognize = src.match(/onClick: recognize/g) || [];
  assert.equal(onClickRecognize.length, 2, '顶部与识别视图两处识别按钮');
  /* 每个 recognize 按钮对象都带 disabled: recogBusy（重排会把对象字面量拆成多行，断言在空白归一副本上做） */
  const buttonObjs = flat.match(/h\('button',\s*\{[^}]*onClick: recognize[^}]*\}/g) || [];
  assert.equal(buttonObjs.length, 2);
  for (const obj of buttonObjs) {
    assert.match(obj, /disabled: recogBusy/, '按钮繁忙态禁用');
  }
});

test('TK-48：pgLoading 死状态已删除（无只写不读状态）', () => {
  assert.equal(src.includes('pgLoading'), false, 'pgLoading 声明与读写点零残留');
  assert.equal(src.includes('setPgLoading'), false);
});

test('TK-49：stateRef 不再挂载未被读取的 ready 字段', () => {
  const assign = src.match(/stateRef\.current\s*=\s*\{[^}]*\}/);
  assert.ok(assign, '存在 stateRef 赋值');
  assert.match(assign[0], /activeKey/, 'activeKey 仍经 stateRef 读取');
  assert.doesNotMatch(assign[0], /\bready\b/, 'ready 不再写入 stateRef');
});

test('TK-76：legacy 死注释（旧实现/旧版/遗留）零残留', () => {
  assert.doesNotMatch(src, /旧实现/);
  assert.doesNotMatch(src, /旧版/);
  assert.doesNotMatch(src, /遗留/);
});
