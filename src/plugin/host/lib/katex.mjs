/* 包内 KaTeX 入口（TK-27 / D11-#1）：vendor/template/build/katex.mjs 是源的字节相等镜像，
 * 源的 KATEX_DIST 默认锚点（模块位置上溯三级到 node_modules）只在仓库原位布局下成立；
 * 异目录安装后 katex 被提升到安装根 node_modules，默认锚点读不到 katex.min.css。
 * 这里用 createRequire 从本模块位置解析 katex 依赖的实际安装位置，显式传给 buildCssSubset，
 * link 与异目录 pack 两种形态都解析到同一份 dist。renderFragment 透传，产物与源实现逐字一致。 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { renderFragment, buildCssSubset as buildCssSubsetWithDist } from '../vendor/template/build/katex.mjs';

const require = createRequire(import.meta.url);
/* require.resolve('katex') 落 dist/katex.js（katex 包 main 与 exports '.'），dirname 即 dist。 */
export const KATEX_DIST = path.dirname(require.resolve('katex'));

export { renderFragment };

export function buildCssSubset(usedClasses) {
  return buildCssSubsetWithDist(usedClasses, KATEX_DIST);
}
