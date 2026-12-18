/* TK-186 / TK-193（批次6 两张补实现卡）：ready 字段消费与复习逐题流。
 *
 * TK-186（D160）：桥 ready 载荷的 lectureNumber/title 是 19 消息里的冻结必填字段，
 *   面板此前只取 blocks/caps/pack 而把它们丢掉。本卡补消费：ready 处理器写
 *   frameTitle/frameNumber，页签名 docTitleOf 用它们兜底（本地索引仍是构建期权威）。
 * TK-193（D160 / B7 / fe-ux-12）：到期队列逐题流。判分后直接进队列下一题，
 *   一轮复习不再退回列表重找；判分逻辑本身零改（仍走 gradeEntry）。
 * 只读源码，不写盘、不读 data/。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { BRIDGE_CONTRACT } from '../../src/shared/bridge-contract.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const READER = read('src/plugin/math-lecture/src/panel/100-reader-state.js');
const LEARNING = read('src/plugin/math-lecture/src/panel/120-learning-state.js');
const COMPOSITION = read('src/plugin/math-lecture/src/panel/140-composition.js');
/* TK-21：docTitleOf 随页签标题派生搬进壳共用纯派生片（141） */
const SHARED = read('src/plugin/math-lecture/src/panel/141-panel-shell-shared.js');
const CLIENT = read('src/plugin/math-lecture/client.js');

function blockOf(source, needle, endNeedle) {
  const start = source.indexOf(needle);
  assert.ok(start >= 0, `找不到锚点：${needle}`);
  const end = source.indexOf(endNeedle, start);
  assert.ok(end > start, `找不到结束锚点：${endNeedle}`);
  return source.slice(start, end);
}

/* ─────────────── TK-186：ready.number/title 消费 ─────────────── */

test('TK-186① 桥 ready 载荷逐字含 lectureNumber 与 title（冻结面零改）', () => {
  const ready = BRIDGE_CONTRACT.messages.find((message) => message.type === 'ready');
  assert.ok(ready, 'ready 消息在中央表里');
  assert.deepEqual(
    [...ready.payload],
    ['pack?', 'lectureNumber', 'title', 'blocks', 'capabilities'],
    '载荷键逐字：lectureNumber 与 title 都是必填（桥 19 extend-only 不可删）',
  );
  assert.equal(BRIDGE_CONTRACT.messages.length, 19, '桥 19 消息零新增');
});

test('TK-186② 面板 ready 处理器消费两个字段并写进页签记录', () => {
  const ready = blockOf(READER, 'ready(docId, payload) {', 'progress(docId, payload) {');
  assert.match(ready, /patch\.frameTitle = String\(payload\.title\)/, 'ready.title 写进页签记录');
  assert.match(ready, /patch\.frameNumber = payload\.lectureNumber/, 'ready.lectureNumber 写进页签记录');
  assert.match(
    ready,
    /payload\.lectureNumber != null && payload\.lectureNumber !== ''/,
    '空值不覆盖（缺字段时保持索引口径）',
  );
  /* 既有消费面不动：blocks / capabilities / pack 三条仍在。 */
  assert.match(ready, /patch\.blocks = payload\.blocks/);
  assert.match(ready, /patch\.caps = payload\.capabilities/);
  assert.match(ready, /setPack\(payload\.pack\)/);
});

