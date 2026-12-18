/* 构建产物静态核验：与原件比对 + 块清单一致性 + 缺图清单核对。
 * 用法：node verify.mjs --source <原件.html> --rebuilt <产物.html>
 *         --manifest <manifest.json> --missing <missing-figures.json> [--label l3] [--out report.json]
 * 核验口径：C1–C6 教学保真检查与 B1–B4 结构一致性检查，实现见本文件 checks 注册表。
 *
 * 本文件为脚本主体；根目录 verify.mjs 为入口转发壳（TK-77 目录重排，npm 入口路径保持稳定）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'node-html-parser';
import { extractTokens, diffTokens, hashTokens } from '../../build/normalize.mjs';
import { checkAll } from '../../styles/compose-css.mjs';
import { figKeys } from '../../../shared/constants.mjs';
import { parseArgs } from '../../../shared/args.mjs';
import { readJson } from '../../../shared/read-json.mjs';
import { BRIDGE_CONTRACT, bridgeCapabilities, payloadParts } from '../../../shared/bridge-contract.mjs';
import { originalCandidates } from '../../../shared/source-candidates.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(__dirname, '../../../..');

export { figKeys };
export { parseArgs };

/* ── 桥契约一致性门禁（TK-14 防回归）─────────────────────────────────
 * 中央表（shared/bridge-contract.mjs）为权威来源；schema 枚举/载荷/能力必须逐项一致，
 * 任一漂移（类型集合、能力标志、必需/可选载荷键、载荷属性集合）返回问题清单，
 * verify 主流程据此退出 2。桥脚本由构建期注入中央表，不在此重复登记第二份枚举。 */
function checkBridgeContract(schema) {
  const problems = [];
  const contractTypes = BRIDGE_CONTRACT.messages.map((m) => m.type).sort();
  const schemaTypes = [...(schema.properties.type.enum || [])].sort();
  if (JSON.stringify(contractTypes) !== JSON.stringify(schemaTypes)) {
    problems.push(`消息类型集合漂移：中央表 ${contractTypes.join(', ')} / schema ${schemaTypes.join(', ')}`);
  }

  const readyBranch = (schema.allOf || []).find((b) => b.if.properties.type.const === 'ready');
  const capSchema = (readyBranch && readyBranch.then.properties.payload.properties.capabilities.items.enum) || [];
  const capContract = bridgeCapabilities().sort();
  if (JSON.stringify([...capSchema].sort()) !== JSON.stringify(capContract)) {
    problems.push(`能力标志集合漂移：中央表 ${capContract.join(', ')} / schema ${[...capSchema].join(', ')}`);
  }

  for (const m of BRIDGE_CONTRACT.messages) {
    const branch = (schema.allOf || []).find((b) => b.if.properties.type.const === m.type);
    if (!branch) {
      problems.push(`schema 缺消息分支 ${m.type}`);
      continue;
    }
    const payload = branch.then.properties.payload || {};
    const { required, optional } = payloadParts(m);
    const schemaRequired = [...(payload.required || [])].sort();
    if (JSON.stringify(schemaRequired) !== JSON.stringify([...required].sort())) {
      problems.push(
        `${m.type} 必需载荷键漂移：中央表 [${required.join(', ')}] / schema [${schemaRequired.join(', ')}]`,
      );
    }
    const schemaProps = Object.keys(payload.properties || {}).sort();
    const sharedProps = [...required, ...optional].sort();
    if (JSON.stringify(schemaProps) !== JSON.stringify(sharedProps)) {
      problems.push(`${m.type} 载荷属性漂移：中央表 [${sharedProps.join(', ')}] / schema [${schemaProps.join(', ')}]`);
    }
  }
  return problems;
}

/* ── 两棵树块集一致性门禁（TK-51② 长期门禁）─────────────────────────
 * 逐讲比较 src/content/lN/content.json 与 out/data/manifest-lN.json 的块 id 集合：
 * 任一侧多块/少块即红，退出码 2。能力边界（写在门禁里，防误读）：
 *   只抓「两棵树不同源」——src/content 在 out/ 构建之后被重抽/还原时块集不等；
 *   抓不到「两棵树都陈旧」——同一旧源的两棵树集合相等，陈旧与否要对照上游原件，不在本门禁范围。
 * out/ 是 gitignored 构建产物：未构建（无清单）的讲次没有可比对对象，计入覆盖度（n/m）不判红，
 * 由 verify 既有「清单/产物不存在」前置继续把关；已发布索引（out/data/manifest.json）登记的讲次
 * 若缺 per-lecture 清单，则属产物不完整，判红。
 * 生命周期例外：batch 重建时 src/content 先于 out/ 更新、已发布清单必然暂时落后，verify 被 batch
 * 以 out/data/.batch-lN 暂存清单调用时不比已发布树（该时点的差异是重建预期中间态）；批次发布后
 * 由 npm run verify 把关。
 * 返回 problems（不一致/缺失清单）、skipped（无清单未比对）、contentKeys（源树讲次）、compared。 */
