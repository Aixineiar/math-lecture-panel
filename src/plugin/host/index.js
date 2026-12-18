/* 高数讲义面板 · Host 后端供数半（无视觉）。
 * 暴露 ctx.remote.mathLecture 命名空间：列讲次/读内容/跨讲查询/全部例题/
 * 错题汇总/sidecar 读写/数据文件夹识别。Client UI 已交付（@local/math-lecture-panel），本 bundle 仅供数。
 * RPC 机制依据本机 @deepseek-ai/dsh-typert-protocol 的 TypertRemoteService + Remote。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import { Store, SIDECAR_KINDS, resolveInside } from './lib/store.mjs';
import { recognizeFolder } from './vendor/shared/recognition.mjs';
import { locate, listExamples, searchFulltext, reindexIndexes as rebuildQueryIndexes } from './lib/query.mjs';
import { collectDigestItems, buildDigestDocument, assembleDigest } from './lib/digest.mjs';
import { assertDigestAssets } from './lib/assets.mjs';
import { guardedRead } from './vendor/shared/read-json.mjs';
import { PREFIX, errorCode, classifyCode, errText } from './vendor/shared/errors.mjs';
import { createMathLectureOperations } from './vendor/math/operations.mjs';
import { createPhase2Handlers } from './vendor/math/phase2-handlers.mjs';
import { IntentQueue } from './vendor/engine/node/intent-queue.mjs';

export const inject = ['typertGateway'];

/* projectDir 默认按模块位置推导（TK-21 / D11-#2）：本文件位于 <项目根>/src/plugin/host/，
 * 上溯三级即项目根，随部署平台与目录自适应；硬编码盘符字面量在 POSIX 下会退化为不存在的相对路径。
 * 推导结果不存在时（仓库搬迁、异目录安装）由 parseConfig 存在性校验早失败并附指引。 */
const DEFAULT_PROJECT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/* 配置字符串键统一口径（TK-153 / D7-#28）：显式空串与纯空白一律 config-invalid 早失败。
 * default 包在最外层，缺省输入短路取默认值（zod 4 语义），TK-21 的 lectureSourceDir 默认留空
 * 与识别侧 directory-not-found 软错误路径保持不变。目录键默认值以本处为单源。 */
const notBlank = (v) => v.trim() !== '';
const BLANK_ISSUE = { message: 'must not be blank' };

export const Config = z.object({
  projectDir: z.string().min(1).refine(notBlank, BLANK_ISSUE).default(DEFAULT_PROJECT_DIR),
  /* 默认留空（TK-21）：不再硬编码个人讲义目录；未设置时 recognizeFolder 显式报 directory-not-found。 */
  lectureSourceDir: z.string().min(1).refine(notBlank, BLANK_ISSUE).default(''),
  outDir: z.string().min(1).refine(notBlank, BLANK_ISSUE).default('out'),
  contentDir: z.string().min(1).refine(notBlank, BLANK_ISSUE).default('src/content'),
  sidecarDir: z.string().min(1).refine(notBlank, BLANK_ISSUE).default('data/sidecar'),
});

/* 汇总文档一次返回的体积上限（与既有分片契约一致）。 */
const DIGEST_FULL_LIMIT = 8 * 1024 * 1024;
/* digest 缓存驻留字节预算（CONVENTIONS §5：报告未给数值时两侧统一默认 32MiB，与客户端 D9-#5 口径对齐）。 */
const DIGEST_CACHE_BUDGET_BYTES = 32 * 1024 * 1024;

