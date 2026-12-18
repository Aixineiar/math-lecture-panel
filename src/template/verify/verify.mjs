/* 入口转发壳（TK-77）：脚本主体在 scripts/verify.mjs。
 * npm scripts 与既有命令行入口路径保持稳定：node src/template/verify/verify.mjs 仍可用。 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { main, runVerify, classifyFigures, figKeys, parseArgs, resolveOriginalPath } from './scripts/verify.mjs';

const __filename = fileURLToPath(import.meta.url);
export { main, runVerify, classifyFigures, figKeys, parseArgs, resolveOriginalPath };

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