export function checkTreeAlignment({ root = ROOT } = {}) {
  const problems = [];
  const compared = [];
  const skipped = [];
  const contentDir = path.join(root, 'src/content');
  const dataDir = path.join(root, 'out/data');

  let contentKeys = [];
  if (fs.existsSync(contentDir)) {
    contentKeys = fs
      .readdirSync(contentDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^l\d+$/.test(d.name))
      .map((d) => d.name)
      .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  }

  /* 已发布索引登记了某讲 → 该讲的 per-lecture 清单必须存在、src/content 必须有对应内容。 */
  const index = readJson(path.join(dataDir, 'manifest.json'), null);
  const indexed = index && Array.isArray(index.lectures) ? index.lectures.map((l) => l.key) : [];
  for (const key of indexed) {
    if (!fs.existsSync(path.join(dataDir, `manifest-${key}.json`))) {
      problems.push(`${key}: out/data/manifest-${key}.json 缺失（manifest.json 索引已登记该讲）`);
    } else if (!fs.existsSync(path.join(contentDir, key, 'content.json'))) {
      problems.push(`${key}: src/content/${key}/content.json 缺失（out/data 已发布该讲清单）`);
    }
  }

  for (const key of contentKeys) {
    const contentPath = path.join(contentDir, key, 'content.json');
    const manifestPath = path.join(dataDir, `manifest-${key}.json`);
    if (!fs.existsSync(manifestPath)) {
      skipped.push(key);
      continue;
    }
    const content = readJson(contentPath, null);
    const manifest = readJson(manifestPath, null);
    if (!content || !Array.isArray(content.blocks)) {
      problems.push(`${key}: src/content/${key}/content.json 不可读或缺 blocks`);
      continue;
    }
    if (!manifest || !Array.isArray(manifest.blocks)) {
      problems.push(`${key}: out/data/manifest-${key}.json 不可读或缺 blocks`);
      continue;
    }
    const srcIds = content.blocks.map((b) => b.id);
    const outIds = manifest.blocks.map((b) => b.id);
    const srcSet = new Set(srcIds);
    const outSet = new Set(outIds);
    const onlySrc = [...srcSet].filter((id) => !outSet.has(id));
    const onlyOut = [...outSet].filter((id) => !srcSet.has(id));
    if (srcIds.length !== outIds.length || onlySrc.length || onlyOut.length) {
      const fmt = (list) => `[${list.slice(0, 8).join(', ')}${list.length > 8 ? ', …' : ''}]`;
      problems.push(
        `${key}: 块 id 集合不一致（src ${srcIds.length} / out ${outIds.length}` +
          `${onlySrc.length ? `；仅 src 有 ${fmt(onlySrc)}` : ''}${onlyOut.length ? `；仅 out 有 ${fmt(onlyOut)}` : ''}）`,
      );
    }
    compared.push(key);
  }

  return { problems, compared, skipped, contentKeys };
}

/* 图号分类（TK-105/110 / D12-#1）：原件中已以内嵌 <img> 出现的图号归入 embedded，
 * 不计入缺图集合 missing；缺图占位框/缺图清单断言只对 missing 生效。 */
export function classifyFigures(origMain) {
  const all = figKeys(origMain.text);
  const embedded = new Set();
  for (const img of origMain.querySelectorAll('img')) {
    const alt = `${img.getAttribute('alt') || ''} ${img.getAttribute('title') || ''} ${img.getAttribute('src') || ''}`;
    for (const k of figKeys(alt)) embedded.add(k);
  }
  const missing = new Set(all.filter((k) => !embedded.has(k)));
  return { all: new Set(all), embedded, missing };
}

function mainOf(doc) {
  return doc.querySelector('main') || doc.querySelector('body') || doc;
}