/* ── 配置校验（D11-#2）：safeParse 兜底；非法配置早失败、消息含下一步，不抛原始堆栈。 ── */
export function parseConfig(input) {
  const result = Config.safeParse(input && typeof input === 'object' ? input : {});
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${(i.path || []).join('.') || '(root)'}: ${i.message}`).join('; ');
    throw new RemoteError(
      errorCode(PREFIX.BUSINESS, 'config-invalid'),
      `invalid plugin configuration: ${issues}. Check projectDir and other config fields.`,
      { issues },
    );
  }
  const cfg = result.data;
  if (typeof cfg.projectDir !== 'string' || !cfg.projectDir.trim()) {
    throw new RemoteError(
      errorCode(PREFIX.BUSINESS, 'config-invalid'),
      'config.projectDir must be a non-empty string.',
      {},
    );
  }
  /* 目录存在性早失败（TK-21 / D11-#2）：缺失或不是目录立即报错附指引，
   * 不再 fail-open 放行让宿主带着空书目启动。 */
  let projectDirStat = null;
  try {
    projectDirStat = fs.statSync(cfg.projectDir);
  } catch {
    /* 不存在或不可访问，按缺失处理 */
  }
  if (!projectDirStat || !projectDirStat.isDirectory()) {
    throw new RemoteError(
      errorCode(PREFIX.BUSINESS, 'config-invalid'),
      `config.projectDir does not exist or is not a directory: ${cfg.projectDir}. 请设置 projectDir（插件配置或 cordis.patch.yml）为存在的项目根目录。`,
      { projectDir: cfg.projectDir },
    );
  }
  return cfg;
}

/* ── 错误消息本机绝对路径脱敏（D11-#5）：Windows 盘符路径与 POSIX 绝对路径替换为占位。 ── */
/* TK-152（D8-#7）：POSIX 分支覆盖任意根（/opt、/srv 等），UNC 分支覆盖 \\server\share；
 * POSIX 分支以边界前置（行首/空白/引号/括号/等号/中文标点）锚定，错误码 store/config-corrupt
 * 与相对路径 lecture-paper/l3.html 里的斜杠不在边界后，保持原样不被误脱敏。 */
const ABS_PATH_RE = /[A-Za-z]:[\\/][^\s"'<>|]*|\\\\[^\s"'<>|]+|(?<=^|[\s"'(（=：,，、])\/[^\s"'<>|]+/g;

export function sanitizeErrorMessage(message) {
  /* EX-3：null / undefined 与空串同口径回落 ''，不再把缺失错误写成 'null'/'undefined'。 */
  if (message == null) return '';
  return String(message).replace(ABS_PATH_RE, '<redacted-path>');
}

function sanitizeValue(value) {
  if (typeof value === 'string') return sanitizeErrorMessage(value);
  if (Array.isArray(value)) return value.map(sanitizeValue);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = sanitizeValue(v);
    return out;
  }
  return value;
}

/* ── RPC 层统一错误封装（TK-28 / D11-#1）：保留 store/sidecar 分类码，消息脱敏；
 *    未分类错误落 gateway/internal。前缀全局统一归 TK-80，此处沿用 store/sidecar 既有前缀，不另起新前缀。
 *    RemoteError 原样透传（不二次包装）。 */
const STORE_DETAIL_KEYS = ['kind', 'path', 'input', 'resolved', 'errors'];
export function mapStoreError(err, details = {}) {
  if (err && err.isDSHRemoteError === true) return err;
  const code = err && err.code;
  /* EX-3：null / undefined 经 errText 归一为 ''，Error.message 与裸字符串口径不变。 */
  const safeMsg = sanitizeErrorMessage(errText(err));
  if (code === errorCode(PREFIX.SIDECAR, 'revision-conflict')) {
    return new RemoteError(errorCode(PREFIX.BUSINESS, 'revision-conflict'), safeMsg, sanitizeValue(details));
  }
  if (typeof code === 'string' && classifyCode(code) === 'internal') {
    const extra = {};
    for (const k of STORE_DETAIL_KEYS) {
      if (err[k] !== undefined) extra[k] = err[k];
    }
    return new RemoteError(code, safeMsg, sanitizeValue({ ...details, ...extra }));
  }
  /* 裸 fs 系统错误（TK-101，D4a-#5）：digest 资产读失败等归 store/unreadable，
   * 保留分类码与脱敏后路径，不再落 gateway/internal 丢掉分类。 */
  if (err && typeof err.syscall === 'string' && typeof code === 'string') {
    const extra = {};
    for (const k of STORE_DETAIL_KEYS) {
      if (err[k] !== undefined) extra[k] = err[k];
    }
    return new RemoteError(errorCode(PREFIX.STORE, 'unreadable'), safeMsg, sanitizeValue({ ...details, ...extra }));
  }
  return new RemoteError(errorCode(PREFIX.PROTOCOL, 'internal'), safeMsg, sanitizeValue(details));
}

/* Host 最小 logger：默认写 console.error；sink 可注入便于测试。记录前统一脱敏。
 * 日志前缀形态统一 `[mlp:<tool>]`（TK-163 / D5-#6），host 半取 [mlp:host]。 */
export function createHostLogger(sink) {
  const target = sink || {
    error: (msg, meta) => console.error('[mlp:host]', msg, meta == null ? '' : meta),
  };
  return {
    error: (msg, meta) => target.error(sanitizeErrorMessage(msg), sanitizeValue(meta)),
  };
}

/* ── digest 汇总缓存（D9-#11 / D9-#12）：按讲次+内容指纹命中，字节预算 FIFO 淘汰；
 *    命中刷新队尾（热条目不被最旧淘汰，LRU/FIFO 混合口径）。 ── */
export class DigestCache {
  constructor(budgetBytes = DIGEST_CACHE_BUDGET_BYTES) {
    this.budgetBytes = budgetBytes;
    this.map = new Map();
    this.residentBytes = 0;
  }

  get size() {
    return this.map.size;
  }
  get(token) {
    return this.map.get(token);
  }
  has(token) {
    return this.map.has(token);
  }

  set(token, entry) {
    const prev = this.map.get(token);
    if (prev) this.residentBytes -= prev.residentBytes;
    this.map.delete(token);
    this.map.set(token, entry);
    this.residentBytes += entry.residentBytes;
    this.evict();
  }

  touch(token) {
    const entry = this.map.get(token);
    if (!entry) return;
    this.map.delete(token);
    this.map.set(token, entry);
  }

  evict() {
    /* 本轮写入保护（TK-2 / D7-#1）：set 以 delete+set 把新条目移到队尾，淘汰从队首最旧开始，
     * 最后剩下的必是本轮刚写入条目。size>1 才淘汰，避免单条目超预算时自淘汰导致续片 digest-expired 死循环；
     * 单份仍超预算的条目由 renderDigestDocument 拒缓存兜底，缓存总驻留不超预算。 */
    while (this.residentBytes > this.budgetBytes && this.map.size > 1) {
      const oldest = this.map.keys().next().value;
      const entry = this.map.get(oldest);
      this.map.delete(oldest);
      this.residentBytes -= entry.residentBytes;
    }
  }
}

/* 估算单条缓存驻留体积：head/tail 均被条目引用；整页 full 不常驻（命中时按需 assembleDigest）。
 * chunked 条目正文已固化进 chunks 且 itemHtml/statsBar 构建后释放（TK-2 / D7-#1），
 * 故只计 head/tail + 分片串（单份），不再把 itemHtml 与 chunks 双份计容。 */
function estimateEntryBytes(built, chunks) {
  let total = 0;
  total += Buffer.byteLength(built.head, 'utf8');
  total += Buffer.byteLength(built.tail, 'utf8');
  if (chunks) {
    for (const c of chunks) total += Buffer.byteLength(c, 'utf8');
  } else {
    for (const s of built.itemHtml) total += Buffer.byteLength(s.html, 'utf8');
  }
  return total;
}

/* 单个讲次 section 超限时，在题块（article）边界内二次切分（TK-90 / D7-#5）。
 * 续片复用同一 section 开标签，样式上下文不丢；单片 article 仍超限则整体保留（原子块不可再分）。
 * 每片自身闭合 section（TK-78 / D7-#18）：中间片末尾补 </section>，续片开标签去掉 id，
 * 拼接后 section 不嵌套、讲次锚点 id 只留首片一处（TK-178）。 */
export function splitSectionAtArticles(sectionHtml, budget) {
  const openMatch = sectionHtml.match(/^(<section\b[^>]*>)([\s\S]*?<\/h2>)?/);
  const openTag = openMatch ? openMatch[1] : '';
  const prefix = openMatch ? openMatch[0] : '';
  const articles = [...sectionHtml.matchAll(/<article\b[\s\S]*?<\/article>/g)].map((m) => m[0]);
  const suffix = `</section>\n`;
  const suffixBytes = Buffer.byteLength(suffix, 'utf8');
  const contOpenTag = openTag.replace(/\s+id="[^"]*"/, '');
  const subs = [];
  let current = prefix;
  for (const art of articles) {
    /* 判据含收尾 suffix：每片连同自身闭合标签一起受预算约束。 */
    if (current && Buffer.byteLength(current + art, 'utf8') + suffixBytes > budget) {
      subs.push(current + suffix);
      current = contOpenTag + art;
    } else {
      current += art;
    }
  }
  if (current) subs.push(current + suffix);
  return subs;
}

/* 按讲次 section 边界分片（题目块不跨 section，边界安全）；与既有分片契约一致。
 * 单片 section 本身超限时下沉到 article 边界二次切分（TK-90）。 */
export function buildDigestChunks(built, tailBytes) {
  const budget = DIGEST_FULL_LIMIT - tailBytes;
  const parts = [built.statsBar + '\n', ...built.itemHtml.map((s) => s.html + '\n')];
  const chunks = [];
  let current = '';
  /* currentBytes 恒等于 Buffer.byteLength(current)：各 part/sub 为完整 HTML 段，拼接边界是换行或
   * 完整标签，不切断代理对，utf8 字节数可加。以累加替代反复 byteLength(current+part) 的整篇重扫
   * （TK-29 卡②），分片判据与边界逐字不变。 */
  let currentBytes = 0;
  const flush = () => {
    if (current) {
      chunks.push(current);
      current = '';
      currentBytes = 0;
    }
  };
  for (const part of parts) {
    const partBytes = Buffer.byteLength(part, 'utf8');
    if (partBytes > budget) {
      flush();
      for (const sub of splitSectionAtArticles(part, budget)) {
        const subBytes = Buffer.byteLength(sub, 'utf8');
        if (current && currentBytes + subBytes > budget) flush();
        current += sub;
        currentBytes += subBytes;
      }
    } else {
      if (current && currentBytes + partBytes > budget) flush();
      current += part;
      currentBytes += partBytes;
    }
  }
  flush();
  return chunks;
}

function digestResponse(entry, collected) {
  const { built, chunks, bytes, token } = entry;
  const base = {
    totalBytes: bytes,
    items: built.stats.items,
    wrongItems: built.stats.wrongItems,
    lectures: built.stats.lectures,
    chapters: built.stats.chapters,
    mathCount: built.stats.mathCount,
    mathErrors: built.stats.mathErrors,
    scope: built.stats.scope,
    wrongbookRevision: collected.wrongbookRevision,
  };
  if (entry.mode === 'full') {
    const html = assembleDigest(built);
    return {
      mode: 'full',
      html,
      bytes,
      ...base,
      chunks: 1,
      chunk: 0,
      nextCursor: null,
    };
  }
  const first = built.head + chunks[0];
  return {
    mode: 'chunked',
    html: first,
    bytes: Buffer.byteLength(first, 'utf8'),
    ...base,
    chunks: chunks.length,
    chunk: 0,
    nextCursor: chunks.length > 1 ? JSON.stringify({ token, index: 1 }) : null,
    tail: built.tail,
  };
}

/* 汇总文档判档体积（TK-29 / D9-#14，卡②）：按 built 各段 byteLength 累加，替代先 assembleDigest
 * 整篇拼装再 Buffer.byteLength 遍历，省一次整篇字符串构造与扫描。与 assembleDigest(built) 的 utf8
 * 字节数逐字相等：拼接边界均为换行或完整标签，不切断代理对，utf8 字节数可加。 */
function measureDigestBytes(built) {
  let total =
    Buffer.byteLength(built.head, 'utf8') + Buffer.byteLength(built.statsBar, 'utf8') + 1; /* statsBar 后 '\n' */
  const sections = built.itemHtml;
  for (let i = 0; i < sections.length; i++) {
    if (i > 0) total += 1; /* itemHtml.join('\n') 分隔符 */
    total += Buffer.byteLength(sections[i].html, 'utf8');
  }
  total += 1 + Buffer.byteLength(built.tail, 'utf8'); /* 末 '\n' + tail */
  return total;
}

/* 汇总取数 + 渲染 + 缓存命中查询的编排：Service 方法与测试共用同一实现。
 * 异步（TK-29 / D9-#1）：冷构建经 buildDigestDocument 让出钩子按讲次边界让出事件循环，
 * 渲染期最大事件循环延迟受控；命中路径与 wire 形态（full/chunked+nextCursor、错误码）逐字不变。 */
export async function renderDigestDocument(store, filter, cache, contentCache) {
  const f = filter || {};
  const memo = contentCache instanceof Map ? contentCache : new Map();
  const collected = collectDigestItems(store, f, memo);
  const token = digestToken(collected, f);
  let entry = cache.get(token);
  if (entry) {
    cache.touch(token);
  } else {
    const yieldToLoop = () => new Promise((resolve) => setImmediate(resolve));
    const built = await buildDigestDocument(store, collected, f, memo, yieldToLoop);
    await yieldToLoop();
    const bytes = measureDigestBytes(built);
    const chunks = bytes > DIGEST_FULL_LIMIT ? buildDigestChunks(built, Buffer.byteLength(built.tail, 'utf8')) : null;
    if (chunks) {
      /* chunked 构建完成：正文已固化进 chunks，释放 itemHtml/statsBar 消除双份常驻（TK-2 / D7-#1）。
       * 保留 head/tail/stats 供首片拼装、续片闭合与统计字段；full 模式不释放（命中时按需 assembleDigest）。 */
      built.itemHtml = [];
      built.statsBar = '';
    }
    entry = {
      token,
      built,
      chunks,
      bytes,
      mode: chunks ? 'chunked' : 'full',
      residentBytes: estimateEntryBytes(built, chunks),
    };
    /* 预算不足拒缓存（TK-2）：单份驻留仍超预算时不入缓存，本次响应直接用内存条目渲染（流式兜底），
     * 避免超预算条目挤占预算缓存；wire 形态（chunked+nextCursor、错误码）不变。 */
    if (entry.residentBytes <= cache.budgetBytes) {
      cache.set(token, entry);
    }
  }
  return { response: digestResponse(entry, collected), entry, collected, token };
}

/* 章表读取（TK-80 / D7-#20，含 be-perf-13 同根因）：损坏或结构不符即 config-invalid 早失败并指明文件，
 * 不再让裸 SyntaxError 打断 host 加载；文件缺失与空表同口径回落 []。 */
export function loadChapters(projectDir) {
  const file = path.join(projectDir, 'schema', 'chapters.json');
  const res = guardedRead(file, { chapters: [] });
  if (!res.ok) {
    throw new RemoteError(
      errorCode(PREFIX.BUSINESS, 'config-invalid'),
      `章表读取失败：${file}（${res.error.message}）。请检查 schema/chapters.json 的 JSON 是否损坏（手工编辑或合并冲突标记），修好后重启插件。`,
      { path: file },
    );
  }
  const chapters = (res.value || {}).chapters;
  if (!Array.isArray(chapters)) {
    throw new RemoteError(
      errorCode(PREFIX.BUSINESS, 'config-invalid'),
      `章表结构不符：${file} 的 \`chapters\` 应为数组。请检查 schema/chapters.json 后重启插件。`,
      { path: file },
    );
  }
  return chapters;
}

