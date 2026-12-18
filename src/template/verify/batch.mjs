/* 入口转发壳（TK-77）：脚本主体在 scripts/batch.mjs。
 * npm scripts 与既有命令行入口路径保持稳定：node src/template/verify/batch.mjs 仍可用。 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { main, parseArgs, resolveSourceDir, assertSourceDir, KNOWN_FLAGS, USAGE } from './scripts/batch.mjs';

const __filename = fileURLToPath(import.meta.url);
export { main, parseArgs, resolveSourceDir, assertSourceDir, KNOWN_FLAGS, USAGE };

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
