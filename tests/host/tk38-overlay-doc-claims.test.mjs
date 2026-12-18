/* TK-38（D6-#3，批次6 非缺陷处置）：编辑/拖拽覆盖层「host 侧已实现写入、面板未接线、导出已实现」
 * 声明的可执行内容断言。核验卡: REVIEW-VERIFY TK-38（grep -rn 'edit-overlay\|drag-overlay' src/ + 文档比对）。
 *
 * 缺陷：host 有整套可写入的编辑/拖拽能力（edit.apply / edit.undo / edit.list / drag.apply / drag.list
 * 完整校验并写 sidecar），文档却称「仅契约与占位，不实现」「编辑与拖拽逻辑未实现」，AI 经
 * math_lecture_overlay 往 sidecar 写覆盖层而用户看不到任何效果。处置是**只改文档声明**（不修代码）：
 * 三处文档把 host 侧实现纳入声明矩阵、写明面板未接线；W23（D62）导出固化落真实 handler 后，
 * 原「导出仍 skeleton」口径同步反转为「已实现」。
 *
 * 口径以当前树实测为准（D-63③，卡面「实测区分」是基线期事实，TK-4/TK-5 已修）：
 *   - edit.apply 不带 expectedRevision 直接成功落盘（handler 内读当前 revision 提交）；
 *     带过期值回 math-lecture/revision-conflict；连续两条 op 累积在同一份 ops（不再丢第一条）。
 *   - drag.apply 落 drag-overlay.json 的 lectures（父级 container 校验 + 防环），不再抛 internal。
 *   - export.run 已接真实 handler（读覆盖层、重渲染 main 区、只写 out/export/ 新文件）。
 *   - 面板源片与构建产物对 edit-overlay / drag-overlay 零消费（未接线）。
 * 断言只认符号名与文档声明，不引用会随 TK-36 等改动漂移的 src 行号。
 * 不靠 gen-ai-docs --check（对纯文档恒绿）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const REQUIREMENTS = read('docs/requirements.md');
const RESERVED_README = read('schema/reserved/README.md');
const ZH_DOC = read('src/plugin/math-lecture/docs/DETAIL.zh.md');
const EN_DOC = read('src/plugin/math-lecture/docs/DETAIL.md');
const TASKS = read('docs/tasks.md');
const PHASE3 = read('src/math/phase3-handlers.mjs');

const count = (text, needle) => text.split(needle).length - 1;
/** 取 markdown 文本中 [from, to) 之间的切片；to 缺失时切到文末。 */
function sliceSection(text, from, to) {
  const start = text.indexOf(from);
  assert.ok(start >= 0, `文档缺小节标记 ${JSON.stringify(from)}`);
  const end = to ? text.indexOf(to, start) : text.length;
  assert.ok(!to || end > start, `小节 ${JSON.stringify(from)} 之后应还能找到 ${JSON.stringify(to)}`);
  return text.slice(start, to ? end : undefined);
}
const rowOf = (section, label) => {
  const line = section.split('\n').find((l) => l.startsWith(`| ${label} |`));
  assert.ok(line, `表格缺「${label}」行`);
  return line;
};

const SEC7 = sliceSection(REQUIREMENTS, '## 7. ', '## 8. ');
const SEC8 = sliceSection(REQUIREMENTS, '## 8. ', '## 9. ');
const ZH_RESERVED = sliceSection(ZH_DOC, '## 预留');
const EN_RESERVED = sliceSection(EN_DOC, '## Reserved features');

/* ---- 文档、代码、工具面三处口径一致：文档侧逐处断言 ---- */

test('TK-38: requirements §7 尾注 + §8 标题声明 host 已实现写入、面板未接线', () => {
  assert.match(SEC7, /host 侧写入已实现/, '§7 尾注应写明 host 侧写入已实现');
  assert.match(SEC7, /面板侧入口未接线/, '§7 尾注应写明面板侧入口未接线');

  const title = SEC8.split('\n')[0];
  assert.match(title, /host 侧已实现写入/, '§8 标题应写明编辑/拖拽 host 侧已实现写入');
  assert.match(title, /面板未接线/, '§8 标题应写见面板未接线');
  assert.doesNotMatch(title, /仅契约与占位，不实现/, '§8 不再宣称「仅契约与占位，不实现」');
  assert.equal(count(REQUIREMENTS, '仅契约与占位，不实现'), 0, '全档不得残留旧口径标题');
});