/* 正文取件缓存（TK-88 / D9-#4）：按 key 命中、mtime+size 指纹失效，LRU 保留最近 4 讲、
 * 驻留预算 10MiB。命中返回同一字符串引用，页签反复开关不再重复读盘与重复传输构造。
 * 与 DigestCache 同口径保护本轮写入：单讲超预算时不自淘汰，重开仍可命中。 */
export class LectureFileCache {
  constructor(maxEntries = 4, budgetBytes = 10 * 1024 * 1024) {
    this.maxEntries = maxEntries;
    this.budgetBytes = budgetBytes;
    this.map = new Map();
    this.residentBytes = 0;
  }

  get size() {
    return this.map.size;
  }

  get(key, stamp) {
    const hit = this.map.get(key);
    if (!hit || hit.stamp !== stamp) return null;
    this.map.delete(key);
    this.map.set(key, hit);
    return hit.html;
  }

  set(key, stamp, html) {
    const prev = this.map.get(key);
    if (prev) this.residentBytes -= prev.bytes;
    this.map.delete(key);
    const bytes = Buffer.byteLength(html, 'utf8');
    this.map.set(key, { stamp, html, bytes });
    this.residentBytes += bytes;
    while (this.map.size > 1 && (this.map.size > this.maxEntries || this.residentBytes > this.budgetBytes)) {
      const oldest = this.map.keys().next().value;
      this.residentBytes -= this.map.get(oldest).bytes;
      this.map.delete(oldest);
    }
  }
}

