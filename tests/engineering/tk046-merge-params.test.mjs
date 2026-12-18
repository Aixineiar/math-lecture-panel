/* TK-46（D7-#5）：同名参数合并取并集——不丢约束、不错误收紧。
 *
 * 缺陷：`mergeParameters` 对已存在的同名参数直接 `continue`，先到者的 schema 独占，
 * 后面的语义整条丢失：`nav.sideView` 的视图枚举被 `nav.tab` 的 text/digest 挡掉，
 * `data.batch` 的 steps:array 被 `data.undo` 的 steps:integer 挡掉，
 * 工具面按 view=toc 或 steps=[...] 调用就是 schema 层直接拒绝。
 *
 * 修法（三种真实形态）：
 *   ① 类型冲突 → oneOf 并列（DSH 子集支持 oneOf）；
 *   ② 枚举冲突 → 取并集，default 只在两边一致时保留（view 的 'text' 只对 nav.tab 成立，丢）；
 *   ③ 旧别名参数是无约束 {}（parameters 只给名单）→ 并集回落为 {}，不收紧（data 组 kind）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOL_GROUPS, toolParametersFor, buildToolSchemas, SUBSET_KEYS } from '../../src/math/tool-definitions.mjs';

const groupParams = (name) => toolParametersFor(TOOL_GROUPS.find((group) => group.name === name)).properties;

test('TK-46① 枚举冲突取并集：nav 的 view 9 值，default:text 丢弃', () => {
  const view = groupParams('math_lecture_nav').view;
  assert.equal(view.type, 'string');
  assert.deepEqual(
    view.enum,
    ['text', 'digest', 'toc', 'bookmarks', 'marks', 'progress', 'recognition', 'examples', 'wrongbook'],
    'nav.tab 的 2 值与 nav.sideView 的 7 值并集（W5 接口面移除 fulltext/stats 死枚举），顺序按先到后到',
  );
  assert.equal(view.enum.length, 9, '并集 9 值');
  assert.equal('default' in view, false, "default:'text' 只对 nav.tab 成立，并集后必须丢弃");
});

test('TK-46② 类型冲突用 oneOf：data 的 steps 同时接受 integer 与 array', () => {
  const steps = groupParams('math_lecture_data').steps;
  assert.ok(Array.isArray(steps.oneOf), 'steps 是 oneOf 并列');
  assert.equal(steps.oneOf.length, 2);
  assert.equal(steps.type, undefined, 'oneOf 顶层不带 type');

  const integerBranch = steps.oneOf.find((branch) => branch.type === 'integer');
  assert.ok(integerBranch, 'data.undo 的 steps:integer 分支在');
  assert.equal(integerBranch.default, 1);
  assert.match(integerBranch.description, /≥ 1/, 'integer 分支的取值范围降级说明保留');
  assert.match(integerBranch.description, /≤ 64/);

  const arrayBranch = steps.oneOf.find((branch) => branch.type === 'array');
  assert.ok(arrayBranch, 'data.batch 的 steps:array 分支在');
  assert.equal(arrayBranch.items.type, 'object');
  assert.equal(arrayBranch.items.required.includes('op'), true);
  assert.match(arrayBranch.description, /至多 100 项/, 'array 分支的项数约束保留');
});

test('TK-46③ 旧别名 {} 不收紧：data 的 kind 仍是无约束 JSON', () => {
  assert.deepEqual(groupParams('math_lecture_data').kind, {}, 'data.read 的 parameters 名单投影 {} 不被后续枚举收紧');
  assert.deepEqual(groupParams('math_lecture_lookup').text, {}, 'locate 的 text 仍是无约束投影');
});

test('TK-46④ 同类型不冲突时保留先到者约束（不重复堆叠、也不放宽）', () => {
  const tags = groupParams('math_lecture_tags');
  assert.equal(tags.name.type, 'string');
  assert.match(tags.name.description, /32/, 'tags.upsert 的 1–32 字约束保留');
  assert.equal(tags.name.maxLength, undefined, '约束不进线上关键字');

  const wrongbook = groupParams('math_lecture_wrongbook');
  assert.equal(wrongbook.note.default, '', 'wrongbook.add 的 default:"" 保留（同名 update 没有冲突默认）');
  assert.equal(wrongbook.id.type, 'string');
});

test('TK-46⑤ 合并后的参数表仍在 DSH 受支持子集内（oneOf 递归扫描）', () => {
  /* 与 tk197⑤ 同口径的静态白名单：oneOf 分支内也只允许子集关键字。 */
  const ALLOWED = new Set([
    'type',
    'oneOf',
    'properties',
    'required',
    'additionalProperties',
    'items',
    'enum',
    'const',
    'description',
    'title',
    'default',
    'examples',
  ]);
  function scan(node, trail) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach((item, index) => scan(item, `${trail}[${index}]`));
      return;
    }
    for (const key of Object.keys(node)) assert.ok(ALLOWED.has(key), `${trail}.${key} 越界（SUBSET_KEYS 未支持）`);
    if (node.properties) for (const [key, child] of Object.entries(node.properties)) scan(child, `${trail}.${key}`);
    if (node.items) scan(node.items, `${trail}.items`);
    if (node.oneOf) node.oneOf.forEach((child, index) => scan(child, `${trail}.oneOf[${index}]`));
  }
  for (const schema of buildToolSchemas()) scan(schema.parameters, schema.name);
  assert.deepEqual([...SUBSET_KEYS].sort(), [...ALLOWED].sort(), 'SUBSET_KEYS 与本地白名单同一集合');
});
