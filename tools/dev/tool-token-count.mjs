/* TK-197：22 工具首轮提示 token 计数（AIAPI A3.1 度量口径）。
 *
 * 口径来源：@deepseek-ai/dsh-token-meter/src/estimate.ts 的 estimateToolsTokens——
 * `ceil(JSON.stringify(tools).length / 4) + 4`（CHARS_PER_TOKEN=4，BLOCK_OVERHEAD=4）。
 * 计数输入就是模型看到的工具 schema 数组（name/description/parameters 三字段），
 * 与 host 注册时交给 ctx.tools.register 的定义同源（src/math/tool-definitions.mjs）。
 *
 * 用法：
 *   node tools/dev/tool-token-count.mjs            打印 22 组与基线 20 组的计数
 *   node tools/dev/tool-token-count.mjs --json     机读输出（测试与 NX-06 复测共用）
 *
 * NX-06 订正（D165 订正③）：estimateToolsTokens 的分子是 JSON.stringify(tools).length，
 * 即 **UTF-16 码元数**，不是 UTF-8 字节数。两者对中文描述差别明显（22 组码元 20820／
 * UTF-8 字节 24212）。本工具同时输出 schemaCodeUnits22/20（度量真正用的口径）与
 * schemaBytes22/20（UTF-8 字节，仅供体积参考），字段名不再把码元叫成「字节」。
 * 退出码：0=正常；1=分组数不是 22（棘轮被破坏）。
 */
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildToolSchemas, TOOL_GROUPS, TOOL_GROUP_STATS } from '../../src/math/tool-definitions.mjs';

/* 基线：§2.8 新增两组之前的 20 组（A3.2 表逐条，不含 timeline/collection 两组）。 */
const BASELINE_20 = TOOL_GROUPS.filter(
  (group) => group.name !== 'math_lecture_timeline' && group.name !== 'math_lecture_collection',
);

/* A3.1 度量口径（与 dsh-token-meter 的 estimateToolsTokens 逐字同式）。 */
export function countToolTokens(schemas) {
  if (!Array.isArray(schemas) || schemas.length === 0) return 0;
  return Math.ceil(JSON.stringify(schemas).length / 4) + 4;
}

export function measureToolTokens() {
  const current = buildToolSchemas();
  const baseline = buildToolSchemas(BASELINE_20);
  return {
    groupCount: current.length,
    opCount: TOOL_GROUP_STATS.opCount,
    baselineGroupCount: baseline.length,
    tokens22: countToolTokens(current),
    tokens20: countToolTokens(baseline),
    /* A3.1 分子口径：JSON.stringify(...).length＝UTF-16 码元数（D165 订正③）。 */
    schemaCodeUnits22: JSON.stringify(current).length,
    schemaCodeUnits20: JSON.stringify(baseline).length,
    schemaBytes22: Buffer.byteLength(JSON.stringify(current), 'utf8'),
    schemaBytes20: Buffer.byteLength(JSON.stringify(baseline), 'utf8'),
  };
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  const result = measureToolTokens();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(result));
  } else {
    console.log(
      `[tool-token] groups=${result.groupCount} ops=${result.opCount} (baseline ${result.baselineGroupCount})`,
    );
    console.log(
      `[tool-token] tokens20=${result.tokens20} codeUnits20=${result.schemaCodeUnits20} bytes20=${result.schemaBytes20}`,
    );
    console.log(
      `[tool-token] tokens22=${result.tokens22} codeUnits22=${result.schemaCodeUnits22} bytes22=${result.schemaBytes22}`,
    );
    console.log(`[tool-token] delta=${result.tokens22 - result.tokens20} tokens`);
  }
  if (result.groupCount !== 22) {
    console.error(`[tool-token] tool group count must be 22, got ${result.groupCount}`);
    process.exitCode = 1;
  }
}