test('TK-38: requirements §8 四行逐行写实现现状（编辑/拖拽/导出均已实现）', () => {
  const ai = rowOf(SEC8, 'AI 总结');
  assert.match(ai, /ai\.collect/, 'AI 总结行应写明取数由 ai.collect 实现');
  assert.match(ai, /面板未接线/, 'AI 总结行应写见面板未接线');

  const edit = rowOf(SEC8, '编辑模式');
  assert.match(edit, /写入已实现/, '编辑模式行应明写「写入已实现」');
  assert.match(edit, /edit\.apply/, '编辑模式行应写明 edit.apply 已实现');
  assert.match(edit, /edit\.undo/, '编辑模式行应写明 edit.undo 已实现');
  assert.match(edit, /edit-overlay\.json/, '编辑模式行应写明落 edit-overlay.json');
  assert.match(edit, /面板未接线/, '编辑模式行应写见面板未接线');

  const drag = rowOf(SEC8, '多级拖拽');
  assert.match(drag, /写入已实现/, '拖拽行应明写「写入已实现」');
  assert.match(drag, /drag\.apply/, '拖拽行应写明 drag.apply 已实现');
  assert.match(drag, /drag-overlay\.json/, '拖拽行应写明落 drag-overlay.json');
  assert.match(drag, /面板未接线/, '拖拽行应写见面板未接线');

  const exportRow = rowOf(SEC8, '导出固化');
  assert.match(exportRow, /已实现：/, '导出固化行应明写「已实现」');
  assert.match(exportRow, /export\.run/, '导出固化行应写明 export.run');
  assert.match(exportRow, /out\/export/, '导出固化行应写明产物落 out/export/');
  assert.match(exportRow, /acknowledge:true/, '导出固化行应写明高风险确认');
  assert.match(exportRow, /原讲义与 `data\/` 不动/, '导出固化行应写明原件与数据不动');
  assert.doesNotMatch(exportRow, /仍是骨架|capability-unsupported/, '导出固化行不得再称骨架');
});

test('TK-38: requirements §8 尾注按当前实测写 expectedRevision 与连续写入行为', () => {
  assert.match(SEC8, /不带时按 handler 内读到的当前 revision 提交/, '应写明不带 expectedRevision 时的现行语义');
  assert.match(SEC8, /expectedRevision/, '应写明 expectedRevision 乐观并发');
  assert.match(SEC8, /revision-conflict/, '应写明值过期回 revision-conflict');
  assert.match(SEC8, /连续写入累积/, '应写明连续写入累积在同一份覆盖层（TK-5 修后行为）');
  assert.match(SEC8, /看不到呈现效果/, '应写明面板未接线时用户看不到呈现效果');
});

test('TK-38: DETAIL.zh 预留节按当前树口径写 host 已实现、面板零消费、export 已实现', () => {
  assert.match(ZH_RESERVED, /host 侧已实现编辑与拖拽覆盖层的写入/, '应写明 host 侧已实现写入');
  assert.match(ZH_RESERVED, /edit\.apply/, '应写明 edit.apply');
  assert.match(ZH_RESERVED, /drag\.apply/, '应写明 drag.apply');
  assert.match(ZH_RESERVED, /edit-overlay\.json/, '应写明落 edit-overlay.json');
  assert.match(ZH_RESERVED, /drag-overlay\.json/, '应写明落 drag-overlay.json');
  assert.match(ZH_RESERVED, /面板没有接线任何入口/, '应写见面板未接线');
  assert.match(ZH_RESERVED, /零消费/, '应写见面板对覆盖层零消费的核对依据');
  assert.match(ZH_RESERVED, /面板侧编辑与拖拽逻辑未实现/, '未实现限定在面板侧（host 侧已实现）');
  assert.equal(count(ZH_RESERVED, '编辑与拖拽逻辑未实现'), 1, '旧整体的「未实现」句应只剩面板侧限定的那一处');
  assert.match(ZH_RESERVED, /导出固化已实现/, '应写明导出固化已实现');
  assert.match(ZH_RESERVED, /out\/export/, '应写明产物落 out/export/');
  assert.match(ZH_RESERVED, /原讲义与 `data\/` 一律不动/, '应写明原件与数据不动');
  assert.doesNotMatch(ZH_RESERVED, /仍是骨架|capability-unsupported/, '不得再称导出骨架');
  assert.match(ZH_RESERVED, /禁用态占位/, '四个按钮的禁用态占位口径保留');
});

