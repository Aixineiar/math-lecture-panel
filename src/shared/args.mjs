/* 共享 CLI 参数解析（TK-67）。
 * 原五份内联解析：build.mjs / verify/scripts/verify.mjs / verify/scripts/batch.mjs /
 * verify/scripts/measure-perf.mjs / build/extract.mjs，口径统一为：
 *   - `--flag` 单独出现 → 布尔 true；
 *   - `--flag value`（value 不以 `--` 开头）→ 取值；
 *   - 其余非旗标参数收进 positional 数组，保持命令行顺序。
 * 各脚本按自身语义从 args.positional[0] 取位置参数、从旗标键取选项；本模块不做
 * 业务校验，解析失败/缺参由调用方按既有口径报错。 */
export function parseArgs(argv) {
  const out = { positional: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        out[key] = next;
        i += 1;
      } else {
        out[key] = true;
      }
    } else {
      out.positional.push(token);
    }
  }
  return out;
}