/* 读构建后的双风格单文件全文（面板 iframe 取件用）：Service 方法与测试共用同一实现。
 * outputFile 经 resolveInside 守卫在 out/lectures 之内（TK-84 / D8-#4），`..` 穿越与绝对路径被拦；
 * 命中缓存直接返回同一字符串引用（TK-88）。 */
export function readLectureDocument(store, key, cache) {
  const index = store.readIndex();
  const entry = (index.lectures || []).find((l) => l.key === key);
  if (!entry) throw new RemoteError(errorCode(PREFIX.BUSINESS, 'not-found'), `lecture ${key} not in index`, { key });
  const filePath = resolveInside(path.join(store.outDir, 'lectures'), entry.outputFile);
  let st = null;
  try {
    st = fs.statSync(filePath);
  } catch {
    /* 缺失按 not-found 处理 */
  }
  if (!st) {
    throw new RemoteError(
      errorCode(PREFIX.BUSINESS, 'not-found'),
      `built file missing for ${key}: ${entry.outputFile}`,
      { key, outputFile: entry.outputFile },
    );
  }
  const stamp = `${st.mtimeMs}:${st.size}`;
  const hit = cache ? cache.get(key, stamp) : null;
  if (hit != null) return { key, outputFile: entry.outputFile, html: hit };
  const html = fs.readFileSync(filePath, 'utf8');
  if (cache) cache.set(key, stamp, html);
  return { key, outputFile: entry.outputFile, html };
}