test('TK-186③ 页签名 docTitleOf 用回传值兜底，本地索引仍占先', () => {
  const titleFn = blockOf(SHARED, 'function docTitleOf(doc) {', 'function docTabId(');
  assert.match(titleFn, /doc\.title \|\| doc\.frameTitle \|\| doc\.key/, '索引 title 优先，回传值补位，键名最后兜底');
  assert.match(titleFn, /doc\.label \|\| \(doc\.frameNumber != null/, 'label 缺失时用回传讲次号拼「第N讲」');
  assert.match(titleFn, /if \(doc\.kind === 'digest'\) return '题目汇总页'/, '汇总页签标题口径不变');
  assert.match(titleFn, /if \(doc\.kind === 'collection'\) return doc\.title \|\| '集合'/, '集合页签标题口径不变');
});

test('TK-186④ 产物含消费点（构建确定性拼接）', () => {
  assert.match(CLIENT, /frameTitle/, '产物里能看到 frameTitle 消费');
  assert.match(CLIENT, /frameNumber/, '产物里能看到 frameNumber 消费');
});

/* ─────────────── TK-193：复习逐题流 ─────────────── */

test('TK-193① redoNext 从到期队列取下一题：位置 +1、末尾回卷、取不到别项则收口', () => {
  const fn = blockOf(LEARNING, 'const redoNext = useCallback(', '/* 重做遮罩里的判分');
  assert.match(fn, /wrongbook/, '队列取错题汇总的 dueQueue（host 已按 dueAt 升序）');
  assert.match(fn, /Array\.isArray\(summary\.dueQueue\)/, '队列来源字段逐字');
  assert.match(fn, /queue\.findIndex\(\(item\) => item && item\.id === entry\.id\)/, '按 id 定位当前项');
  assert.match(fn, /queue\[\(index \+ step\) % queue\.length\]/, '位置 +1 并回卷到队首');
  assert.match(fn, /next && next\.id !== entry\.id/, '跳过自身');
  assert.match(fn, /return null;/, '取不到别项时收口（返回 null 由调用方关遮罩）');
  assert.match(fn, /\[wrongbook\]/, '依赖只挂 wrongbook（不引额外状态）');
  /* 定义必须在 gradeRedo 之前：后者在 deps 里引用它，声明在后会撞 TDZ（本波实测踩到过）。 */
  assert.ok(
    LEARNING.indexOf('const redoNext = useCallback(') < LEARNING.indexOf('const gradeRedo = useCallback('),
    'redoNext 定义在 gradeRedo 之前（避免 TDZ）',
  );
});

test('TK-193② 判分后进下一题而非关遮罩；判分逻辑本身零改', () => {
  const grade = blockOf(LEARNING, 'const gradeRedo = useCallback(', '/* 错题写入');
  assert.match(grade, /const nextDue = redoNext\(entry\)/, '判分后取下一题');
  assert.match(grade, /setRedoItem\(nextDue \? \{ entry: nextDue \} : null\)/, '有下一题就留在遮罩里，没有才关');
  assert.doesNotMatch(grade, /^\s+setRedoItem\(null\);$/m, '不再无条件关遮罩（逐题流的关节点变了）');
  /* 判分转移逻辑零改：仍走 gradeEntry，仍写 review/mastered。 */
  assert.match(grade, /const next = gradeEntry\(hit, correct\)/, '状态转移仍走 gradeEntry');
  assert.match(grade, /hit\.review = next\.review/, 'review 按转移结果写回');
  assert.match(grade, /hit\.mastered = next\.mastered/, 'mastered 按转移结果写回');
  assert.match(grade, /\[loadWrongbook, loadWrongbookEntries, redoNext\]/, '依赖表补 redoNext');
});

test('TK-193③ 域返回值接上 redoNext；逐题流在 learning 域内部完成，composition 不再转手', () => {
  assert.match(LEARNING, /^\s+redoNext,$/m, 'usePanelLearning 的返回值含 redoNext');
  assert.match(COMPOSITION, /^\s+wrongbook,$/m, '根侧 panel 对象里有 wrongbook（redoNext 的数据源）');
  /* 逐题流是 gradeRedo 的内部行为（它自己调 redoNext 决定遮罩去向），
   * usePanelComposition 不需要再拿一次——多解构一个不用的名字会多一条 lint 警告。 */
  assert.doesNotMatch(COMPOSITION, /^\s+redoNext,$/m, 'composition 不解构 redoNext（避免未使用变量）');
});

test('TK-193④ 产物含逐题流（构建确定性拼接）', () => {
  assert.match(CLIENT, /redoNext/, '产物里能看到 redoNext');
  assert.match(CLIENT, /setRedoItem\(nextDue/, '产物里能看到逐题流的遮罩去向');
});
