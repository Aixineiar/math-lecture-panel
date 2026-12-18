/* 构建：内容源 + 风格包 → 自包含单文件 + 块清单 + 缺图清单。
 * 公式构建期预渲染（KaTeX 静态 HTML + data-latex），CSS 子集内联，零 CDN。
 * 风格包接口：目录含 style.css 与 chrome.html（14 槽位，见 styles/block-map.json）。
 * 用法：node build.mjs --content src/content/l3 --style src/template/styles/lecture-paper
 *           --out out [--name 文件名.html] [--manifest-dir out/data]
 *       node build.mjs --dual --content src/content/l3 --out out/samples --name 文件名.html
 *           （--dual 内联 styles/generated/dual.css：两套风格同文件，按 html[data-mlp-pack] 切换）
 *
 * 值型参数（ST-33）：--content/--style/--out/--manifest-dir/--name 缺值时在加载/渲染前报
 * 「缺少参数值」，不会渲染到底再抛裸 TypeError。
 *
 * 分段结构（TK-75 / D4a-#4）：参数解析 → 路径解析 → 输入加载 → 清单构建 →
 * 版面渲染 → 产物暂存原子落盘；内部函数导出供 build 域复现测试。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCssSubset, sanitizeFragment, safeHref } from './katex.mjs';
import { extractTokens, hashTokens } from './normalize.mjs';
import { checkAll } from '../styles/compose-css.mjs';
import { esc } from '../../shared/format.mjs';
import { ROOT_THEME_WRITER, SCHEMA_VERSION } from '../../shared/constants.mjs';
import { parseArgs } from '../../shared/args.mjs';
export { parseArgs };
import { readJson } from '../../shared/read-json.mjs';
import { loadChrome, assembleChrome, createParseCache, createRenderContext } from '../../shared/block-render.mjs';
export { createParseCache };
import { BRIDGE_CONTRACT } from '../../shared/bridge-contract.mjs';
import { atomicWriteSet } from '../../shared/atomic-write.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(__dirname, '../../..');

/* 语义工具类（.mlp-note-head/.mlp-em-accent/.mlp-analysis-line/.mlp-mt-8/
 * .mlp-hit/.mlp-mark）由风格包结构层 base.css 定义，构建期不再重复注入（TK-10）。 */

/* 外链门禁白名单（TK-82）：SVG/MathML/XHTML 命名空间 URI 不是网络引用，离线打开不发请求。
 * 其余任何 http(s) 引用（CDN 脚本/样式/图片、正文外链）一律判残留；正文合法外链须在此逐条登记后放行。
 * 口径与 compose-css.mjs scanExternal 的「零 http(s) 外链」对齐。 */
const EXTERNAL_URL_ALLOWLIST = new Set([
  'http://www.w3.org/2000/svg',
  'http://www.w3.org/1998/Math/MathML',
  'http://www.w3.org/1999/xhtml',
  'http://www.w3.org/XML/1998/namespace',
]);

/* 值型参数校验（ST-33）：parseArgs 对 `--flag` 无值记布尔 true；main 在风格门禁、路径解析、
 * 加载与渲染之前统一校验，缺值即报「缺少参数值」，不把 true 流进 path.resolve 抛裸 TypeError。 */
const BUILD_USAGE =
  'node build.mjs --content <目录> --style <风格包> --out <目录> [--name <文件名>] [--manifest-dir <目录>]';
const VALUE_FLAGS = ['content', 'style', 'out', 'manifest-dir', 'name'];

function assertValueArgs(args) {
  for (const key of VALUE_FLAGS) {
    const value = args[key];
    if (value === undefined) continue;
    if (typeof value !== 'string') throw new Error(`--${key} 缺少参数值。用法：${BUILD_USAGE}`);
    if (!value.trim()) throw new Error(`--${key} 参数值为空。用法：${BUILD_USAGE}`);
  }
}

export function resolvePaths(args) {
  return {
    contentDir: path.resolve(args.content || 'src/content/l3'),
    styleDir: path.resolve(args.style || 'src/template/styles/lecture-paper'),
    outDir: path.resolve(args.out || 'out'),
    manifestDir: path.resolve(args['manifest-dir'] || path.join(ROOT, 'out/data')),
    dual: !!args.dual,
  };
}

