/* TK-197（D160）：Agent 工具面 22 组注册 —— 定义单源、挂点形态、危险动作确认口径、
 * 首轮提示 token 计数、跨运行时 schema 子集合规。
 *
 * 权威：21-nx-ops-spec §2.8（22 = A3.2 的 20 组 + timeline/collection 两组，
 * query.unified 并入 lookup、ui.result 并入 ui）＋41-ai-api A3.1/A3.2 ＋D160（工具化批准）
 * ＋D125（PX-4=a）。ST-57 3d（D61）在三组尾部追加六条新 op（组名与 22 组总数不变）。挂点形态的事实来源是 DSH 本机安装：
 *   @deepseek-ai/dsh-tools 的 tools.register(definition, options) 与
 *   @deepseek-ai/dsh-tools/src/json-schema.ts 的受支持子集（cordis_inspect_query 核对）。
 * 本文件只读仓库与已安装 DSH 包，不写盘、不注册到真实宿主。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { ALL_MATH_LECTURE_OPERATION_SPECS, NX_TOOL_GROUPS, NX_OPERATION_SPECS } from '../../src/math/operations.mjs';
import {
  TOOL_GROUPS,
  TOOL_GROUP_STATS,
  TOOL_OUTPUT_SCHEMA,
  buildToolSchemas,
  toolParametersFor,
  resolveToolAction,
} from '../../src/math/tool-definitions.mjs';
import { buildToolDefinitions, registerMathLectureTools } from '../../src/plugin/math-lecture/lib/tools.mjs';
import { measureToolTokens, countToolTokens } from '../../tools/dev/tool-token-count.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/* A3.2 的 20 组基线（顺序与成员逐字照抄，作为「其余组零改动」的对照面）。
 * ST-57 3d（D61）：catalog 追加 chapter、content 追加 segment/example、wrongbook 追加
 * due/batchAdd/batchGrade 六条新 op；组名与组序不动，只在三组尾部追加成员。 */
const A32_BASELINE = [
  ['math_lecture_lookup', ['query.locate', 'query.fulltext']],
  ['math_lecture_catalog', ['catalog.list', 'catalog.chapter']],
  [
    'math_lecture_content',
    ['catalog.read', 'catalog.block', 'query.blocks', 'math.get', 'content.segment', 'content.example'],
  ],
  ['math_lecture_examples', ['query.examples']],
  [
    'math_lecture_wrongbook',
    [
      'wrongbook.add',
      'wrongbook.grade',
      'wrongbook.update',
      'wrongbook.summary',
      'query.wrongbook',
      'wrongbook.due',
      'wrongbook.batchAdd',
      'wrongbook.batchGrade',
    ],
  ],
  ['math_lecture_marks', ['marks.add', 'marks.update', 'query.marks']],
  ['math_lecture_bookmarks', ['bookmarks.upsert', 'query.bookmarks']],
  ['math_lecture_tags', ['tags.upsert', 'tags.detach', 'tags.rename', 'tags.delete', 'query.tags']],
  ['math_lecture_progress', ['progress.set', 'query.progress']],
  ['math_lecture_data', ['data.read', 'data.remove', 'data.removeWhere', 'data.undo', 'data.batch']],
  ['math_lecture_nav', ['nav.tab', 'nav.jump', 'nav.sideView', 'nav.find', 'nav.select']],
  ['math_lecture_state', ['state.current', 'state.snapshot']],
  ['math_lecture_ui', ['ui.set', 'ui.toast']],
  ['math_lecture_meta', ['meta.catalog', 'meta.describe', 'meta.health', 'admin.recognize', 'admin.reindex']],
  ['math_lecture_overlay', ['edit.apply', 'edit.undo', 'edit.list', 'drag.apply', 'drag.list']],
  ['math_lecture_export', ['export.run', 'export.print']],
  ['math_lecture_quiz', ['quiz.draw', 'quiz.submit', 'quiz.history']],
  ['math_lecture_stats', ['stats.overview']],
  ['math_lecture_events', ['event.poll']],
  ['math_lecture_ai', ['ai.collect']],
];