/* 汇总续片取件：Service 方法与测试共用同一实现。命中即 touch 把活动分片移到队尾
 * （TK-148 / D10-#7），避免并发 renderDigest 淘汰正在下载的分片；
 * full 模式条目无分片，显式落 bad-request 而非裸 TypeError（TK-101 / D7-#27）。 */
export function digestChunkResponse(cache, cursor) {
  let parsed;
  try {
    parsed = JSON.parse(String(cursor || ''));
  } catch {
    throw new RemoteError(
      errorCode(PREFIX.PROTOCOL, 'bad-request'),
      'renderDigestChunk requires a cursor returned by renderDigest',
    );
  }
  const token = parsed && parsed.token;
  const entry = cache.get(token);
  if (!entry)
    throw new RemoteError(
      errorCode(PREFIX.BUSINESS, 'digest-expired'),
      'digest cursor expired, call renderDigest again',
    );
  cache.touch(token);
  if (entry.mode !== 'chunked' || !Array.isArray(entry.chunks)) {
    throw new RemoteError(
      errorCode(PREFIX.PROTOCOL, 'bad-request'),
      'digest cursor points to a full document, call renderDigest again',
    );
  }
  const index = Number(parsed.index);
  if (!Number.isInteger(index) || index < 1 || index >= entry.chunks.length) {
    throw new RemoteError(
      errorCode(PREFIX.PROTOCOL, 'bad-request'),
      `digest chunk index out of range: ${parsed.index}`,
    );
  }
  const done = index === entry.chunks.length - 1;
  const html = entry.chunks[index] + (done ? entry.built.tail : '');
  return {
    mode: 'chunked',
    html,
    bytes: Buffer.byteLength(html, 'utf8'),
    totalBytes: entry.bytes,
    chunks: entry.chunks.length,
    chunk: index,
    nextCursor: done ? null : JSON.stringify({ token, index: index + 1 }),
    tail: done ? entry.built.tail : '',
    done,
  };
}

