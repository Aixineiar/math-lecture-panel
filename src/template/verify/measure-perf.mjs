/* 入口转发壳（TK-77）：脚本主体在 scripts/measure-perf.mjs。
 * npm scripts 与既有命令行入口路径保持稳定：node src/template/verify/measure-perf.mjs 仍可用。 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { main, resolveExecutable, buildSummary, parseArgs } from './scripts/measure-perf.mjs';

const __filename = fileURLToPath(import.meta.url);
export { main, resolveExecutable, buildSummary, parseArgs };

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