test('TK-197① 22 组工具：A3.2 的 20 组组序组名零改动（三组尾部追加 ST-57 六条），§2.8 两组追加在尾部', () => {
  assert.equal(TOOL_GROUPS.length, 22, '§2.8：工具总数 20→22');
  assert.equal(TOOL_GROUP_STATS.groupCount, 22);
  assert.equal(TOOL_GROUP_STATS.opCount, 72, '22 组共承载 72 个操作（ST-57 3d 并入六条后 66→72），无一操作被两组占用');

  /* 前 20 组的组名与成员逐字等于 A3.2 基线（成员顺序也逐字，追加成员一律在尾部）。 */
  const first20 = TOOL_GROUPS.slice(0, 20).map((group) => [group.name, [...group.ops]]);
  const baselineWithAdditions = A32_BASELINE.map(([name, ops]) =>
    name === 'math_lecture_lookup' ? [name, [...ops, 'query.unified']] : [name, ops],
  );
  const uiBaseline = baselineWithAdditions.map(([name, ops]) =>
    name === 'math_lecture_ui' ? [name, [...ops, 'ui.result']] : [name, ops],
  );
  assert.deepEqual(
    first20,
    uiBaseline,
    'PX-4=a：query.unified 并入 lookup、ui.result 并入 ui；ST-57 3d 只在 catalog/content/wrongbook 尾部追加',
  );

  /* 尾部两组（§2.8）：timeline 三条、collection 四条。 */
  assert.deepEqual(
    TOOL_GROUPS.slice(20).map((group) => [group.name, [...group.ops], group.riskLevel]),
    [
      ['math_lecture_timeline', ['timeline.query', 'timeline.get', 'timeline.stats'], 'read'],
      [
        'math_lecture_collection',
        ['collection.open', 'collection.save', 'collection.list', 'collection.remove'],
        'write',
      ],
    ],
    '§2.8：两组新工具与注册表里的 NX_TOOL_GROUPS 同口径',
  );

  /* 与 NX-02 落的分组定义对齐：两条来源不得各写一份。 */
  const nxNames = NX_TOOL_GROUPS.map((group) => group.name);
  const nxOps = NX_TOOL_GROUPS.flatMap((group) => group.actions.map((action) => action.op));
  assert.deepEqual(
    TOOL_GROUPS.filter((group) => nxNames.includes(group.name)).map((group) => group.name),
    nxNames,
    '两组新工具在工具面里的顺序与 NX_TOOL_GROUPS 一致',
  );
  for (const op of nxOps) {
    const group = TOOL_GROUPS.find((item) => item.ops.includes(op));
    assert.ok(group, `${op} 必须在工具面里有归属`);
    const action = resolveToolAction(group, group.actions.find((item) => item.op === op).action);
    assert.equal(action.op, op);
  }

  /* 不注册工具的内部操作：digest.render / digest.renderChunk / digest.renderCollection 都不在工具面。 */
  for (const name of ['digest.render', 'digest.chunk', 'digest.renderCollection']) {
    assert.equal(
      TOOL_GROUPS.some((group) => group.ops.includes(name)),
      false,
      `内部操作 ${name} 不进工具面（A3.1：HTML 产物不注册工具）`,
    );
  }
});