export function runVerify({ origHtml, builtHtml, manifest, missing, label }) {
  const origDoc = parse(origHtml);
  const builtDoc = parse(builtHtml);
  const origMain = mainOf(origDoc);
  const builtMain = mainOf(builtDoc);

  const origTokens = extractTokens(origMain, 'source');
  const builtTokens = extractTokens(builtMain, 'rendered');
  const manifestBlocks = (manifest && manifest.blocks) || [];
  const figures = (missing && missing.figures) || [];
  const manifestIds = new Set(manifestBlocks.map((b) => b.id));

  const checks = [];

  /* C1 教学内容 LCS 序列对齐比对（位置先对齐再比 token——TK-105/110；措辞统一 TK-71） */
  const diffs = diffTokens(origTokens, builtTokens);
  checks.push({
    id: 'C1',
    name: '教学内容零丢失（LCS 序列对齐比对）',
    pass: diffs.length === 0,
    detail: { sourceTokens: origTokens.length, rebuiltTokens: builtTokens.length, diffs: diffs.slice(0, 50) },
  });

  /* C2 公式源可回读：data-latex 主路径 + annotation MathML 备选分支（TK-17 / D3-#5） */
  const mathEls = builtMain.querySelectorAll('[data-latex]');
  const annotationEls = builtMain.querySelectorAll('annotation[encoding*="x-tex" i]');
  const emptyLatex = [...mathEls].filter((el) => !el.getAttribute('data-latex').trim());
  checks.push({
    id: 'C2',
    name: '公式源可回读（data-latex / annotation 备选）',
    pass: emptyLatex.length === 0,
    detail: {
      renderedMathElements: mathEls.length,
      annotationElements: annotationEls.length,
      emptyLatex: emptyLatex.map((el) => el.getAttribute('data-block-id') || el.getAttribute('data-block-type') || '?'),
    },
  });

  /* C3 例题编号保留 */
  const origLabels = [...origMain.querySelectorAll('.ex-title')].map((el) => el.text.trim());
  const builtLabels = [...builtMain.querySelectorAll('.ex-title')].map((el) => el.text.trim());
  const labelMissing = origLabels.filter((l) => !builtLabels.includes(l));
  checks.push({
    id: 'C3',
    name: '例题编号保留',
    pass: labelMissing.length === 0,
    detail: { origCount: origLabels.length, rebuiltCount: builtLabels.length, missing: labelMissing },
  });

  /* C4 图引用保留与占位框：仅对未内嵌（missing）图号断言 */
  const cls = classifyFigures(origMain);
  const placeholderEls = builtMain.querySelectorAll('figure.mlp-figure');
  const placeholderKeys = new Set();
  for (const el of placeholderEls) {
    for (const k of figKeys(el.getAttribute('data-fig') || el.text)) placeholderKeys.add(k);
  }
  const missingPlaceholders = [...cls.missing].filter((k) => !placeholderKeys.has(k));
  checks.push({
    id: 'C4',
    name: '图引用保留与占位框',
    pass: missingPlaceholders.length === 0,
    detail: {
      origFigures: [...cls.missing].length,
      embeddedFigures: [...cls.embedded],
      placeholders: placeholderEls.length,
      missingPlaceholders,
    },
  });

  /* C5 缺图清单完整 + blockId 存在性/分组一致性（TK-106/111 / D12-#2）。
   * 契约：一个占位块可承载同组多个图号（blockId 一对多为设计）；
   * 拦截项：blockId 缺失、指向不存在块、同一图号重复登记、图号与所属块清单不符。 */
  const listedKeys = figures.map((f) => f.figure);
  const unlisted = [...cls.missing].filter((k) => !listedKeys.includes(k));
  const missingBlockId = figures.filter((f) => !(f.blockId && String(f.blockId).trim())).map((f) => f.figure);
  const unknownBlockId = figures.filter((f) => f.blockId && !manifestIds.has(f.blockId)).map((f) => f.blockId);
  const figureCount = new Map();
  for (const f of figures) figureCount.set(f.figure, (figureCount.get(f.figure) || 0) + 1);
  const duplicateFigures = [...figureCount.entries()].filter(([, n]) => n > 1).map(([k]) => k);
  const blockFigures = new Map(manifestBlocks.map((b) => [b.id, (b.data && b.data.figures) || []]));
  const mismatchBlockFigures = figures
    .filter((f) => {
      if (!f.blockId || !manifestIds.has(f.blockId)) return false;
      const figs = blockFigures.get(f.blockId);
      return Array.isArray(figs) && figs.length > 0 && !figs.includes(f.figure);
    })
    .map((f) => `${f.figure}@${f.blockId}`);
  checks.push({
    id: 'C5',
    name: '缺图清单完整（blockId 存在且分组一致）',
    pass:
      unlisted.length === 0 &&
      missingBlockId.length === 0 &&
      unknownBlockId.length === 0 &&
      duplicateFigures.length === 0 &&
      mismatchBlockFigures.length === 0,
    detail: {
      listed: listedKeys.length,
      missing: [...cls.missing],
      unlisted,
      missingBlockId,
      unknownBlockId,
      duplicateFigures,
      mismatchBlockFigures,
      figures,
    },
  });

  /* C6 内嵌图片保留：比对原件与重构件正文的 <img> 元素计数（只数 <img>，占位框不计入） */
  const origImgs = origMain.querySelectorAll('img').length;
  const builtImgs = builtMain.querySelectorAll('img').length;
  checks.push({
    id: 'C6',
    name: '内嵌图片保留',
    pass: builtImgs >= origImgs,
    detail: { origImgs, rebuiltImgs: builtImgs },
  });

  /* B1 块 id 唯一（manifest 侧；按钮等控件携带的 data-block-id 为回链标记，不计入块唯一性） */
  const manifestIdList = manifestBlocks.map((b) => b.id);
  const dupIds = manifestIdList.filter((id, i) => manifestIdList.indexOf(id) !== i);
  checks.push({
    id: 'B1',
    name: '块 id 唯一',
    pass: dupIds.length === 0,
    detail: { blockCount: manifestIdList.length, duplicateIds: [...new Set(dupIds)] },
  });

  /* B2 产物结构完整：选题 / 例题 / 解析三类块齐全 */
  const builtTypes = new Set(
    [...builtMain.querySelectorAll('[data-block-type]')].map((el) => el.getAttribute('data-block-type')),
  );
  const missingTypes = ['card', 'example', 'answer'].filter((t) => !builtTypes.has(t));
  checks.push({
    id: 'B2',
    name: '产物结构完整（选题/例题/解析）',
    pass: missingTypes.length === 0,
    detail: { builtTypes: [...builtTypes], missingTypes },
  });

  /* B3 块 id 与 manifest 对齐 */
  const manifestIdsAll = new Set(manifestBlocks.map((b) => b.id));
  const builtIds = [...builtMain.querySelectorAll('[data-block-id]')].map((el) => el.getAttribute('data-block-id'));
  const builtIdSet = new Set(builtIds);
  const notInManifest = [...builtIdSet].filter((id) => !manifestIdsAll.has(id));
  const notInBuilt = [...manifestIdsAll].filter((id) => !builtIdSet.has(id));
  checks.push({
    id: 'B3',
    name: '块 id 与 manifest 对齐',
    pass: notInManifest.length === 0 && notInBuilt.length === 0,
    detail: { notInManifest, notInBuilt },
  });

  /* B4 块内容哈希一致（按 manifest 块逐个重算；跳过嵌套子块，父块只算自身内容） */
  const hashMismatch = [];
  for (const meta of manifestBlocks) {
    const el = builtMain.querySelector(`[data-block-id="${meta.id}"]`);
    if (!el) {
      hashMismatch.push(meta.id);
      continue;
    }
    const tokens = extractTokens(el, 'rendered', { excludeNestedBlocks: true });
    if (meta.contentHash && hashTokens(tokens) !== meta.contentHash) hashMismatch.push(meta.id);
  }
  checks.push({
    id: 'B4',
    name: '块内容哈希一致',
    pass: hashMismatch.length === 0,
    detail: { hashMismatch },
  });

  return {
    label: label || 'lecture',
    source: undefined,
    rebuilt: undefined,
    generatedAt: new Date().toISOString(),
    checks,
  };
}