export function loadInputs(paths) {
  const contentPath = path.join(paths.contentDir, 'content.json');
  const content = readJson(contentPath);
  if (!content) {
    throw new Error(
      '内容源缺失：' + contentPath + '。先跑 node src/template/build/extract.mjs --source <原件.html> --out <内容目录>',
    );
  }
  const styleCss = fs.readFileSync(
    paths.dual
      ? path.join(ROOT, 'src/template/styles/generated/dual.css')
      : path.join(ROOT, 'src/template/styles/generated', path.basename(paths.styleDir), 'style.css'),
    'utf8',
  );
  const chrome = loadChrome(path.join(paths.styleDir, 'chrome.html'));
  /* 根属性明暗写入单源（TK-60）：把 reading-core 的逐字镜像替换成 shared/constants.mjs 的
   * ROOT_THEME_WRITER（生成式单源）。汇总文档（digest.mjs）直读 raw reading-core 不经此注入，
   * 用那份镜像，一致性由 tests/styles g5 门禁锁相等。 */
  /* 嵌入态宿主令牌清单（TK-110）：按实际内联的 CSS 提取 var(--dsw-alias-*) 引用注入 reading-core
   * 镜像占位（精确集）；汇总直读 raw 用镜像，tests/styles g5 锁镜像==两份 pack.css 引用并集。 */
  const hostTokens = [...new Set([...styleCss.matchAll(/var\(\s*(--dsw-alias-[a-z0-9-]+)/gi)].map((m) => m[1]))].sort();
  const readingCore = fs
    .readFileSync(path.join(ROOT, 'src/template/runtime/reading-core.js'), 'utf8')
    .replace(/\/\*__MLP_ROOT_THEME_WRITER__\*\/[^\n]*/, '/*__MLP_ROOT_THEME_WRITER__*/' + ROOT_THEME_WRITER + ';')
    .replace(/\/\*__MLP_HOST_TOKENS__\*\/\[[^\]]*\]/, '/*__MLP_HOST_TOKENS__*/' + JSON.stringify(hostTokens));
  /* 桥契约中央表由 shared/bridge-contract.mjs 单点登记，构建期注入桥脚本占位符（TK-14）。 */
  const bridge = fs
    .readFileSync(path.join(__dirname, '../runtime/mlp-bridge.js'), 'utf8')
    .replace('__MLP_BRIDGE_CONTRACT_JSON__', JSON.stringify(BRIDGE_CONTRACT));
  return { content, styleCss, chrome, readingCore, bridge };
}

/* 块清单 + 内容哈希（ownHtml 解析走缓存，避免重复 DOM 遍历）。 */
export function buildManifestBlocks(content, cache) {
  return content.blocks.map((b) => {
    const ownHtml =
      (b.bodyHtml || '') +
      b.content
        .filter((s) => s.k === 'html')
        .map((s) => s.html)
        .join('') +
      (b.captionHtml || '');
    const tokens = extractTokens(cache.parse(ownHtml), 'source');
    const entry = {
      id: b.id,
      type: b.type,
      parent: b.parent,
      order: b.order,
      anchor: b.anchor,
      title: b.title,
      contentHash: hashTokens(tokens),
    };
    if (b.subtype) entry.subtype = b.subtype;
    if (b.label) entry.label = b.label;
    if (b.sourceAnchor) entry.sourceAnchor = b.sourceAnchor;
    if (b.data) entry.data = b.data;
    return entry;
  });
}