test('TK-197② 参数表：多 action 组带 action 枚举，单 action 组摊平，成员参数取并集，必填只约束 action', () => {
  const lookup = TOOL_GROUPS.find((group) => group.name === 'math_lecture_lookup');
  const params = toolParametersFor(lookup);
  assert.equal(params.type, 'object');
  assert.deepEqual(params.properties.action.enum, ['locate', 'fulltext', 'unified'], 'action 枚举逐字取分组顺序');
  assert.deepEqual(params.required, ['action'], '工具面只约束 action：各 action 的必填项不同，求并集会让合法调用被挡');
  assert.ok(params.properties.include, 'unified 的 include 参数并进来');
  assert.ok(params.properties.filter, 'fulltext 的 filter 参数并进来');
  assert.equal(params.additionalProperties, true, '合并参数根开放：多余键由 execute 侧按 operation.parameters 过滤');

  /* 冻结别名（legacy 条目）只声明 parameters 名单、input.properties 为空：
   * 这类参数按无约束 JSON 投影，不凭猜测给类型。 */
  assert.deepEqual(params.properties.text, {}, 'query.locate 的 text 走无约束投影（别名条目 input 为空）');
  assert.equal(typeof params.properties.include.type, 'string' || 'undefined', 'query.unified 的 include 有类型');

  /* catalog 自 ST-57 3d 起是多 action 组（list / chapter）：恢复 action 参数面，
   * 不再按 ST-58 的单 action 摊平（成员 op 与参数都不同，摊平会让 chapter 无从区分）。 */
  const catalog = TOOL_GROUPS.find((group) => group.name === 'math_lecture_catalog');
  const catalogParams = toolParametersFor(catalog);
  assert.deepEqual(catalogParams.properties.action.enum, ['list', 'chapter'], 'catalog 的 action 枚举逐字取分组顺序');
  assert.deepEqual(catalogParams.required, ['action'], '多 action 组仍只约束 action');
  assert.ok(catalogParams.properties.id, 'catalog.chapter 的 id 参数并进来');
  assert.equal('list' in catalogParams.properties, false, 'catalog.list 无顶层参数，不额外造键');
  assert.equal(resolveToolAction(catalog, 'list').op, 'catalog.list', 'action=list 解析到讲次清单');
  assert.equal(resolveToolAction(catalog, 'chapter').op, 'catalog.chapter', 'action=chapter 解析到章目录');
  assert.equal(resolveToolAction(catalog, undefined), null, '多 action 组不带 action 不再隐式落到 list');
  assert.equal(resolveToolAction(catalog, 'nope'), null, '未知 action 名按未知 action 处理');

  /* 成员参数与工具面 action 撞名时改名（nav.tab / ui.toast 自己的 action 参数）。 */
  const nav = TOOL_GROUPS.find((group) => group.name === 'math_lecture_nav');
  const navParams = toolParametersFor(nav);
  assert.deepEqual(navParams.properties.action.enum, ['tab', 'jump', 'sideView', 'find', 'select']);
  assert.ok(navParams.properties.navAction, 'nav.tab 自己的 action 参数改名 navAction，不撞分组 action');
  assert.deepEqual(navParams.properties.navAction.enum, ['open', 'activate', 'close']);
  const ui = TOOL_GROUPS.find((group) => group.name === 'math_lecture_ui');
  assert.ok(toolParametersFor(ui).properties.uiAction, 'ui.toast 自己的 action 参数改名 uiAction');

  /* 每个 action 都能解析回注册表里的操作，参数名集合与该操作声明一致。 */
  for (const group of TOOL_GROUPS) {
    const table = toolParametersFor(group);
    for (const action of group.actions) {
      const spec = ALL_MATH_LECTURE_OPERATION_SPECS.find((op) => op.name === action.op);
      assert.ok(spec, `${action.op} 必须在注册表里`);
      assert.deepEqual([...action.params], [...spec.parameters], `${action.op} 的参数名逐字取注册表`);
      for (const key of spec.parameters) {
        const surface = key === 'action' ? `${action.op.split('.')[0]}Action` : key;
        assert.ok(surface in table.properties, `${group.name}.${surface} 必须在合并参数表里`);
      }
    }
  }
  assert.equal(resolveToolAction(lookup, 'nope'), null, '未知 action 解析为空');
});