test('TK-38: DETAIL.md 英文镜像与 zh 同口径', () => {
  assert.match(EN_RESERVED, /The host side already implements the edit and drag overlay writes/);
  assert.match(EN_RESERVED, /edit-overlay\.json/, '应写明落 edit-overlay.json');
  assert.match(EN_RESERVED, /drag-overlay\.json/, '应写明落 drag-overlay.json');
  assert.match(EN_RESERVED, /The panel wires no entry point/, '应写见面板未接线');
  assert.match(EN_RESERVED, /zero .*edit-overlay.*drag-overlay.* consumers/, '应写见面板零消费的核对依据');
  assert.match(EN_RESERVED, /no edit or drag logic is implemented in the panel/, '未实现限定在 panel 侧');
  assert.equal(
    count(EN_RESERVED, 'no edit or drag logic is implemented'),
    1,
    '旧整体的未实现句应只剩 panel 侧限定的那一处',
  );
  assert.match(EN_RESERVED, /Export is implemented/, '应写明导出固化已实现');
  assert.match(EN_RESERVED, /out\/export/, '应写明产物落 out/export/');
  assert.doesNotMatch(EN_RESERVED, /remains a skeleton|capability-unsupported/, '不得再称导出骨架');
  assert.match(EN_RESERVED, /disabled placeholders/, '四个按钮的禁用态占位口径保留');
});

test('ST-34: edit-ops.schema.json title/description 口径＝host 写入已实现、面板编辑器 UI 未实现', () => {
  const schema = JSON.parse(read('schema/reserved/edit-ops.schema.json'));
  const title = schema.title;
  const desc = schema.description;

  assert.equal(typeof title, 'string');
  assert.equal(typeof desc, 'string');
  assert.match(title, /预留/, 'title 应保留预留契约定位');
  assert.match(title, /host 侧写入已实现/, 'title 应写明 host 侧写入已实现');
  assert.match(title, /面板编辑器 UI 未实现/, 'title 应把未实现限定在面板编辑器 UI');
  assert.doesNotMatch(title, /仅契约不实现编辑器/, 'title 不再整体宣称仅契约不实现编辑器');
  assert.doesNotMatch(title, /编辑器\s*(UI)?\s*已实现/, 'title 不得夸大为编辑器已实现');

  assert.match(desc, /host 侧写入已实现/, 'description 应写明 host 侧写入已实现');
  assert.match(desc, /面板编辑器 UI 未实现/, 'description 应把未实现限定在面板编辑器 UI');
  assert.match(desc, /edit\.apply/, 'description 应给出 host 写入入口');
  assert.match(desc, /edit-overlay\.json/, 'description 应写明结果落 sidecar edit-overlay.json');
  assert.match(desc, /export\.run` 已实现/, 'description 应写明导出固化已实现');
  assert.doesNotMatch(desc, /仍是骨架/, 'description 不得再称导出骨架');
  assert.doesNotMatch(desc, /仅契约不实现编辑器/, 'description 不再整体宣称仅契约不实现编辑器');
  assert.doesNotMatch(desc, /编辑器\s*(UI)?\s*已实现/, 'description 不得夸大为编辑器已实现');
});

test('TK-38: schema/reserved/README 范围与文件清单逐行同步实现现状', () => {
  assert.doesNotMatch(RESERVED_README, /不实现编辑器与拖拽逻辑/, 'README 不再宣称不实现编辑器与拖拽逻辑');
  assert.match(RESERVED_README, /编辑与拖拽的 host 侧写入已实现/, '范围段应写明 host 侧已实现');
  assert.match(RESERVED_README, /面板未接线任何入口/, '范围段应写见面板未接线');
  assert.match(RESERVED_README, /导出固化已实现/, '范围段应写明导出固化已实现');
  assert.doesNotMatch(RESERVED_README, /export\.run` 是骨架/, '范围段不得再称导出骨架');

  const rows = RESERVED_README.split('\n');
  const row = (label) => {
    const line = rows.find((l) => l.includes(`[${label}]`));
    assert.ok(line, `文件清单缺 ${label} 行`);
    return line;
  };
  assert.match(row('ai-data.schema.json'), /取数已实现/);
  assert.match(row('ai-data.schema.json'), /面板未接线/);
  assert.match(row('edit-ops.schema.json'), /写入已实现/, 'edit-ops 行应写明写入已实现');
  assert.match(row('edit-ops.schema.json'), /edit-overlay\.json/);
  assert.match(row('drag-overlay.schema.json'), /写入已实现/, 'drag-overlay 行应写明写入已实现');
  assert.match(row('drag-overlay.schema.json'), /drag-overlay\.json/);
  assert.match(row('export.schema.json'), /已实现/, 'export 行应写明已实现');
  assert.match(row('export.schema.json'), /out\/export/, 'export 行应写明产物落 out/export/');
});

