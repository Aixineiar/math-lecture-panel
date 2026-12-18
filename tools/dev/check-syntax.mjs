/*
 * Type-check 等效门（TK-46 / TK-133）。
 * 本仓库为纯 JavaScript（ESM .mjs + 浏览器/宿主 loader .js），无 TS 边界；受本会话
 * symlink 特权限制，TypeScript(checkJs) 未在本地落位。本脚本以生态等效方式提供语法层门禁：
 * 递归遍历 src、tools/dev、tests 三根，对每个 .js/.mjs 跑 `node --check`，汇总通过/失败。
 * 排除项只写 node_modules 与 .tmp（同一机制；.tmp 是本机临时夹具目录，不进语法门）；
 * host vendor 镜像仍纳入语法门，复制损坏会在本门暴露（重复警告去重只在 ESLint 侧做，
 * 见 eslint.config.mjs）。
 * 入口可加载性由 tests/engineering/tk112-entrypoints.test.mjs 兜底。
 * 无产物：不修改任何源码，仅退出码 + 清单输出。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const SRC_DIRS = ['src', 'tools/dev', 'tests'].map((rel) => path.join(ROOT_DIR, rel));

const SKIP_DIRS = new Set(['node_modules', '.tmp']);

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full, out);
    } else if (/\.(js|mjs)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const files = SRC_DIRS.flatMap((dir) => walk(dir, []));
const failures = [];
let passed = 0;

for (const file of files) {
  const rel = path.relative(ROOT_DIR, file);
  const res = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (res.status === 0) {
    passed += 1;
  } else {
    failures.push({ rel, stderr: (res.stderr || res.stdout || '').trim() });
  }
}

console.log(`[typecheck:equiv] node --check 语法门: ${passed}/${files.length} 通过`);
for (const f of failures) {
  console.error(`  FAIL ${f.rel}`);
  for (const line of f.stderr.split(/\r?\n/).slice(0, 4)) console.error(`    ${line}`);
}

if (failures.length > 0) process.exit(1);