test('TK-197③ 危险动作只定义元数据：确认由用户机制给，工具不自动代填 acknowledge', () => {
  /* 危险动作清单与注册表 kind=danger 对齐（§2.8 的风险级 + A1.5）。 */
  const dangerOps = TOOL_GROUPS.flatMap((group) =>
    group.actions.filter((action) => action.dangerous).map((action) => [group.name, action.op, action.kind]),
  );
  assert.deepEqual(
    dangerOps.map(([, op]) => op).sort(),
    ['data.remove', 'data.removeWhere', 'export.run', 'tags.delete'],
    '四个 danger 操作各自在工具面标出（W2/D-34 起 data.remove 同属危险删除）',
  );
  for (const [, op, kind] of dangerOps) {
    assert.equal(kind, 'danger', `${op} 的风险级取注册表 kind`);
  }
  /* 组级风险级：含 danger 动作的组按最严口径标 danger（tags / data / export）。 */
  const dangerGroups = TOOL_GROUPS.filter((group) => group.dangerous).map((group) => group.name);
  assert.deepEqual(dangerGroups.sort(), ['math_lecture_data', 'math_lecture_export', 'math_lecture_tags']);
  for (const group of TOOL_GROUPS.filter((item) => item.dangerous)) {
    assert.equal(group.riskLevel, 'danger', `${group.name} 的组风险级按最严动作标 danger`);
  }

  /* 描述里写明确认要求（A3.1：danger 的确认要求写在 description 首段之前）。 */
  for (const group of TOOL_GROUPS.filter((item) => item.dangerous)) {
    assert.match(group.description, /acknowledge:true/, `${group.name} 的描述写明 acknowledge:true 的确认要求`);
  }

  /* execute 侧不代填 acknowledge：调用方没给就不带，host 侧回 confirmation-required。 */
  const seen = [];
  const service = {
    operationBus: {
      async dispatch(envelope) {
        seen.push(envelope);
        return { ok: true, data: { ok: true } };
      },
    },
  };
  const defs = buildToolDefinitions(service);
  const tags = defs.find((def) => def.name === 'math_lecture_tags');
  return tags
    .execute({ action: 'delete', name: '易错' })
    .then(() => {
      assert.equal(seen[0].op, 'tags.delete');
      assert.equal('acknowledge' in seen[0], false, '未给 acknowledge 时不带该键（不自动确认）');
      assert.deepEqual(seen[0].ctx, { caller: 'tool' }, '工具通道 caller 恒为 tool');
      /* 给了才带，且只带显式 true。 */
      return tags.execute({ action: 'delete', name: '易错', acknowledge: true });
    })
    .then(() => {
      assert.equal(seen[1].acknowledge, true, '显式 acknowledge:true 原样下发');
    });
});