class MathLectureService extends TypertRemoteService {
  constructor(ctx, config, store) {
    super(ctx, 'mathLecture', { namespace: 'mathLecture' });
    this.config = config;
    this.store = store;
    this.logger = createHostLogger();
    /* 汇总分片缓存：游标 token → 已渲染文档，服务 renderDigest 命中与 renderDigestChunk 续片。 */
    this.digestCache = new DigestCache();
    /* 正文取件缓存：页签重开命中同一字符串，不重复读盘（TK-88）。 */
    this.lectureFileCache = new LectureFileCache();
    this.chapters = loadChapters(config.projectDir);
    this.intentQueue = new IntentQueue();
    this.operationBus = createMathLectureOperations(
      this,
      createPhase2Handlers(this, { intentQueue: this.intentQueue }),
    );
    this.bus = this.operationBus;
  }

  /* 统一封装 store 取数：分类错误码透传为 RemoteError，消息脱敏；RemoteError 不二次包装。
   * 异步取数（renderDigest）同口径封装（TK-101 / D11-#6）：返回 Promise 时挂失败映射。 */
  runStore(fn, details) {
    try {
      const out = fn();
      if (out && typeof out.then === 'function') {
        return out.then(undefined, (err) => {
          throw mapStoreError(err, details);
        });
      }
      return out;
    } catch (err) {
      throw mapStoreError(err, details);
    }
  }

  /* 列讲次：预建索引 + 数据文件夹识别报告。 */
  async listLectures() {
    return this.runStore(() => ({
      index: this.store.readIndex(),
      recognition: recognizeFolder(this.config.lectureSourceDir, this.chapters),
    }));
  }

  /* 读一讲：块清单 + 内容源。 */
  async readLecture(key) {
    return this.runStore(
      () => {
        const manifest = this.store.readManifest(key);
        if (!manifest)
          throw new RemoteError(errorCode(PREFIX.BUSINESS, 'not-found'), `lecture ${key} has no manifest`, { key });
        return { manifest, content: this.store.readContent(key) };
      },
      { key },
    );
  }

  /* 读构建后的双风格单文件全文（面板 iframe 取件用，替代不可靠的 /api/file）。
   * 按索引的 outputFile 解析到批量产物 out/lectures/<outputFile>，路径守卫与缓存见 readLectureDocument。 */
  async readLectureFile(key) {
    return this.runStore(() => readLectureDocument(this.store, key, this.lectureFileCache), { key });
  }

