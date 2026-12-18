/* NX-06：docs/ai 手册与注册表零漂移（可执行门）＋DETAIL 双语对齐。
 *
 * 三条：
 *   1. docs/ai 必须与注册表再生成结果逐字节一致（生成器 tools/dev/gen-ai-docs.mjs）；
 *   2. 手册覆盖 82 条操作 / 22 个工具分组 / 72 个工具 action，且差集 10 条有归属登记；
 *   3. 漂移检测本身可判红：在系统临时目录生成一份副本，改一个字节、加一个文件、删一个文件
 *      三种破坏都被 checkAiDocs 报出（仓库 docs/ai 全程只读）。
 * DETAIL 双语按同一组工具名与同一组数量对齐，避免两种语言各说一套。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkAiDocs, renderAiDocs, writeAiDocs } from '../../tools/dev/gen-ai-docs.mjs';
import { ALL_MATH_LECTURE_OPERATION_SPECS, panelRemoteMethods } from '../../src/math/operations.mjs';
import { TOOL_GROUPS, TOOL_GROUP_STATS } from '../../src/math/tool-definitions.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const AI_DIR = path.join(ROOT, 'docs/ai');
const PKG_DOCS = path.join(ROOT, 'src/plugin/math-lecture/docs');

test('NX-06 docs/ai 与注册表零漂移（再生成逐字节一致）', () => {
  const problems = checkAiDocs(AI_DIR);
  assert.deepEqual(problems, [], 'docs/ai 漂移：' + JSON.stringify(problems));
});

test('NX-06 docs/ai 覆盖 82 操作 / 22 工具 / 72 action，差集 10 条有归属', () => {
  const docs = renderAiDocs();
  const readme = docs.get('README.md');
  const operations = docs.get('operations.md');
  const tools = docs.get('tools.md');
  assert.equal(ALL_MATH_LECTURE_OPERATION_SPECS.length, 82, '注册表 82 条操作');
  assert.equal(TOOL_GROUPS.length, 22, '22 个工具分组');
  assert.equal(TOOL_GROUP_STATS.opCount, 72, '72 个工具 action');
  assert.match(readme, /\| 注册表操作 \| 82 \|/);
  assert.match(readme, /\| 纳入工具分组 \| 72 \|/);
  /* TK-18：12 是 `client: true` 旧标记数，不是面板动作总数；未标标记的 70 = 12 条 home:client
   * + 57 条仍在面板 RPC 表内的 host + 1 条 client:false；面板 RPC 方法表 70。三行数值全部
   * 从注册表实算，不再钉死一个字面量。 */
  const clientTrue = ALL_MATH_LECTURE_OPERATION_SPECS.filter((op) => op.client === true).length;
  const notClientTrue = ALL_MATH_LECTURE_OPERATION_SPECS.length - clientTrue;
  const panelMethods = panelRemoteMethods().length;
  assert.match(readme, new RegExp('\\| `client: true` 标记 \\| ' + clientTrue + ' \\|'));
  assert.match(readme, new RegExp('\\| 未标 `client: true` \\| ' + notClientTrue + ' \\|'));
  assert.match(readme, new RegExp('\\| 面板 RPC 方法表 \\| ' + panelMethods + ' \\|'));
  /* W2/D-34：data.remove 纳入 danger 操作，危险操作从 4 增至 5；此处按冻结后注册表实测同步。 */
  assert.match(readme, /\| 危险操作 \| 5 \|/);
  for (const op of ALL_MATH_LECTURE_OPERATION_SPECS) {
    assert.ok(operations.includes('`' + op.name + '`'), '操作表缺 ' + op.name);
  }
  for (const group of TOOL_GROUPS) {
    assert.ok(tools.includes('`' + group.name + '`'), '工具表缺 ' + group.name);
    for (const entry of group.actions) {
      assert.ok(tools.includes('`' + entry.op + '`'), '工具表缺操作 ' + entry.op);
    }
  }
  const grouped = new Set(TOOL_GROUPS.flatMap((group) => group.ops));
  const ungrouped = ALL_MATH_LECTURE_OPERATION_SPECS.filter(
    (op) => op.channels.includes('tool') && !grouped.has(op.name),
  ).map((op) => op.name);
  /* ST-59（W22，D-115）：math.copy/math.zoom 去掉未编组的 tool 通道——tool 通道未编组已清零。 */
  assert.deepEqual(ungrouped, [], 'tool 通道未编组已清零');
  assert.ok(readme.includes('`math.copy`') && readme.includes('`math.zoom`'), 'README 登记两条无 tool 通道操作');
});

test('NX-06 漂移检测本身可判红（tmp 副本三破坏，仓库零写）', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nx06-ai-docs-'));
  try {
    writeAiDocs(tmp);
    assert.deepEqual(checkAiDocs(tmp), [], '干净副本应零漂移');
    /* 破坏一：改一个字节 */
    const readmePath = path.join(tmp, 'README.md');
    fs.writeFileSync(readmePath, fs.readFileSync(readmePath, 'utf8') + '\n多余一行\n', 'utf8');
    let problems = checkAiDocs(tmp);
    assert.equal(problems.length, 1);
    assert.equal(problems[0].kind, 'drift');
    assert.equal(problems[0].file, 'README.md');
    writeAiDocs(tmp);
    /* 破坏二：多一个未登记文件 */
    fs.writeFileSync(path.join(tmp, 'extra.md'), '# extra\n', 'utf8');
    problems = checkAiDocs(tmp);
    assert.deepEqual(
      problems.map((p) => [p.kind, p.file]),
      [['unexpected', 'extra.md']],
    );
    fs.rmSync(path.join(tmp, 'extra.md'));
    /* 破坏三：少一个文件 */
    fs.rmSync(path.join(tmp, 'ops/collection.md'));
    problems = checkAiDocs(tmp);
    assert.deepEqual(
      problems.map((p) => [p.kind, p.file]),
      [['missing', 'ops/collection.md']],
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('NX-06 DETAIL 双语与注册表对齐（同一组工具名与数量）', () => {
  const zhDoc = fs.readFileSync(path.join(PKG_DOCS, 'DETAIL.zh.md'), 'utf8');
  const enDoc = fs.readFileSync(path.join(PKG_DOCS, 'DETAIL.md'), 'utf8');
  for (const lang of [zhDoc, enDoc]) {
    assert.match(lang, /\b82\b/, 'DETAIL 写明 82 条操作');
    assert.match(lang, /\b22\b/, 'DETAIL 写明 22 个工具分组');
    assert.match(lang, /\b72\b/, 'DETAIL 写明 72 条动作');
    assert.match(lang, /\b25000\b/, 'DETAIL 写明 waitMs 上限');
    assert.match(lang, /\b512\b/, 'DETAIL 写明意图队列容量');
    for (const group of TOOL_GROUPS) {
      assert.ok(lang.includes(group.name), 'DETAIL 缺工具分组 ' + group.name);
    }
  }
  const headings = (text) => text.split('\n').filter((line) => line.startsWith('## ')).length;
  assert.equal(headings(zhDoc), headings(enDoc), 'DETAIL 双语小节数一致');
});
