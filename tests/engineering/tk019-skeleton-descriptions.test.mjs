/* TK-19（ST-57 3d 订正；W23/D62 再订正）：工具 description 的「未实现」标注只该落在仍是骨架的动作上。
 *
 * 历史：tags 五条与 quiz 三条原由 phase3-handlers 的 skeleton 兜底，TK-19 因此要求
 * tags / quiz / export 三组都写「尚未实现」并点明 capability-unsupported。ST-57 3a/3b 落
 * 真实 handler（D58/D59）后，tags/quiz 的标注变成假话——D61 §2.2 要求清掉，本用例随之反转：
 * export.run/print 仍是骨架（标注未实现＋回 capability-unsupported），tags/quiz 必须不再
 * 出现这两个字样（负向断言防标注回流），并写明已实现口径。
 * W23（D62）：export.run 落真实 handler，run 的标注改为已实现口径；export.print 仍骨架，
 * 标注只落在 print 的 action 级。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOL_GROUPS } from '../../src/math/tool-definitions.mjs';

const groupOf = (name) => TOOL_GROUPS.find((item) => item.name === name);

test('TK-19 未实现标注只落骨架动作：export.print 带标注、export.run 与 tags/quiz 已实现不再标注', () => {
  const exportGroup = groupOf('math_lecture_export');
  assert.ok(exportGroup, 'math_lecture_export 在工具面');
  assert.match(exportGroup.description, /尚未实现/, 'export 的 print 仍标注未实现');
  assert.match(exportGroup.description, /capability-unsupported/, 'export 写清骨架调用后果');
  assert.match(
    exportGroup.description,
    /action=print[\s\S]*尚未实现/,
    'print 的标注在 action 级（TK-8 之后同样未实现）',
  );

  /* W23/D62：run 已实现——写明产物目录与高风险确认，且 run 段内不得再出现骨架字样。 */
  const runClause = exportGroup.description.slice(0, exportGroup.description.indexOf('action=print'));
  assert.match(runClause, /action=run/, 'run 的说明在 print 之前');
  assert.match(runClause, /out\/export/, 'run 写明产物落 out/export/');
  assert.match(runClause, /acknowledge:true/, 'run 写明高风险确认');
  assert.doesNotMatch(runClause, /尚未实现|capability-unsupported/, 'run 已实现，不得再标未实现');

  /* 反向：五条标签与三条自测均已实现，描述里不得再出现「尚未实现 / capability-unsupported」，
   * 否则模型会按「缺能力」规划调用、反复撞错。 */
  for (const name of ['math_lecture_tags', 'math_lecture_quiz']) {
    const group = groupOf(name);
    assert.ok(group, `${name} 在工具面`);
    assert.doesNotMatch(group.description, /尚未实现/, `${name} 已实现，不得再标未实现`);
    assert.doesNotMatch(group.description, /capability-unsupported/, `${name} 已实现，不得再写骨架后果`);
  }
  assert.match(groupOf('math_lecture_tags').description, /五条均已实现/, 'tags 写明五条已实现');
  assert.match(groupOf('math_lecture_quiz').description, /三条均已实现/, 'quiz 写明三条已实现');
  /* 已实现口径也要写清：quiz 会话在进程内存、重启清空。 */
  assert.match(groupOf('math_lecture_quiz').description, /重启/, 'quiz 写明重启清空的内存语义');
});