/* 组装单文件 HTML：槽位填充 + 残留槽位校验。返回 htmlOut 与 mlpMeta。 */
function assembleHtml(inputs, manifestBlocks, render) {
  const { content, styleCss, chrome, readingCore, bridge } = inputs;

  /* TOC */
  const tocHtml = content.toc
    .map((t) => {
      if (t.divider) return '<div class="mlp-toc-divider"></div>';
      let cls = 'mlp-toc-item';
      if (/\bl2\b/.test(t.cls)) cls += ' mlp-toc-l2';
      if (/\bl4\b/.test(t.cls)) cls += ' mlp-toc-l4';
      const inner = sanitizeFragment(t.html).replace(/class="ch-no"/g, 'class="mlp-ch-no ch-no"');
      return `<a class="${cls}" href="${esc(safeHref(t.href))}">${inner}</a>`;
    })
    .join('\n');

  const heroMeta = content.hero.meta.map((m) => `<span>${sanitizeFragment(m)}</span>`).join('');
  const subset = buildCssSubset(render.usedClasses);
  const headExtra = `<style>\n${subset.css}\n</style>`;
  const mlpMeta = {
    lectureKey: content.lecture.key,
    lectureNumber: content.lecture.number,
    title: content.lecture.title,
    blocks: manifestBlocks.map((b) => ({ id: b.id, anchor: b.anchor, type: b.type, label: b.label || '' })),
  };
  /* mlpMeta 注入 <script>：标题/标签可能含 </script>，把 < 转成 \u003c 防提前闭合 breakout
   * （TK-25 / D8-#2）。JSON.parse 仍逐字回读，合法标题无 < 时字节不变。 */
  const metaJson = JSON.stringify(mlpMeta).replace(/</g, '\\u003c');
  /* data-mlp-bridge="1" 是阅读器注入判重标记（reader/50-injection.js 按它跳过第二份桥）：
   * 烘焙件自带新版桥时，面板不再重复注入；属性只加在 script 标签上，桥脚本体不变。 */
  const footExtra = `<script>\n${readingCore}\n</script>\n<script>window.__MLP__=${metaJson};</script>\n<script data-mlp-bridge="1">\n${bridge}\n</script>`;

  const slots = {
    THEME_ATTR: inputs.paths?.dual ? ' data-mlp-packs="lecture-paper host"' : '',
    TITLE: esc(`第${content.lecture.number}讲 · ${content.lecture.title}`),
    DESCRIPTION: esc(content.lecture.description || ''),
    STYLE_CSS: styleCss,
    HEAD_EXTRA: headExtra,
    LECTURE_NO: esc(content.hero.watermark),
    EYEBROW: esc(content.hero.eyebrow),
    LECTURE_LABEL: esc(content.hero.label),
    LECTURE_TITLE: esc(content.hero.title),
    SUBTITLE: sanitizeFragment(content.hero.subtitle),
    HERO_META: heroMeta,
    TOC: tocHtml,
    CONTENT: render.contentHtml,
    FOOT_EXTRA: footExtra,
  };
  const { html: rawHtmlOut } = assembleChrome(chrome, slots, { dual: !!inputs.paths?.dual });
  /* 统一生成文本的行尾与末尾换行：原件中夹带的 CRLF 不进入可发布产物；
   * main 区正文的空白形态由渲染器保持，导出层依赖逐字相等。 */
  const htmlOut = rawHtmlOut.replace(/\r\n?/g, '\n').replace(/\n*$/, '\n');

  return { htmlOut, mlpMeta, subset };
}

/* ── 产物暂存 + 原子落盘（TK-30 / D11-#7）──
 * 全部产物先写各自目录下的暂存区，校验通过后逐文件 rename 原子替换；
 * 任一阶段失败即清理暂存区，已有目标产物保持不动，不留半完成状态。 */
/* 落盘目标须仍在基目录内（TK-85）：文件名取自内容源，含路径分隔符或 .. 即拒写。 */
function resolveInside(base, name) {
  const target = path.resolve(base, name);
  const rel = path.relative(base, target);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`产物文件名越界：${name}（须落在 ${base} 内）`);
  }
  return target;
}

export function writeArtifacts(paths, artifacts, opts = {}) {
  const specs = [
    { dir: paths.outDir, name: paths.fileName, data: artifacts.htmlOut, stage: 'out' },
    {
      dir: paths.manifestDir,
      name: paths.manifestFile,
      data: JSON.stringify(artifacts.manifest, null, 2) + '\n',
      stage: 'manifest',
    },
    /* 单讲缺图清单写 per-lecture 文件；全局 missing-figures.json 只由 batch 聚合步骤写出（TK-92 / BEPIPE-#7）。 */
    {
      dir: paths.manifestDir,
      name: paths.missingFile || 'missing-figures-l3.json',
      data: JSON.stringify(artifacts.missingFigures, null, 2) + '\n',
      stage: 'missing',
    },
    {
      dir: paths.manifestDir,
      name: 'manifest.json',
      data: JSON.stringify(artifacts.index, null, 2) + '\n',
      stage: 'index',
    },
  ];
  const files = [];
  for (const spec of specs) {
    if (opts.failAt === spec.stage) throw new Error(`注入失败：${spec.stage}`);
    fs.mkdirSync(spec.dir, { recursive: true });
    files.push({ file: resolveInside(spec.dir, spec.name), data: spec.data });
  }
  atomicWriteSet(files);
}

