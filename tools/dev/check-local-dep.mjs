/*
 * file: 本地依赖完整性核查（TK-93 / TK-47 / TK-109）。
 * 背景: 根 package.json 中 @deepseek-ai/dsh-typert-protocol 为 file: 协议；TK-103 起
 * 指向仓内 tools/vendor/dsh-typert-protocol 快照（含哈希清单），托管 CI 可解析。
 * 本脚本消除「无完整性核查」：
 *   - 解析 file: specifier，解析目录；
 *   - 遍历包内文件，逐文件 sha256，并对「相对路径|字节数|文件哈希」排序后计算清单哈希；
 *   - 第一比对：与 tools/dev/local-dep-manifest.json 记录值比对，不一致则退出 1；
 *   - 第二比对（TK-109）：require.resolve 项目内实际解析到的运行副本，计算同一清单哈希，
 *     与 vendor 目标清单比对，不一致（或运行副本缺失）即退出 1，兜住「快照已换、
 *     node_modules 未刷新」的漂移；
 *   - `node tools/dev/check-local-dep.mjs --record` 写入/刷新当前清单（人工核查后落盘）。
 * 升级 runbook 见 README.md「DSH 升级后刷新协议包快照」。
 * 只读: 不写宿主目录；除 --record 清单外不产生其他产物。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const MANIFEST_PATH = path.join(__dirname, 'local-dep-manifest.json');
const require = createRequire(path.join(ROOT, 'package.json'));

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function walk(dir, base, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(base, full).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      walk(full, base, out);
    } else {
      out.push({ rel, full });
    }
  }
  return out;
}

function resolveFileSpec(spec) {
  const target = spec.replace(/^file:/, '').trim();
  if (path.isAbsolute(target)) return target;
  return path.resolve(ROOT, target);
}

function inspectDep(name, spec, dirOverride) {
  const dir = dirOverride || resolveFileSpec(spec);
  if (!fs.existsSync(dir)) {
    return { name, spec, exists: false, dir };
  }
  const pkgPath = path.join(dir, 'package.json');
  let meta = {};
  if (fs.existsSync(pkgPath)) {
    meta = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  }
  const files = walk(dir, dir, []).sort((a, b) => a.rel.localeCompare(b.rel));
  const entries = files.map((f) => {
    const buf = fs.readFileSync(f.full);
    return { rel: f.rel, size: buf.length, sha256: sha256(buf) };
  });
  const manifestLine = entries.map((e) => `${e.rel}|${e.size}|${e.sha256}`).join('\n');
  const manifestSha256 = sha256(Buffer.from(manifestLine, 'utf8'));
  return {
    name,
    spec,
    exists: true,
    dir,
    packageName: meta.name,
    version: meta.version,
    license: meta.license,
    repository: meta.repository,
    fileCount: entries.length,
    manifestSha256,
    entries,
  };
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

// TK-109：定位 node_modules 中实际被加载的运行副本（优先 exports 暴露的 package.json，
// 否则从入口文件上溯到同名 package.json 所在目录）。
function resolveInstalledDir(name) {
  try {
    return path.dirname(require.resolve(`${name}/package.json`));
  } catch {
    // 继续走入口上溯兜底
  }
  try {
    let dir = path.dirname(require.resolve(name));
    while (dir !== path.dirname(dir)) {
      const pj = path.join(dir, 'package.json');
      if (fs.existsSync(pj)) {
        const meta = JSON.parse(fs.readFileSync(pj, 'utf8'));
        if (meta.name === name) return dir;
      }
      dir = path.dirname(dir);
    }
  } catch {
    // 未安装或不可解析
  }
  return null;
}
const fileDeps = Object.entries({ ...pkg.dependencies, ...pkg.devDependencies }).filter(([, v]) => /^file:/.test(v));

const inspect = fileDeps.map(([name, spec]) => inspectDep(name, spec));
const recordMode = process.argv.includes('--record');

for (const dep of inspect) {
  if (!dep.exists) {
    console.error(`MISSING ${dep.name}: ${dep.spec}`);
    process.exit(1);
  }
  console.log(`LOCAL ${dep.name}@${dep.version}  license=${dep.license}`);
  console.log(`  source: ${dep.repository?.url || '(无仓库声明)'}  (${dep.repository?.directory || ''})`);
  console.log(`  dir: ${dep.dir}`);
  console.log(`  files: ${dep.fileCount}  manifest sha256: ${dep.manifestSha256}`);
}

if (recordMode) {
  const recorded = inspect.map((dep) => ({
    name: dep.name,
    version: dep.version,
    license: dep.license,
    repository: dep.repository,
    spec: dep.spec,
    fileCount: dep.fileCount,
    manifestSha256: dep.manifestSha256,
    recordedAt: new Date().toISOString(),
  }));
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify({ dependencies: recorded }, null, 2) + '\n');
  console.log(`\n[record] 清单已写入: ${path.relative(ROOT, MANIFEST_PATH)}`);
} else {
  if (!fs.existsSync(MANIFEST_PATH)) {
    console.error('\n[verify] 未找到本地依赖清单；请先人工核查后以 --record 落盘。');
    process.exit(1);
  }
  const expected = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const expectedMap = new Map(expected.dependencies.map((d) => [d.name, d]));
  let mismatch = false;
  for (const dep of inspect) {
    const exp = expectedMap.get(dep.name);
    if (!exp) {
      console.error(`[verify] 清单缺少 ${dep.name}`);
      mismatch = true;
      continue;
    }
    if (exp.manifestSha256 !== dep.manifestSha256 || exp.fileCount !== dep.fileCount) {
      mismatch = true;
      console.error(
        `[verify] 不匹配 ${dep.name}: 记录 sha256=${exp.manifestSha256} files=${exp.fileCount}; ` +
          `当前 sha256=${dep.manifestSha256} files=${dep.fileCount}`,
      );
    } else {
      console.log(`[verify] 一致 ${dep.name}@${dep.version}`);
    }
  }

  // TK-109 第二比对：运行副本（require.resolve 实际解析路径）vs vendor 目标清单。
  for (const dep of inspect) {
    const installedDir = resolveInstalledDir(dep.name);
    if (!installedDir) {
      console.error(`[runtime] ${dep.name}: 运行副本不可解析，请先 pnpm install 刷新 node_modules`);
      mismatch = true;
      continue;
    }
    const running = inspectDep(dep.name, dep.spec, installedDir);
    if (!running.exists || running.manifestSha256 !== dep.manifestSha256) {
      mismatch = true;
      console.error(
        `[runtime] 不匹配 ${dep.name}: vendor sha256=${dep.manifestSha256}; ` +
          `运行副本 sha256=${running.manifestSha256 || '(缺失)'} dir=${installedDir}；` +
          `DSH 升级或快照变更后须 pnpm install 刷新 file: 快照`,
      );
    } else {
      console.log(`[runtime] 一致 ${dep.name}: ${installedDir}`);
    }
  }
  if (mismatch) process.exit(1);
}