  /* 读单块内容。 */
  async readBlock(key, blockId) {
    return this.runStore(
      () => {
        const content = this.store.readContent(key);
        if (!content)
          throw new RemoteError(errorCode(PREFIX.BUSINESS, 'not-found'), `lecture ${key} has no content`, { key });
        const block = content.blocks.find((b) => b.id === blockId);
        if (!block)
          throw new RemoteError(errorCode(PREFIX.BUSINESS, 'not-found'), `block ${blockId} not in ${key}`, {
            key,
            blockId,
          });
        return block;
      },
      { key, blockId },
    );
  }

  /* 跨讲定位查询（「第3讲 例3.5」「第三讲例四」）。 */
  async query(text) {
    if (typeof text !== 'string' || !text.trim()) {
      throw new RemoteError(errorCode(PREFIX.PROTOCOL, 'bad-request'), 'query requires non-empty text');
    }
    return this.runStore(() => locate(this.store, text), { text });
  }

  /* 全部例题，可按讲次/难度筛选。 */
  async listExamples(filter) {
    return this.runStore(() => listExamples(this.store, filter || {}), { filter });
  }

  /* 跨讲全文检索（正文/注释/答案，块级定位）；与例题定位 query 平行，不改动既有定位语义。
   * filter = { lecture, type, limit }；命中 {lecture, blockId, anchor, label, title, snippet, score}。
   *
   * TK-76（D82① 取「host 标内部 API + REQ/ACC 标暂缓」）：本方法是 host 侧内部 API，面板当前没有挂载它，
   * 也不发这个请求——面板的搜索只有篇内查找与例题定位两条路。挂载与命中高亮接线随 H1 跨讲全文搜索
   * （TK-187，6b）一起做，届时要同步 requirements §7 与 acceptance 的 F19 行。 */
  async searchFulltext(text, filter) {
    if (typeof text !== 'string' || !text.trim()) {
      throw new RemoteError(errorCode(PREFIX.PROTOCOL, 'bad-request'), 'searchFulltext requires non-empty text');
    }
    return this.runStore(() => searchFulltext(this.store, text, filter || {}), { text, filter });
  }

  /* 错题汇总：按讲次/难度/掌握态聚合 + 复习队列。 */
  async wrongbookSummary() {
    return this.runStore(() => {
      const wb = this.store.readSidecar('wrongbook');
      const entries = wb.entries || [];
      const byLecture = {};
      const byDifficulty = { easy: 0, medium: 0, hard: 0 };
      let mastered = 0;
      for (const e of entries) {
        byLecture[e.lecture] = (byLecture[e.lecture] || 0) + 1;
        if (e.difficulty && byDifficulty[e.difficulty] != null) byDifficulty[e.difficulty]++;
        if (e.mastered) mastered++;
      }
      const dueQueue = entries
        .filter((e) => !e.mastered && e.review && e.review.dueAt)
        .sort((a, b) => String(a.review.dueAt).localeCompare(String(b.review.dueAt)))
        .map((e) => ({
          id: e.id,
          lecture: e.lecture,
          blockId: e.blockId,
          label: e.label,
          dueAt: e.review.dueAt,
          stage: e.review.stage,
        }));
      return {
        total: entries.length,
        mastered,
        pending: entries.length - mastered,
        byLecture,
        byDifficulty,
        dueQueue,
        revision: wb.revision,
      };
    });
  }

  /* sidecar 读。 */
  async readSidecar(kind) {
    if (!SIDECAR_KINDS.includes(kind))
      throw new RemoteError(errorCode(PREFIX.PROTOCOL, 'bad-request'), `unknown sidecar kind ${kind}`, { kind });
    return this.runStore(() => this.store.readSidecar(kind), { kind });
  }

  /* sidecar 写（乐观并发）。 */
  async writeSidecar(kind, data, expectedRevision) {
    if (!SIDECAR_KINDS.includes(kind))
      throw new RemoteError(errorCode(PREFIX.PROTOCOL, 'bad-request'), `unknown sidecar kind ${kind}`, { kind });
    if (data == null || typeof data !== 'object')
      throw new RemoteError(errorCode(PREFIX.PROTOCOL, 'bad-request'), 'sidecar data must be an object');
    try {
      return this.store.writeSidecar(kind, () => data, expectedRevision);
    } catch (err) {
      const mapped = mapStoreError(err, { kind });
      if (mapped.code === errorCode(PREFIX.BUSINESS, 'revision-conflict')) {
        this.logger.error('writeSidecar revision conflict', { kind });
      } else {
        this.logger.error('writeSidecar failed', { kind, error: mapped.message });
      }
      throw mapped;
    }
  }

