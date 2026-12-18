/* 为 npm 发布同步自包含数据：把仓库根 15 讲讲义、schema、LICENSE 复制进实际 bundle 包，
 * 并用工作区构建器把包内 content/ 构建为包内 out/default（dual 风格单文件）。
 * 源仓库 link: 安装仍读仓库根（默认值按运行形态切换）；安装态读包内 content/、schema/、out/default。
 * 只重置发布产物目录 src/plugin/math-lecture/out（静态发布物，不含用户数据）；不复制 data/sidecar
 * 或任何用户数据。用法：npm run bundle:sync（在仓库根执行）。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWorkspace } from './lib/workspace-build.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BUNDLE = path.join(ROOT, 'src', 'plugin', 'math-lecture');

function resetDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

function dirBytes(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += dirBytes(full);
    else if (entry.isFile()) total += fs.statSync(full).size;
  }
  return total;
}

try {
  const contentDst = path.join(BUNDLE, 'content');
  resetDir(contentDst);
  for (let n = 1; n <= 15; n += 1) {
    const key = 'l' + n;
    const src = path.join(ROOT, 'src', 'content', key, 'content.json');
    if (!fs.existsSync(src)) throw new Error('missing lecture content: ' + src);
    const dst = path.join(contentDst, key);
    fs.mkdirSync(dst, { recursive: true });
    fs.copyFileSync(src, path.join(dst, 'content.json'));
  }

  const schemaDst = path.join(BUNDLE, 'schema');
  resetDir(schemaDst);
  fs.cpSync(path.join(ROOT, 'schema'), schemaDst, { recursive: true });

  fs.copyFileSync(path.join(ROOT, 'LICENSE'), path.join(BUNDLE, 'LICENSE'));

  /* 发布产物目录是静态数据，可整体重置；工作区构建器在其内生成 out/default。 */
  const outDst = path.join(BUNDLE, 'out');
  resetDir(outDst);
  const summary = buildWorkspace({
    id: 'default',
    name: '高数讲义',
    contentDir: contentDst,
    outRoot: outDst,
    projectRoot: ROOT,
  });

  const index = JSON.parse(fs.readFileSync(path.join(outDst, 'default', 'data', 'manifest.json'), 'utf8'));
  console.log(
    JSON.stringify(
      {
        copiedContent: 15,
        schemaFiles: fs.readdirSync(schemaDst, { recursive: true }).length,
        builtLectures: index.lectures.length,
        outBytes: dirBytes(outDst),
        workspace: path.relative(ROOT, summary.workspaceDir).split(path.sep).join('/'),
      },
      null,
      2,
    ),
  );
} catch (err) {
  console.error(err && err.message ? err.message : String(err));
  process.exitCode = 2;
}