test('TK-38: docs/tasks.md 预留接口节同口径（Lead D-64② 批准同批订正）', () => {
  const sec9 = sliceSection(TASKS, '## 9. ', '## 10. ');
  assert.doesNotMatch(sec9, /不接模型、不实现编辑器与拖拽逻辑/, 'tasks.md 不再整体宣称不实现编辑器与拖拽逻辑');
  assert.match(sec9, /host 侧写入已实现/, 'tasks.md 应补记 host 侧写入已实现');
  assert.match(sec9, /面板未接线/, 'tasks.md 应写明面板未接线');
  assert.match(sec9, /面板侧不实现编辑器与拖拽逻辑/, '未实现限定在面板侧');
  assert.match(sec9, /导出固化已实现/, 'tasks.md 应写明导出固化已实现');
  assert.doesNotMatch(sec9, /export\.run` 仍是骨架/, 'tasks.md 不得再称导出骨架');
  /* :108-111 的契约+占位 bullets 仍准确，逐条锁住不被顺手改掉。 */
  assert.match(sec9, /AI：取数契约 \+ 悬浮\/侧边切换占位/);
  assert.match(sec9, /编辑：全块级 CRUD\/类型转换\/LaTeX 编辑\/撤销栈契约 \+ 进入编辑按钮占位/);
  assert.match(sec9, /拖拽：多级覆盖层契约 \+ 手柄占位/);
  assert.match(sec9, /导出固化：覆盖层→HTML 契约 \+ 导出按钮占位/);
});

/* ---- 文档声明与代码面的事实一致（符号名锚点，不引用行号） ---- */

test('TK-38: 代码面 edit/drag 仍注册为写入 handler、export.run 已接真实 handler', () => {
  assert.match(PHASE3, /'edit\.apply':[^\n]*=>\s*editApply\(/, 'edit.apply 应仍由 editApply 承接');
  assert.match(PHASE3, /'edit\.undo':[^\n]*=>\s*editUndo\(/, 'edit.undo 应仍由 editUndo 承接');
  assert.match(PHASE3, /'drag\.apply':[^\n]*=>\s*dragApply\(/, 'drag.apply 应仍由 dragApply 承接');
  assert.match(
    PHASE3,
    /service\.store\.readContent\(params\.lecture\)/,
    'drag.apply 的块校验依赖 store.readContent（当前已存在）',
  );
  assert.match(PHASE3, /'export\.run':[^\n]*=>\s*exportRun\(/, 'export.run 应接真实 exportRun');
  assert.doesNotMatch(PHASE3, /'export\.run':\s*skeleton\(/, 'export.run 不得退回 skeleton');
  assert.doesNotMatch(PHASE3, /'edit\.apply':\s*skeleton\(/, 'edit.apply 不得退化为 skeleton');
  assert.doesNotMatch(PHASE3, /'drag\.apply':\s*skeleton\(/, 'drag.apply 不得退化为 skeleton');
});

test('TK-38: 面板侧对覆盖层零消费（「面板未接线」的可执行核对）', () => {
  const panelSrcDir = path.join(ROOT, 'src/plugin/math-lecture/src');
  const panelFiles = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && /\.(js|mjs|json)$/.test(entry.name)) panelFiles.push(full);
    }
  };
  walk(panelSrcDir);
  for (const extra of ['client.js', 'client.parts.json']) {
    const full = path.join(ROOT, 'src/plugin/math-lecture', extra);
    assert.ok(fs.existsSync(full), `面板构建产物应存在：${extra}`);
    panelFiles.push(full);
  }
  assert.ok(panelFiles.length >= 20, `面板源片与产物文件数过少（${panelFiles.length}），扫描面可疑`);
  const consumers = panelFiles
    .filter((file) => /edit-overlay|drag-overlay/.test(fs.readFileSync(file, 'utf8')))
    .map((file) => path.relative(ROOT, file));
  assert.deepEqual(
    consumers,
    [],
    `面板不得消费覆盖层 sidecar（文档声明「面板未接线」）；命中：${JSON.stringify(consumers)}`,
  );
});
