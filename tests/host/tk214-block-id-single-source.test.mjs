/* 覆盖 TK-66（N-1）：块 id 模式 9 处手写重复 → shared/constants.mjs 单源成对导出。
 *
 * 单源：src/shared/constants.mjs 的 BLOCK_ID_PATTERN（RegExp）与 BLOCK_ID_PATTERN_SOURCE（字符串），
 * 照 tests 既有 nx-row.mjs NX_LECTURE_PATTERN 先例成对导出、两值逐字一致。
 * 9 处口径（当前树逐处解析，new Set 必须 size===1）：
 *   schema/block-manifest.schema.json 的 definitions.block.properties.id.pattern
 *   schema/sidecar.schema.json 的 definitions.blockId.pattern
 *   schema/timeline.schema.json 的 properties.blockId.pattern
 *   src/plugin/math-lecture/lib/store.mjs 的 BLOCK_ID_RE（:25 区）与 nxKindDefinitions.#/definitions/blockId（:317 区）
 *   src/math/operations.mjs / phase2-operations.mjs / phase3-operations.mjs 的 blockId schema
 *   旧包 src/plugin/host/lib/store.mjs 的冻结字面量（设计分叉，仅旁注指针、不引跨包 import）
 * 3 份 JSON schema 无法 import，本文件锁三处 pattern 与 BLOCK_ID_PATTERN_SOURCE 逐字相等；
 * 5 处活跃 JS 位点与 vendor 镜像锁「引用单源、无字面量残留」；运行期 specs 逐块收集 pattern 值再比。
 *
 * 数据安全：纯只读，不读不写 data/。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BLOCK_ID_PATTERN, BLOCK_ID_PATTERN_SOURCE } from '../../src/shared/constants.mjs';
import { ALL_MATH_LECTURE_OPERATION_SPECS } from '../../src/math/operations.mjs';
import { PHASE2_OPERATION_SPECS } from '../../src/math/phase2-operations.mjs';
import { PHASE3_OPERATION_SPECS } from '../../src/math/phase3-operations.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FROZEN_SOURCE = '^l[0-9]+-[a-z0-9][a-z0-9-]*$';
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const readJson = (rel) => JSON.parse(read(rel));

/* 一棵 JSON 树里凡是名为 blockId / blockIds 的 schema 节点，取它的 pattern（数组取 items.pattern）。 */
function collectBlockIdPatterns(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    node.forEach((value) => collectBlockIdPatterns(value, out));
    return out;
  }
  for (const [key, value] of Object.entries(node)) {
    if (value && typeof value === 'object') {
      if (key === 'blockId' && typeof value.pattern === 'string') out.push({ key, pattern: value.pattern });
      if (key === 'blockIds' && value.items && typeof value.items.pattern === 'string') {
        out.push({ key, pattern: value.items.pattern });
      }
    }
    collectBlockIdPatterns(value, out);
  }
  return out;
}

test('TK-66：单源成对导出值为冻结字面量，RegExp.source 与字符串逐字一致', () => {
  assert.ok(BLOCK_ID_PATTERN instanceof RegExp, 'BLOCK_ID_PATTERN 必须是 RegExp');
  assert.equal(BLOCK_ID_PATTERN_SOURCE, FROZEN_SOURCE, '字符串单源取值必须逐字冻结');
  assert.equal(BLOCK_ID_PATTERN.source, BLOCK_ID_PATTERN_SOURCE, 'RegExp.source 必须与字符串单源逐字相等');
  assert.equal(BLOCK_ID_PATTERN.flags, '', '块 id 正则不得带 g/y 标志（跨调用共享会残留 lastIndex）');
  assert.equal(BLOCK_ID_PATTERN.test('l1-ex1-1'), true, '合法块 id 放行');
  assert.equal(BLOCK_ID_PATTERN.test('l15-s1'), true, '两位数讲次放行');
  assert.equal(BLOCK_ID_PATTERN.test('l15-sA'), false, '大写块名维持拒绝（取值不变、行为零变化）');
  assert.equal(BLOCK_ID_PATTERN.test('l1-'), false, '空块名拒绝');
});

test('TK-66：三份 JSON schema 的 blockId pattern 与单源逐字相等', () => {
  const manifest = readJson('schema/block-manifest.schema.json');
  const sidecar = readJson('schema/sidecar.schema.json');
  const timeline = readJson('schema/timeline.schema.json');
  const places = [
    ['block-manifest.schema.json', manifest.definitions.block.properties.id.pattern],
    ['sidecar.schema.json', sidecar.definitions.blockId.pattern],
    ['timeline.schema.json', timeline.properties.blockId.pattern],
  ];
  for (const [label, pattern] of places) {
    assert.equal(pattern, BLOCK_ID_PATTERN_SOURCE, `${label} 的 pattern 必须与单源逐字相等`);
  }
  assert.equal(new Set(places.map(([, pattern]) => pattern)).size, 1, '三份 schema 取值必须一致');
});

test('TK-66：merged 包 lib/store.mjs 两处活跃位点引用单源、无字面量残留', () => {
  const src = read('src/plugin/math-lecture/lib/store.mjs');
  assert.match(src, /const BLOCK_ID_RE = BLOCK_ID_PATTERN;/, 'BLOCK_ID_RE 必须是单源正则的等值引用');
  assert.match(src, /pattern: BLOCK_ID_PATTERN_SOURCE/, 'nxKindDefinitions 的 blockId pattern 必须引用单源字符串');
  assert.equal(src.split(FROZEN_SOURCE).length - 1, 0, 'merged store 不得残留冻结字面量');
  assert.equal(src.split('^l[0-9]+-[a-z0-9][a-z0-9-]*$').length - 1, 0, 'merged store 不得残留任何等价手写串');
  assert.match(
    src,
    /import \{[\s\S]*BLOCK_ID_PATTERN,[\s\S]*BLOCK_ID_PATTERN_SOURCE[\s\S]*\} from '..\/vendor\/shared\/constants.mjs';/,
    '单源经包内 vendor 镜像引入（host 包自包含，TK-27）',
  );
});