test('TK-197④ 挂点形态：apply 内经 ctx.get("tools") 取服务并逐条 register，tools 缺席不阻断面板', () => {
  const hostSrc = fs.readFileSync(path.join(ROOT, 'src/plugin/math-lecture/index.js'), 'utf8');
  /* 挂点：apply 内调用注册函数（AIAPI A1.1 第 45 行 ctx.tools.register）。 */
  assert.match(hostSrc, /registerMathLectureTools\(ctx, service\)/, 'apply 内落注册调用');
  /* 服务获取走 ctx.get（cordis 4.1 的 inject 无可选语义，硬注入会让整条 fiber 停在 INACTIVE）。 */
  assert.match(hostSrc, /export const inject = \['typertGateway'\];/, 'inject 只留既有的 typertGateway');
  assert.doesNotMatch(hostSrc, /inject = \[[^\]]*'tools'/, '不把 tools 写进 inject（无可选语义，会整体不激活）');

  const libSrc = fs.readFileSync(path.join(ROOT, 'src/plugin/math-lecture/lib/tools.mjs'), 'utf8');
  assert.match(libSrc, /ctx\.get\('tools'\)/, '服务经 ctx.get 取（可选注入的运行时正确形态）');
  assert.match(libSrc, /tools\.register\(definition\)/, '逐条 register，用返回的 disposer 回收');

  /* tools 缺席：注册函数回空表且不抛错。 */
  const emptyCtx = { get: () => undefined };
  const result = registerMathLectureTools(emptyCtx, { operationBus: { dispatch: async () => ({ ok: true }) } });
  assert.deepEqual(result, { registered: [], skipped: 'tools-unavailable' }, 'tools 缺席时回空表，不抛错');

  /* tools 在位：注册 22 条，每条一个 disposer。 */
  const registered = [];
  const ctx = {
    get: (name) =>
      name === 'tools'
        ? {
            register: (def) => {
              registered.push(def);
              return () => {};
            },
          }
        : undefined,
  };
  const live = registerMathLectureTools(ctx, { operationBus: { dispatch: async () => ({ ok: true }) } });
  assert.equal(live.skipped, null);
  assert.equal(live.registered.length, 22, '22 个工具各注册一次');
  assert.equal(registered.length, 22);
  assert.deepEqual(
    registered.map((def) => def.name),
    TOOL_GROUPS.map((group) => group.name),
    '注册顺序取分组表顺序',
  );
  for (const def of registered) {
    assert.equal(typeof def.description, 'string');
    assert.ok(def.description.length > 20, `${def.name} 的 description 是行为描述`);
    assert.equal(typeof def.execute, 'function');
    assert.equal(typeof def.output.render, 'function', 'output.render 必填（tools.register 校验）');
    assert.ok(Number.isInteger(def.timeoutMs) && def.timeoutMs > 0, 'timeoutMs 是正整数');
  }
});

test('TK-197⑤ schema 落在 DSH 受支持子集内：无 pattern/minLength/minimum/format 越界关键字', async () => {
  /* 子集来自 @deepseek-ai/dsh-tools/src/json-schema.ts：只认 type/oneOf/properties/required/
   * additionalProperties/items/enum/const ＋ description/title/default/examples。
   * 越界关键字会被 assertSupportedJsonSchema 直接抛错，所以这里做两层断言：
   * ① 结构白名单静态扫描；② 本机安装的 DSH 包在位时真跑一遍断言函数。 */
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
    for (const key of Object.keys(node)) {
      assert.ok(ALLOWED.has(key), `${trail}.${key} 不在 DSH 受支持子集内`);
    }
    if (node.properties) {
      for (const [key, child] of Object.entries(node.properties)) scan(child, `${trail}.properties.${key}`);
    }
    if (node.items) scan(node.items, `${trail}.items`);
    if (node.oneOf) node.oneOf.forEach((child, index) => scan(child, `${trail}.oneOf[${index}]`));
  }
  for (const schema of buildToolSchemas()) scan(schema.parameters, schema.name);
  scan({ ...TOOL_OUTPUT_SCHEMA }, 'output');

  /* 约束类关键字降级进 description 文本（tool-design.md:12 参数规则放参数上）。 */
  const timeline = TOOL_GROUPS.find((group) => group.name === 'math_lecture_timeline');
  const timelineParams = toolParametersFor(timeline);
  assert.equal(timelineParams.properties.lecture.pattern, undefined, 'pattern 不进线上 schema');
  assert.match(
    timelineParams.properties.lecture.description,
    /\^l\[0-9\]\+\$/,
    'pattern 降级成 description 里的格式说明',
  );
  assert.equal(timelineParams.properties.limit.maximum, undefined, 'maximum 不进线上 schema');
  assert.match(timelineParams.properties.limit.description, /≤ 500/, '取值范围降级进 description');

  /* 真跑一遍已安装 DSH 的断言函数（未配置/未安装则跳过，不臆测）。
   * 路径通过环境变量提供：DSH_TOOLS_JSON_SCHEMA 直接指向 json-schema.js；
   * 或 DSH_INSTALL_DIR 指向 @deepseek-ai/dsh，取其同级的 dsh-tools 包。 */
  const dshJsonSchema =
    process.env.DSH_TOOLS_JSON_SCHEMA ??
    (process.env.DSH_INSTALL_DIR
      ? path.join(process.env.DSH_INSTALL_DIR, '..', 'dsh-tools', 'lib', 'types', 'json-schema.js')
      : '');
  if (!dshJsonSchema || !fs.existsSync(dshJsonSchema)) return;
  const mod = await import(pathToFileURL(dshJsonSchema).href);
  for (const schema of buildToolSchemas()) {
    mod.assertSupportedJsonSchema(schema.parameters);
  }
  mod.assertSupportedJsonSchema({ ...TOOL_OUTPUT_SCHEMA });
});