/* 原件快照候选位置由 shared/source-candidates.mjs 单源供给（TK-160）。 */

/* 原件路径解析：显式参数/环境变量优先；未传时按候选链探测首个存在者；
 * 全部缺失返回首个候选，由调用方受控报错。 */
export function resolveOriginalPath(explicit, basename) {
  if (explicit) return path.resolve(explicit);
  const candidates = originalCandidates(ROOT, basename);
  for (const p of candidates) if (fs.existsSync(p)) return p;
  return candidates[0];
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);

  const styleProblems = checkAll();
  if (styleProblems.length) {
    console.error('风格层未同步，核验中止：\n' + styleProblems.join('\n'));
    process.exit(2);
  }

  /* 桥契约一致性门禁：中央表 ↔ schema 漂移即中止（TK-14）。 */
  const contractSchema = readJson(path.join(ROOT, 'schema/bridge-protocol.schema.json'));
  const contractProblems = checkBridgeContract(contractSchema);
  if (contractProblems.length) {
    console.error('桥契约与中央表漂移，核验中止：\n' + contractProblems.join('\n'));
    process.exit(2);
  }

  /* 两棵树块集一致性门禁（TK-51②）：src/content ↔ out/data 逐讲比对。
   * batch 重建中间态（manifest 指向 out/data/.batch-lN 暂存清单）不比已发布树，批次发布后由本门禁把关。 */
  const batchStage = /[\\/]\.batch-l\d+[\\/]/.test(path.resolve(args.manifest || ''));
  if (!batchStage) {
    const tree = checkTreeAlignment();
    const cov = `${tree.compared.length}/${tree.contentKeys.length}`;
    const boundary = '能力边界：只抓两树不同源，两树同时陈旧时比对仍通过';
    const label = `T1 两棵树块集一致（src/content ↔ out/data，已比对 ${cov} 讲；${boundary}）`;
    if (tree.problems.length) {
      console.error(`✗ ${label}`);
      for (const p of tree.problems) console.error('  ', p);
      process.exit(2);
    }
    console.log(`✓ ${label}`);
  }

  /* 默认目标（与 build 默认 --content l3 对齐）：未显式传参时核验第 3 讲样张。
   * missing 默认指单讲 build 产出的 per-lecture missing-figures-l3.json（TK-16 / D3-#2）；
   * 全局 missing-figures.json 仅由 batch 聚合写出，不作单讲默认核验目标。 */
  const defaults = {
    sourceBasename: '第3讲_一元函数微分学的概念_v3.html',
    rebuilt: path.join(ROOT, 'out/samples/第3讲_一元函数微分学的概念.html'),
    manifest: path.join(ROOT, 'out/data/manifest-l3.json'),
    missing: path.join(ROOT, 'out/data/missing-figures-l3.json'),
  };
  const source = resolveOriginalPath(args.source || process.env.MLP_SOURCE, defaults.sourceBasename);
  const rebuilt = args.rebuilt || defaults.rebuilt;
  const manifestPath = args.manifest || defaults.manifest;
  const missingPath = args.missing || defaults.missing;

  for (const [label, p] of [
    ['原件', source],
    ['产物', rebuilt],
    ['清单', manifestPath],
    ['缺图', missingPath],
  ]) {
    if (!fs.existsSync(p)) {
      console.error(`核验中止：${label}文件不存在：${p}`);
      console.error(
        '用法：node verify.mjs --source <原件.html> --rebuilt <产物.html> --manifest <manifest.json> --missing <missing-figures.json>',
      );
      process.exit(2);
    }
  }

  const sourceHtml = fs.readFileSync(source, 'utf8');
  const rebuiltHtml = fs.readFileSync(rebuilt, 'utf8');
  const manifest = readJson(manifestPath);
  const missing = readJson(missingPath);

  const report = await runVerify({
    origHtml: sourceHtml,
    builtHtml: rebuiltHtml,
    manifest,
    missing,
    label: args.label,
  });
  report.source = path.basename(source);
  report.rebuilt = path.basename(rebuilt);

  const failed = report.checks.filter((c) => !c.pass);
  if (args.out) {
    fs.mkdirSync(path.dirname(args.out), { recursive: true });
    fs.writeFileSync(args.out, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }
  for (const c of report.checks) {
    console.log(`${c.pass ? '✓' : '✗'} ${c.id} ${c.name}`);
    if (!c.pass) console.log('  ', JSON.stringify(c.detail).slice(0, 400));
  }
  if (failed.length) {
    console.error(`\n${failed.length} 项未通过：` + failed.map((c) => c.id).join(', '));
    process.exit(2);
  }
  console.log('\n全部核验通过。');
}

export { main };

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