/* 汇总索引：按 key 去重合并既有索引，保持讲次序号升序。
 * chapters 段每次以 chapters.json 为准刷新（TK-159）：改章名后重建单讲即跟随，无需删索引全量重建。 */
function mergeIndex(indexPath, chapters, entry) {
  const fallback = { schemaVersion: SCHEMA_VERSION, generatedAt: '', lectures: [] };
  let index = readJson(indexPath, fallback);
  index.chapters = chapters.chapters.map((c) => ({ id: c.id, title: c.title, lectures: c.lectures }));
  index.lectures = index.lectures
    .filter((l) => l.key !== entry.key)
    .concat(entry)
    .sort((a, b) => a.number - b.number);
  index.generatedAt = new Date().toISOString();
  return index;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  /* 值型参数先于一切副作用校验（ST-33）：缺 --name 等在前置阶段报错，不进入加载/渲染。 */
  assertValueArgs(args);

  /* 同步门禁：任何入口（含裸调 node build.mjs）都先校验风格层产物与来源一致。
   * 与 compose-css.mjs --check 同一实现，退出码语义保持为 2。 */
  const styleProblems = process.env.MLP_STYLE_CHECKED === '1' ? [] : checkAll();
  if (styleProblems.length) {
    console.error(
      '风格层未同步，构建中止：\n' + styleProblems.join('\n') + '\n修复：node src/template/styles/compose-css.mjs',
    );
    process.exit(2);
  }

  const paths = resolvePaths(args);
  const inputs = loadInputs(paths);
  inputs.paths = paths;
  const { content } = inputs;

  const cache = createParseCache();
  const manifestBlocks = buildManifestBlocks(content, cache);
  const render = createRenderContext(content, cache);
  const { htmlOut, subset } = assembleHtml(inputs, manifestBlocks, render);

  /* 门禁判定（先于落盘，失败即中止，不写目标产物——TK-30 原子性）：
   * KaTeX 渲染错误 / 外部 http(s) 引用残留 / 未替换槽位。 */
  const cdn = (htmlOut.match(/https?:\/\/[^"'\s>]+/g) || []).filter((u) => !EXTERNAL_URL_ALLOWLIST.has(u));
  if (render.mathErrors.length) {
    console.error('KaTeX 渲染错误 ' + render.mathErrors.length + ' 处，须修正后重建。');
    process.exitCode = 2;
    return;
  }
  if (cdn.length) {
    console.error('检测到 CDN/外链残留：' + cdn.join(', '));
    process.exitCode = 2;
    return;
  }

  const fileName = args.name || content.lecture.outputFile;
  const manifestFile = `manifest-${content.lecture.key}.json`;
  const missingFile = `missing-figures-${content.lecture.key}.json`;
  const chapters = readJson(path.join(ROOT, 'schema/chapters.json'));
  const indexEntry = {
    number: content.lecture.number,
    key: content.lecture.key,
    title: content.lecture.title,
    chapterId: content.lecture.chapterId,
    sourceFile: content.lecture.sourceFile,
    outputFile: fileName,
    manifestFile,
    blockCount: manifestBlocks.length,
    exampleCount: manifestBlocks.filter((b) => b.type === 'example').length,
  };
  const index = mergeIndex(path.join(paths.manifestDir, 'manifest.json'), chapters, indexEntry);

  const artifacts = {
    htmlOut,
    manifest: { schemaVersion: SCHEMA_VERSION, lecture: content.lecture, blocks: manifestBlocks },
    missingFigures: { schemaVersion: SCHEMA_VERSION, figures: content.missingFigures },
    index,
  };

  writeArtifacts({ ...paths, fileName, manifestFile, missingFile }, artifacts, {});

  console.log(
    JSON.stringify(
      {
        out: path.join(paths.outDir, fileName),
        bytes: Buffer.byteLength(htmlOut, 'utf8'),
        blocks: manifestBlocks.length,
        mathCount: render.mathCount,
        mathErrors: render.mathErrors,
        katexCss: subset.stats,
        cdnResidue: cdn,
        manifest: path.join(paths.manifestDir, manifestFile),
        missingFigures: path.join(paths.manifestDir, missingFile),
        cache: cache.stats,
      },
      null,
      2,
    ),
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) main();