test('TK-197⑥ 首轮提示 token 计数：按 A3.1 度量口径（ceil(bytes/4)+4）登记 20 与 22 两组数值', () => {
  const measured = measureToolTokens();
  assert.equal(measured.groupCount, 22);
  assert.equal(measured.baselineGroupCount, 20);
  assert.equal(measured.opCount, 72);

  /* 口径与 dsh-token-meter 的 estimateToolsTokens 逐字同式。 */
  assert.equal(
    countToolTokens([{ name: 'x', description: 'y', parameters: { type: 'object' } }]),
    Math.ceil(JSON.stringify([{ name: 'x', description: 'y', parameters: { type: 'object' } }]).length / 4) + 4,
  );
  assert.equal(countToolTokens([]), 0, '空表计 0');

  /* 22 组必然比 20 组大：两组新工具是净增。 */
  assert.ok(measured.tokens22 > measured.tokens20, '22 组 token 必然多于 20 组');
  assert.ok(measured.schemaBytes22 > measured.schemaBytes20);
  assert.equal(
    measured.tokens22,
    Math.ceil(JSON.stringify(buildToolSchemas()).length / 4) + 4,
    'tokens22 与 buildToolSchemas() 的字节口径自洽',
  );

  /* 登记数值（供 NX-06 复测对照；数值变化须同步本断言与 worklog 台账）。
   * W6 TK-45/46/8/19：examples 描述对齐 + 同名参数并集（view 11 值、steps oneOf）+
   * tags/quiz/export 未实现标注后复算（20 组 4618→4825、22 组 5209→5417，净增 591→592）。
   * W19 ST-42（D-87 预授权钉值同步）：content 组补 lecture 别名说明后复算
   * （20 组 4825→4859、22 组 5417→5451，净增 592 不变）。W19 ST-44 再复算：edit.apply 的 op
   * 形状与 describe 口径说明进 schema（20 组 4859→5340、22 组 5451→5931；ceil 逐组取整后
   * 净增 592→591）。W19 ST-46：examples 组补 lecture/difficulty/limit/offset 与分页描述
   * （20 组 5340→5444、22 组 5931→6036，净增 591→592）。W19 ST-47：unified 的 offset
   * 续取参数（20 组 5444→5469、22 组 6036→6060，净增 592→591）。W19 ST-48：math.get
   * 口径说明进 content 组描述（20 组 5469→5483、22 组 6060→6074，净增 591 不变）。
   * W19 ST-49：stats 组描述补 lecturesRead/tags 口径（20 组 5483→5515、22 组 6074→6106）。
   * W19 ST-50：lookup 组描述补 locate 单份载荷/limit（20 组 5515→5526、22 组 6106→6117）。
   * W19 ST-52：data 组描述补 batch 摘要字段（20 组 5526→5550、22 组 6117→6141）。
   * W22 ST-56/ST-61（D-108 预授权钉值同步）：events/timeline 两账互指说明 + state.snapshot
   * tags 置空 reason 进工具描述后复算（20 组 5550→5572、22 组 6141→6177，净增 591→605）。
   * W22 ST-58（D-113 预授权钉值同步）：catalog/examples/stats/events/ai 五组单 action 摊平
   * （action 属性与 action default 不再进 schema）后复算（20 组 5572→5428、22 组 6177→6033，
   * 净增 605 不变；与 ST-54 difficulty 说明行同树实测）。
   * W22 ST-57 3d（D61 预授权钉值同步）：六条新 op 编进 catalog/content/wrongbook 三组尾部
   * （catalog 因此由单 action 变双 action、恢复 action 属性），tags/quiz 去掉「尚未实现」标注、
   * state/stats 改真实 tags 口径后复算（20 组 5428→5876、22 组 6033→6481，净增 605 不变）。
   * W23（D62 预授权钉值同步）：export 组描述改真实实现口径（run 已实现、print 仍骨架）
   * 后复算（20 组 5876→5882、22 组 6481→6487，净增 605 不变）。
   * W2（D-34/D-35/D-36 预授权）：data 组描述补 remove 确认、removeWhere 白名单、undo 全动作与
   * batch 幂等说明；W1/W2/W3 同批仍在改 schema/描述，**此处不再锁死中间 token 数值**。
   * 口径自洽与实测：tokens20/tokens22 由 measureToolTokens() 现算，代码冻结后由 W6 统一复算并
   * 同步 docs/spec/tool-token-ledger.md；本断言始终要求台账与实测一致，防止过期登记混绿。 */
  assert.ok(measured.tokens20 > 0, 'tokens20 由实测口径给出');
  assert.ok(measured.tokens22 > measured.tokens20, '22 组 token 含两组新工具必有净增');

  /* 工具面登记表：台账里登记的数值须与本处一致（防台账漂移）。 */
  const worklog = fs.readFileSync(path.join(ROOT, 'docs/spec/tool-token-ledger.md'), 'utf8');
  assert.match(worklog, new RegExp(`tokens22\\s*=\\s*${measured.tokens22}`), 'worklog 登记的 tokens22 与实测一致');
  assert.match(worklog, new RegExp(`tokens20\\s*=\\s*${measured.tokens20}`), 'worklog 登记的 tokens20 与实测一致');
});