test('TK-66：三个 math 操作注册表引用单源、无字面量残留（含两份 vendor 镜像）', () => {
  const active = ['src/math/operations.mjs', 'src/math/phase2-operations.mjs', 'src/math/phase3-operations.mjs'];
  const mirrored = [
    'src/plugin/math-lecture/vendor/math/operations.mjs',
    'src/plugin/math-lecture/vendor/math/phase2-operations.mjs',
    'src/plugin/math-lecture/vendor/math/phase3-operations.mjs',
    'src/plugin/host/vendor/math/operations.mjs',
    'src/plugin/host/vendor/math/phase2-operations.mjs',
    'src/plugin/host/vendor/math/phase3-operations.mjs',
  ];
  for (const rel of [...active, ...mirrored]) {
    const src = read(rel);
    assert.match(src, /pattern: BLOCK_ID_PATTERN_SOURCE/, `${rel} 必须引用单源字符串`);
    assert.match(src, /from '..\/shared\/constants.mjs';/, `${rel} 必须从 shared/constants.mjs 引入单源`);
    assert.equal(src.split('^l[0-9]+-[a-z0-9][a-z0-9-]*$').length - 1, 0, `${rel} 不得残留手写串`);
  }
});

test('TK-66：旧包 host lib/store.mjs 保留冻结字面量并旁注单源指针（不引跨包 import）', () => {
  const src = read('src/plugin/host/lib/store.mjs');
  const decl = src.match(/const BLOCK_ID_RE = \/(.+)\/;/);
  assert.ok(decl, '旧包冻结位点保留自包含字面量（回滚锚点不引跨包依赖）');
  assert.equal(decl[1], FROZEN_SOURCE, `旧包冻结字面量必须逐字不变：${decl[1]}`);
  assert.match(src, /src\/shared\/constants\.mjs/, '旁注必须指向单源文件');
  assert.match(src, /BLOCK_ID_PATTERN_SOURCE/, '旁注必须点名单源导出名');
  assert.equal([...src.matchAll(/^import\s/gm)].length, 5, '旧包 import 数保持原样（不得为块 id 模式新增 import）');
});

test('TK-66：9 处取值相等（new Set size===1），5 处活跃位点与运行期 specs 全部命中单源', () => {
  const values = [BLOCK_ID_PATTERN_SOURCE, BLOCK_ID_PATTERN.source];

  /* 3 份 schema（显式路径，避免被其它 pattern 混淆） */
  values.push(readJson('schema/block-manifest.schema.json').definitions.block.properties.id.pattern);
  values.push(readJson('schema/sidecar.schema.json').definitions.blockId.pattern);
  values.push(readJson('schema/timeline.schema.json').properties.blockId.pattern);

  /* merged store 两处：BLOCK_ID_RE 是等值引用，nxKindDefinitions 引用单源字符串 */
  const mergedStore = read('src/plugin/math-lecture/lib/store.mjs');
  const blockIdRe = mergedStore.match(/const BLOCK_ID_RE = (\S+);/);
  assert.ok(blockIdRe, 'merged store 必须有 BLOCK_ID_RE 声明');
  assert.equal(blockIdRe[1], 'BLOCK_ID_PATTERN', 'BLOCK_ID_RE 必须直接引用单源（不得另写字面量）');
  values.push(BLOCK_ID_PATTERN.source);
  const nxPattern = mergedStore.match(/'#\/definitions\/blockId': \{ type: 'string', pattern: (\S+) \}/);
  assert.ok(nxPattern, 'merged store 必须有 blockId definition');
  assert.equal(nxPattern[1], 'BLOCK_ID_PATTERN_SOURCE', 'nxKindDefinitions 必须引用单源字符串');
  values.push(BLOCK_ID_PATTERN_SOURCE);

  /* 旧包冻结字面量：从文本取出字面量本身参与相等性（不是引用） */
  const hostStore = read('src/plugin/host/lib/store.mjs');
  const hostLiteral = hostStore.match(/const BLOCK_ID_RE = \/(.+)\/;/);
  assert.ok(hostLiteral, '旧包必须有冻结 BLOCK_ID_RE 字面量');
  assert.equal(hostLiteral[1], FROZEN_SOURCE, `旧包字面量必须逐字保持冻结取值：${hostLiteral[1]}`);
  values.push(hostLiteral[1]);

  /* 运行期：三份注册表的每个 blockId / blockIds schema 节点都取到 pattern 值 */
  const specs = [...ALL_MATH_LECTURE_OPERATION_SPECS, ...PHASE2_OPERATION_SPECS, ...PHASE3_OPERATION_SPECS];
  const runtime = collectBlockIdPatterns(specs);
  assert.ok(runtime.length >= 12, `运行期 specs 的 blockId schema 节点数应成规模（实得 ${runtime.length}）`);
  for (const { key, pattern } of runtime) values.push(pattern);

  assert.equal(new Set(values).size, 1, `9 处取值必须全等，实得 ${JSON.stringify([...new Set(values)])}`);
  assert.equal([...new Set(values)][0], BLOCK_ID_PATTERN_SOURCE, '全等值必须等于单源字符串');
});
