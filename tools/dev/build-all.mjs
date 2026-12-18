/* 兼容旧入口：把仓库根 src/content/ 的全部讲义构建为默认工作区 out/default。
 * 等价于 npm run build:all（package.json 直接调用 build-workspace.mjs）：
 *   --id default --name "高数讲义" --content src/content --out out
 * 不再清空整个根 out/，也不再在根 out/ 平铺 HTML；其他工作区与 sidecar 数据保留。
 * 用法：npm run build:all 或 node tools/dev/build-all.mjs。 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWorkspace } from './lib/workspace-build.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

try {
  const summary = buildWorkspace({
    id: 'default',
    name: '高数讲义',
    contentDir: path.join(ROOT, 'src', 'content'),
    outRoot: path.join(ROOT, 'out'),
    projectRoot: ROOT,
  });
  console.log(JSON.stringify(summary, null, 2));
} catch (err) {
  console.error(err && err.message ? err.message : String(err));
  process.exitCode = 2;
}