test('TK-197⑦ 22 组工具面覆盖全部 tool-capable 操作（ST-59 后 tool 通道未编组清零）', () => {
  const toolCapable = ALL_MATH_LECTURE_OPERATION_SPECS.filter((op) => op.channels.includes('tool') && !op.internal).map(
    (op) => op.name,
  );
  const covered = new Set(TOOL_GROUPS.flatMap((group) => group.ops));
  const missing = toolCapable.filter((name) => !covered.has(name));
  /* ST-59（W22，D-115）：math.copy/math.zoom 去掉未编组的 tool 通道后，「声明 tool 通道但没编进
   * 工具分组」的操作清零——声明与编组自此一一对应，不再是「声明了却到不了」。 */
  assert.deepEqual(missing, [], '声明 tool 通道的操作全部编进工具分组');
  /* 这两条界面动作保留在注册表里（工具面不收），且只剩 rpc 通道。 */
  for (const name of ['math.copy', 'math.zoom']) {
    const op = ALL_MATH_LECTURE_OPERATION_SPECS.find((item) => item.name === name);
    assert.equal(op.channels.includes('tool'), false, `${name} 不再声明 tool 通道`);
    assert.equal(op.channels.includes('rpc'), true, `${name} 仍在 rpc 通道`);
  }
  /* 覆盖到的操作必须都在注册表里（不得凭空造操作名）。 */
  const names = new Set(ALL_MATH_LECTURE_OPERATION_SPECS.map((op) => op.name));
  for (const op of covered) assert.ok(names.has(op), `${op} 必须在注册表里`);
  /* NX 九条 host 半 + ui.result 都有归属（D160 的 22 组口径）。 */
  for (const spec of NX_OPERATION_SPECS) {
    if (spec.name === 'digest.renderCollection') continue;
    assert.ok(covered.has(spec.name), `NX 操作 ${spec.name} 必须在工具面里有归属`);
  }
});

