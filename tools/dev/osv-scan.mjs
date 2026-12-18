/*
 * OSV 补充 CVE 扫描（TK-47，等效 osv-scanner）。
 * 背景: 本环境无 osv-scanner 二进制、npm 无对应包；改用 OSV 官方 API
 * （https://api.osv.dev/v1/query，Google 维护的开源漏洞库，与 pnpm audit 的 GHSA 镜像互补）。
 * 口径: 遍历根 package.json 的 dependencies 与 devDependencies；
 *   - registry 依赖（语义版本）逐个查 OSV；
 *   - file:/link: 本地依赖不进网络查询，单列「人工核查」（见 TK-93 哈希核查脚本）。
 * 无产物：不修改依赖与源码，仅打印汇总清单；退出码 0（有漏洞不阻断，记录供回填）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const OSV_URL = 'https://api.osv.dev/v1/query';

function collectDeps() {
  const out = [];
  for (const [name, version] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
    const kind = Object.prototype.hasOwnProperty.call(pkg.dependencies, name) ? 'prod' : 'dev';
    if (/^(file:|link:|git\+|workspace:)/.test(version)) {
      out.push({ name, version, kind, local: true });
    } else {
      out.push({ name, version, kind, local: false });
    }
  }
  return out;
}

async function queryOsv(name, version) {
  const res = await fetch(OSV_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ package: { name }, version }),
  });
  if (!res.ok) throw new Error(`OSV HTTP ${res.status}`);
  const json = await res.json();
  return json.vulns || [];
}

const deps = collectDeps();
const local = deps.filter((d) => d.local);
const registry = deps.filter((d) => !d.local);

const findings = [];
let scanned = 0;
for (const dep of registry) {
  try {
    scanned += 1;
    const vulns = await queryOsv(dep.name, dep.version);
    for (const v of vulns) {
      findings.push({
        name: dep.name,
        version: dep.version,
        kind: dep.kind,
        id: v.id,
        summary: v.summary || '',
        severity: (v.severity || []).map((s) => s.type).join(','),
        modified: v.modified || '',
      });
    }
  } catch (err) {
    findings.push({ name: dep.name, version: dep.version, kind: dep.kind, error: String(err.message || err) });
  }
}

console.log(`[osv] registry 依赖扫描: ${scanned} 个；本地 file: 依赖（人工核查）: ${local.length} 个`);
for (const d of local) {
  console.log(`  LOCAL ${d.kind} ${d.name}@${d.version}`);
}
if (findings.length === 0) {
  console.log('[osv] 未命中已知漏洞。');
} else {
  console.log(`[osv] 命中 ${findings.length} 条:`);
  for (const f of findings) {
    if (f.error) {
      console.log(`  ERROR ${f.name}@${f.version}: ${f.error}`);
    } else {
      console.log(`  ${f.id}  [${f.kind}] ${f.name}@${f.version}  ${f.summary}`);
    }
  }
}