  reindexIndexes(params) {
    return this.runStore(() => rebuildQueryIndexes(this.store, params), { scope: params && params.scope });
  }

  dispose() {
    if (this.intentQueue) this.intentQueue.dispose();
  }

  /* 数据文件夹识别（第N讲规则 + 章聚类）。 */
  async recognizeFolder(dir) {
    return this.runStore(() => recognizeFolder(dir || this.config.lectureSourceDir, this.chapters), { dir });
  }

  /* 题目汇总（additive，不动既有方法）：把全部例题 + 错题渲染成一份自包含
   * 双风格 HTML，供面板 iframe srcdoc 直接显示。取数走 listExamples 同一条路径。
   * filter = {scope:'all'|'examples'|'wrongbook', lecture, chapter, difficulty}，缺省全部。
   * 文档 ≤ 8MB 时一次返回 {mode:'full', html}；超过时按讲次 section 分片，
   * 首片随文档头返回，后续由 renderDigestChunk(cursor) 续片，游标不切断任何标签。 */
  async renderDigest(filter) {
    return this.runStore(async () => (await renderDigestDocument(this.store, filter, this.digestCache)).response, {
      filter,
    });
  }

  /* 汇总续片：cursor 为上一片返回的 nextCursor（JSON 字符串 {token,index}）。
   * 末片带 done:true 并附 tail（</main> 与阅读脚本），Client 顺序拼接即成完整一页。 */
  async renderDigestChunk(cursor) {
    return this.runStore(() => digestChunkResponse(this.digestCache, cursor), { cursor });
  }
}

/* 汇总分片游标 token：讲次 + 内容指纹（条目/块数/体积/错题修订）+ 筛选条件决定，同一次汇总内稳定。 */
function digestToken(collected, filter) {
  const raw = JSON.stringify({
    items: collected.items.map((i) => `${i.lectureKey}:${i.block.id}`),
    content: collected.contentMeta || [],
    wrong: collected.wrongbookRevision,
    filter: filter || {},
  });
  let h1 = 0x811c9dc5;
  for (let i = 0; i < raw.length; i++) {
    h1 ^= raw.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return 'dg' + (h1 >>> 0).toString(36) + '-' + collected.items.length;
}

/* 用公开 Remote 装饰器在纯 JS 里登记 RPC 动词（等价于 TS @Remote('name')）。
 * addInitializer 立即以原型为 prototype 的哑实例运行，把动词描述符写到原型上。 */
function markRemote(proto, method, exportName) {
  const decorate = Remote(exportName || method);
  decorate(proto[method], {
    kind: 'method',
    name: method,
    static: false,
    private: false,
    addInitializer(fn) {
      fn.call(Object.create(proto));
    },
  });
}
const mathLectureOperationBus = createMathLectureOperations(MathLectureService.prototype, {}, { includePhase2: true });
for (const op of mathLectureOperationBus.list()) {
  if (op.home !== 'host' || (!op.channels.includes('service') && !op.channels.includes('rpc'))) continue;
  if (!op.legacy) {
    MathLectureService.prototype[op.rpcName] = async function dispatchPhase2Rpc(...args) {
      const params = Object.fromEntries(op.parameters.map((name, index) => [name, args[index]]));
      const result = await this.operationBus.dispatch({ v: 1, op: op.name, params, ctx: { caller: 'rpc' } });
      if (!result.ok) {
        throw new RemoteError(
          result.error.code,
          sanitizeErrorMessage(result.error.message),
          sanitizeValue(result.error.details),
        );
      }
      return result.data;
    };
  }
  markRemote(MathLectureService.prototype, op.rpcName, op.rpcName);
}

export function apply(ctx, config) {
  const parsed = parseConfig(config);
  /* 资产探测（TK-27 止血）：vendor 风格资产缺失时早失败附指引，不等渲染期才报错。 */
  assertDigestAssets();
  const store = new Store(parsed, { logger: createHostLogger() });
  // Service 基类在构造时注册到 ctx，并随所属 fiber 卸载自动移除。
  const service = new MathLectureService(ctx, parsed, store);
  ctx.effect(() => () => service.dispose(), 'math-lecture-panel: intent queue');
}