test('TK-197⑧ 单 action 组恰为四组：参数面摊平、不带 action 可直接执行（ST-58 / ST-57 3d）', async () => {
  const single = TOOL_GROUPS.filter((group) => group.actions.length === 1).map((group) => group.name);
  assert.deepEqual(
    single,
    ['math_lecture_examples', 'math_lecture_stats', 'math_lecture_events', 'math_lecture_ai'],
    '单 action 组集合恰为审计 §8.3 余下四组（catalog 自 ST-57 3d 起有 list/chapter 两 action，退出单 action 面）',
  );

  /* 全组扫描：单 action 组无 action 属性/不要求 action；多 action 组 action 枚举逐字不变。 */
  for (const group of TOOL_GROUPS) {
    const params = toolParametersFor(group);
    assert.deepEqual(buildToolSchemas([group])[0].parameters, params, `${group.name} 的 schema 与参数表同源`);
    if (group.actions.length === 1) {
      assert.equal('action' in params.properties, false, `${group.name} 不输出 action 属性`);
      assert.equal(params.required, undefined, `${group.name} 不要求 action`);
      assert.equal(
        resolveToolAction(group, undefined).op,
        group.actions[0].op,
        `${group.name} 不带 action 解析到唯一操作`,
      );
      assert.equal(resolveToolAction(group, null).op, group.actions[0].op, `${group.name} 的 null 等同不带`);
      assert.equal(resolveToolAction(group, '').op, group.actions[0].op, `${group.name} 的空串等同不带`);
      assert.equal(
        resolveToolAction(group, group.actions[0].action).op,
        group.actions[0].op,
        `${group.name} 给唯一 action 名同样解析`,
      );
      continue;
    }
    assert.deepEqual(params.required, ['action'], `${group.name} 仍只约束 action`);
    assert.deepEqual(
      params.properties.action.enum,
      group.actions.map((item) => item.action),
      `${group.name} 的 action 枚举逐字取分组顺序`,
    );
  }

  /* 直接调用（不带 action）必须能派发到唯一操作：经 buildToolDefinitions 走 execute。 */
  const seen = [];
  const service = {
    operationBus: {
      async dispatch(envelope) {
        seen.push(envelope);
        return { ok: true, data: { ok: true } };
      },
    },
  };
  const defs = buildToolDefinitions(service);
  for (const name of single) {
    await defs.find((def) => def.name === name).execute({});
  }
  assert.deepEqual(
    seen.map((envelope) => envelope.op),
    ['query.examples', 'stats.overview', 'event.poll', 'ai.collect'],
    '不带 action 的调用按分组顺序派发到各自唯一操作',
  );
  /* 无成员参数时下发空 params（examples 例外：顶层 lecture 归并会构造空 filter）。 */
  const statsEnvelope = seen.find((envelope) => envelope.op === 'stats.overview');
  assert.equal(statsEnvelope.params && Object.keys(statsEnvelope.params).length, 0, '无成员参数时下发空 params');

  /* 单 action 不等于无参数：成员键照旧按 action.params 收窄后下发。 */
  await defs.find((def) => def.name === 'math_lecture_ai').execute({ include: ['marks'], limit: 5 });
  assert.deepEqual(
    seen[seen.length - 1].params,
    { include: ['marks'], limit: 5 },
    'ai.collect 的 include/limit 原样下发',
  );
  await defs.find((def) => def.name === 'math_lecture_examples').execute({ lecture: 'l2', limit: 3 });
  assert.deepEqual(
    seen[seen.length - 1].params,
    { filter: { lecture: 'l2' } },
    'examples 的顶层 lecture 归并进 filter（ST-46 口径不回归）；limit 只落在工具层分页投影，不进 wire',
  );
});
