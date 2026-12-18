/* 单文件静态性能测量（FCP / DCL / load / DOM 规模 / 公式规模）。
 * 用法：node measure-perf.mjs <file.html> [--pack host|paper] [--out perf.json]
 * 浏览器路径：优先环境变量 EDGE_PATH（或 PUPPETEER_EXECUTABLE），其次常见安装位探测；
 * 不再硬编码本机路径（TK-33 / D11-#9）。
 *
 * 本文件为脚本主体；根目录 measure-perf.mjs 为入口转发壳（TK-77）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs as sharedParseArgs } from '../../../shared/args.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const COMMON_BROWSER_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];

/* 解析浏览器可执行路径：环境变量优先，常见安装位探测兜底。 */
export function resolveExecutable(env = process.env) {
  const fromEnv = env.EDGE_PATH || env.PUPPETEER_EXECUTABLE;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  for (const p of COMMON_BROWSER_PATHS) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('未找到浏览器可执行文件：请设置环境变量 EDGE_PATH 指向 Edge/Chrome 可执行文件');
}

/* FCP 采样兜底（TK-98 / T-Web-#11）：first-contentful-paint 取不到时回退 first-paint
 * （本环境两者同为 236ms 量级）。返回 {ms, basis}；paint 两者皆无返回 basis=null，由 s1MetricOf 再试 DCL。 */
function fcpOf(paints) {
  const list = paints || [];
  const fcp = list.find((p) => /first-contentful-paint/i.test(p.name));
  if (fcp) return { ms: fcp.startTime, basis: 'fcp' };
  const fp = list.find((p) => /^first-paint$/i.test(p.name));
  if (fp) return { ms: fp.startTime, basis: 'first-paint' };
  return { ms: null, basis: null };
}

/* S1 判据链：FCP → first-paint → DCL（页面已可交互）。load 是全部资源就绪，不是首帧，不参与判定。 */
function s1MetricOf(result) {
  const paint = fcpOf(result.paints);
  if (paint.ms != null) return paint;
  if (result.domContentLoaded != null) return { ms: result.domContentLoaded, basis: 'dcl' };
  return { ms: null, basis: 'none' };
}

const S1_BASIS_NOTE = {
  fcp: '',
  'first-paint': 'FCP 未采到，按 first-paint 兜底',
  dcl: 'FCP 未采到，按 DCL 兜底',
  none: 'FCP/first-paint/DCL 均未采到，S1 测不到',
};

/* 汇总测量结果。FCP 缺失显式标记 fcpMissing；S1 由兜底判据决定，
 * s1Verdict 区分「慢」（slow）与「测不到」（unmeasurable），不再把两者都判不达标（TK-98）。 */
export function buildSummary(results, args) {
  const metrics = results.map(s1MetricOf);
  const fcp = metrics.filter((m) => m.basis === 'fcp').map((m) => m.ms);
  const fcpMissing = fcp.length === 0;
  const usable = metrics.filter((m) => m.ms != null);
  const slowest = usable.length ? usable.reduce((a, b) => (b.ms > a.ms ? b : a)) : null;
  const s1MetricMs = slowest ? slowest.ms : null;
  const s1Basis = slowest ? slowest.basis : 'none';
  let s1Verdict = 'unmeasurable';
  if (s1MetricMs != null) s1Verdict = s1MetricMs <= 1000 ? 'pass' : 'slow';
  return {
    file: args.file,
    pack: args.pack || null,
    firstContentfulPaintMs: fcp,
    domContentLoadedMs: results.map((r) => r.domContentLoaded).filter((v) => v != null),
    loadMs: results.map((r) => r.load).filter((v) => v != null),
    fcpMissing,
    s1Basis,
    s1MetricMs,
    s1Verdict,
    s1Note: S1_BASIS_NOTE[s1Basis],
    s1Pass: s1Verdict === 'pass',
    domNodes: results.map((r) => r.domNodes),
    mathEls: results.map((r) => r.mathEls),
    decodedBodySize: results.map((r) => r.decodedBodySize),
    activePack: results.map((r) => r.activePack),
    wallMs: results.map((r) => r.wallMs),
  };
}

export function parseArgs(argv) {
  const args = sharedParseArgs(argv);
  if (args.positional.length && !args.file) args.file = args.positional[0];
  return args;
}

async function measureOnce(page, file) {
  const started = Date.now();
  await page.goto('file://' + path.resolve(file), { waitUntil: 'load' });
  await page.evaluate(() => document.fonts && document.fonts.ready);
  const paints = await page.evaluate(() =>
    performance.getEntriesByType('paint').map((p) => ({ name: p.name, startTime: p.startTime })),
  );
  const timing = await page.evaluate(() => ({
    dcl: performance.timing.domContentLoadedEventEnd - performance.timing.navigationStart,
    load: performance.timing.loadEventEnd - performance.timing.navigationStart,
  }));
  const stats = await page.evaluate(() => ({
    domNodes: document.querySelectorAll('*').length,
    mathEls: document.querySelectorAll('[data-latex], annotation[encoding*="x-tex" i]').length,
    decodedBodySize: document.body ? document.body.innerHTML.length : 0,
    activePack: document.documentElement.getAttribute('data-mlp-pack') || null,
  }));
  return {
    paints,
    domContentLoaded: timing.dcl,
    load: timing.load,
    ...stats,
    wallMs: Date.now() - started,
  };
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (!args.file || !fs.existsSync(args.file)) {
    console.error('用法：node measure-perf.mjs <file.html> [--pack host|paper] [--out perf.json]');
    console.error('错误：待测量文件不存在或未指定。');
    process.exitCode = 2;
    return;
  }

  let browser;
  try {
    /* 浏览器驱动按需动态导入：测试纯函数路径不强制安装浏览器包。
     * 运行时使用仓库锁定的 puppeteer-core（devDependencies），可执行路径由 resolveExecutable 探测。 */
    const puppeteer = (await import('puppeteer-core')).default;
    const executablePath = resolveExecutable();
    browser = await puppeteer.launch({ executablePath, headless: 'new', args: ['--no-sandbox'] });
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 1000 });

    const results = [];
    for (let i = 0; i < 3; i++) results.push(await measureOnce(page, args.file));

    const summary = buildSummary(results, args);
    if (args.out) {
      fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
      fs.writeFileSync(args.out, JSON.stringify(summary, null, 2) + '\n', 'utf8');
    }
    console.log(JSON.stringify(summary, null, 2));
    if (summary.s1Note) console.error('警告：' + summary.s1Note + '。');
    /* 退出码走 process.exitCode（TK-134 / D1-#16）：process.exit 会跳过 finally，
     * 显式 browser.close() 变死代码；设退出码后正常返回，finally 得以关闭浏览器。 */
    process.exitCode = summary.s1Pass ? 0 : 2;
    return;
  } catch (err) {
    console.error('性能测量失败：' + (err && err.message ? err.message : err));
    process.exitCode = 2;
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

const __filename = fileURLToPath(import.meta.url);

/* 浏览器路径解析、汇总与参数解析见上方导出；main 为 CLI 入口。 */
export { main };

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
