/* 高数讲义面板 · 单包双半插件 `@aixineiar/math-lecture` 的 Host 供数半（本文件无视觉）。
 * 暴露 ctx.remote.mathLecture 命名空间：列讲次/读内容/跨讲查询/全部例题/错题汇总/sidecar 读写/数据文件夹识别。
 * Client UI 半与本半装在同一个插件包里（同目录 client.js + src/panel/**），两半同包发布。
 * RPC 机制依据 @deepseek-ai/dsh-typert-protocol 的 Remote 标记 + cordis 的 ctx.provide 注册。 */
import fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { Remote, RemoteError } from '@deepseek-ai/dsh-typert-protocol';
import { Store, SIDECAR_KINDS, EDIT_OP_SCHEMA, resolveInside } from './lib/store.mjs';
import { recognizeFolder, normalizeChapterId } from './vendor/shared/recognition.mjs';
import { locate, listExamples, searchFulltext, reindexIndexes as rebuildQueryIndexes } from './lib/query.mjs';
import {
  collectDigestItems,
  buildDigestDocument,
  assembleDigest,
  collectCollectionItems,
  buildCollectionToc,
} from './lib/digest.mjs';
import { assertDigestAssets } from './lib/assets.mjs';
import { guardedRead } from './vendor/shared/read-json.mjs';
import { PREFIX, errorCode, classifyCode, errText } from './vendor/shared/errors.mjs';
import {
  createMathLectureOperations,
  HOST_RPC_PROJECTION_NAMES,
  assertHostServiceShape,
} from './vendor/math/operations.mjs';
import { MATH_SUBJECT } from './vendor/math/subject.mjs';
import { createPhase2Handlers, resetPhase2EphemeralState } from './vendor/math/phase2-handlers.mjs';
import { createPhase3Handlers, resetPhase3EphemeralState } from './vendor/math/phase3-handlers.mjs';
import { IntentQueue } from './vendor/engine/node/intent-queue.mjs';
import { OperationError } from './vendor/engine/node/ai-bus.mjs';
import { TIMELINE_CAPACITY } from './vendor/engine/node/timeline.mjs';
import { nxRow, nxTagLectureOf } from './vendor/shared/nx-row.mjs';
import { registerMathLectureTools } from './lib/tools.mjs';
import {
  createWorkspaceManager,
  effectiveConfigFor,
  snapshotFromDiscovery,
  writeActiveWorkspaceId,
} from './lib/workspaces.mjs';

export const inject = ['typertGateway'];

/* 目录键默认值按运行形态选择（TK-21 / D11-#2）：
 * - 开发/源码 link：模块位于 <仓库根>/src/plugin/math-lecture，上溯三级为仓库根，
 *   沿用 `src/content` + 仓库 `out/` + 仓库内 `data/sidecar`；
 * - npm 安装：包目录自带 content/、schema/、out/，没有仓库根，此时 projectDir 取包目录、
 *   contentDir 取 content/；学习记录（sidecar）写到 $DSH_HOME/math-lecture/sidecar，
 *   不写进 node_modules 包目录（升级/重装会丢）。
 * 两种形态都按 import.meta.url 推导，不写盘符或 POSIX 绝对路径字面量。 */
const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(MODULE_DIR, '../../..');
const INSTALLED_BUNDLE =
  fs.existsSync(path.join(MODULE_DIR, 'content', 'l1', 'content.json')) &&
  !fs.existsSync(path.join(REPO_ROOT, 'src', 'content', 'l1', 'content.json'));
function defaultDshHome() {
  const configured = process.env.DSH_HOME;
  if (typeof configured === 'string' && configured.trim() !== '') return path.resolve(configured);
  return path.join(homedir(), '.dsh');
}
const DEFAULT_PROJECT_DIR = INSTALLED_BUNDLE ? MODULE_DIR : REPO_ROOT;
const DEFAULT_CONTENT_DIR = INSTALLED_BUNDLE ? 'content' : 'src/content';
const DEFAULT_SIDECAR_DIR = INSTALLED_BUNDLE ? path.join(defaultDshHome(), 'math-lecture', 'sidecar') : 'data/sidecar';

/* 配置字符串键统一口径（TK-153 / D7-#28）：显式空串与纯空白一律 config-invalid 早失败。
 * default 包在最外层，缺省输入短路取默认值（zod 4 语义），TK-21 的 lectureSourceDir 默认留空
 * 与识别侧 directory-not-found 软错误路径保持不变。目录键默认值以本处为单源。
 * prefault({})（DSH 0.3.0-rc.2 / Cordis 4.2.0 适配）：宿主与 parseConfig 会把 undefined 入参交给
 * Standard Schema；先补成空对象再走五键默认，整行 config 省略时也能解析出完整默认配置。 */
const notBlank = (v) => v.trim() !== '';
const BLANK_ISSUE = { message: 'must not be blank' };

export const Config = z
  .object({
    projectDir: z.string().min(1).refine(notBlank, BLANK_ISSUE).default(DEFAULT_PROJECT_DIR),
    /* 默认留空（TK-21）：不再硬编码个人讲义目录；未设置时 recognizeFolder 显式报 directory-not-found。 */
    lectureSourceDir: z.string().min(1).refine(notBlank, BLANK_ISSUE).default(''),
    outDir: z.string().min(1).refine(notBlank, BLANK_ISSUE).default('out'),
    contentDir: z.string().min(1).refine(notBlank, BLANK_ISSUE).default(DEFAULT_CONTENT_DIR),
    sidecarDir: z.string().min(1).refine(notBlank, BLANK_ISSUE).default(DEFAULT_SIDECAR_DIR),
  })
  .prefault({});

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

/* ── 宿主已解析配置的原始输入（DSH 0.3.0-rc.2 / Cordis 4.2.0 适配）────────────────────────
 * Cordis 4.2.0 在调用 apply 前先用 Standard Schema 解析导出的 Config，并把回填了默认值的规范化
 * 结果作为 config 传入：缺省的 lectureSourceDir 到这里已是 ''。TK-153 的严格口径针对「原始配置」
 * （显式空串/纯空白早失败），若对这份规范化结果再跑一遍 parseConfig，就会把 schema 自己回填的
 * 默认值误判成显式空串（Too small / must not be blank），整条插件 fiber 启用失败。
 * 宿主 fiber 公开的 rawConfig 保留解析前的输入：apply 校验原始输入，显式空串仍由 Config / parseConfig
 * 拒绝；没有 rawConfig 的旧宿主或直接调用回退到入参（旧宿主传进来的本就是原始配置）。 */
function rawConfigFor(ctx, config) {
  const fiber = ctx && ctx.fiber;
  return fiber && 'rawConfig' in fiber ? fiber.rawConfig : config;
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
/* 实例 salt（docs/workspaces-design.md §3.5）：每个 DigestCache 实例唯一，并入 digestToken 的
 * 哈希输入。切工作区后新缓存 token 必不可能等于旧缓存 token，旧 cursor 自然 digest-expired；
 * cursor 外形 {token,index} 不变。进程内单调递增即可：cursor 本就是宿主进程内存态，跨进程本就失效。 */
let digestCacheSaltSeq = 0;
export class DigestCache {
  constructor(budgetBytes = DIGEST_CACHE_BUDGET_BYTES) {
    digestCacheSaltSeq += 1;
    this.salt = `dc${digestCacheSaltSeq.toString(36)}`;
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
  return renderCollectedDocument(store, collected, f, cache, memo);
}

/* 取数已定后的「缓存命中 → 冷构建 + 分片 → 响应」编排：digest.render 与
 * digest.renderCollection 共用同一份实现与**同一份缓存实例**（32MiB 预算共享，
 * NX-02 验收④）。filter 只参与游标 token 计算，不影响渲染。 */
async function renderCollectedDocument(store, collected, filter, cache, contentCache) {
  const f = filter || {};
  const memo = contentCache instanceof Map ? contentCache : new Map();
  /* salt 并入 token 哈希输入（§3.5）：新工作区新 DigestCache 的 token 不可能命中旧游标。 */
  const token = digestToken(collected, f, cache && cache.salt);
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

/* ── NX-02（W11）：集合文档渲染与查询操作 host 半实现 ────────────────────
 * 权威：21-nx-ops-spec §2.1（timeline 三条）/§2.2（collection 三条 host 半）/§2.4（renderCollection）。
 * 渲染走 digest 同一条管线（collectCollectionItems 出的条目形态与 collectDigestItems 逐字相同，
 * 因此分组、KaTeX 预渲染、锚点、样式子集、分片、缓存全复用），差别只在取数口径与输出多出
 * toc / warnings 两个字段（§2.4 output）。缓存是**同一个 DigestCache 实例**：集合文档与全量汇总
 * 共享 32MiB 预算与同一条 LRU 淘汰序（NX-02 验收④）。 */

/* 工具通道输出字节上限（§3.4 R11：工具 50 行 / 输出 64KiB 截断并给 nextOffset）。 */
const TOOL_OUTPUT_LIMIT_BYTES = 64 * 1024;

function channelOf(env) {
  const caller = env && env.ctx && env.ctx.caller;
  if (caller === 'intent') return 'tool';
  return caller || 'service';
}

/* 通道级默认 limit（§2.0 channelDefault(tool):50）：入参 schema 的 default 是 service/rpc 口径，
 * 工具通道未显式给 limit 时改取注册表上声明的 channelDefaults.tool.limit（单源即注册表本身）。 */
function channelLimit(opName, env, params, fallback) {
  const operation = env && env.bus && typeof env.bus.get === 'function' ? env.bus.get(opName) : null;
  const declared =
    operation && operation.channelDefaults && operation.channelDefaults.tool
      ? operation.channelDefaults.tool.limit
      : undefined;
  const explicit = env && env.rawParams ? env.rawParams.limit : undefined;
  if (explicit !== undefined) return params.limit;
  if (channelOf(env) === 'tool' && Number.isInteger(declared)) return declared;
  return Number.isInteger(params.limit) ? params.limit : fallback;
}

/* 工具通道按 64KiB 截断：二分找最长可容前缀（至少保留 1 行，保证 nextOffset 一定前进）。 */
function fitToolOutput(items) {
  const fits = (count) => Buffer.byteLength(JSON.stringify(items.slice(0, count)), 'utf8') <= TOOL_OUTPUT_LIMIT_BYTES;
  if (fits(items.length)) return { items, cut: false };
  let low = 1;
  let high = items.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(mid)) low = mid;
    else high = mid - 1;
  }
  return { items: items.slice(0, Math.max(1, low)), cut: true };
}

function sortTimeline(list, order) {
  const direction = order === 'asc' ? 1 : -1;
  return [...list].sort((a, b) => {
    const delta = Date.parse(a.at) - Date.parse(b.at);
    if (delta) return delta * direction;
    return String(a.id).localeCompare(String(b.id)) * direction;
  });
}

function assertRange(from, to) {
  if (from == null || to == null) return;
  if (Date.parse(from) > Date.parse(to)) {
    throw new OperationError('bad-request', 'timeline range: from must not be later than to', { from, to });
  }
}

/* 集合文档渲染：与 renderDigestDocument 同一条编排，取数改按选择集，输出多 toc / warnings。 */
export async function renderCollectionDocument(store, selection, title, cache, contentCache) {
  const memo = contentCache instanceof Map ? contentCache : new Map();
  const collected = collectCollectionItems(store, selection, memo);
  if (!collected.items.length) {
    /* §2.4：全部块缺失回 not-found。 */
    throw new RemoteError(
      errorCode(PREFIX.BUSINESS, 'not-found'),
      'collection has no renderable block: every selected block is missing from the current content',
      { requested: Array.isArray(selection) ? selection.length : 0, warnings: collected.warnings.slice(0, 8) },
    );
  }
  const { response } = await renderCollectedDocument(
    store,
    collected,
    { collection: title || '', selection: collected.selection },
    cache,
    memo,
  );
  /* §2.4 output 把 mathErrors 声明成整数（条数），而 digest.render 的既有 wire 里该字段是
   * 错误明细数组（stats.mathErrors）——既有 wire 不动，新操作按其条数口径给整数。 */
  const mathErrors = Array.isArray(response.mathErrors) ? response.mathErrors.length : response.mathErrors;
  return { ...response, mathErrors, toc: buildCollectionToc(collected), warnings: collected.warnings };
}

/* 撤销栈与 phase2 的 data.undo 共用同一张表（按 kind 取栈）：collection.remove 的撤销
 * 走既有 data.undo 实现，不另立一套撤销通道。 */
function pushUndo(service, kind, action) {
  service.phase2UndoStacks ||= new Map();
  const stack = service.phase2UndoStacks.get(kind) || [];
  stack.push(action);
  while (stack.length > 64) stack.shift();
  service.phase2UndoStacks.set(kind, stack);
}

function collectionId(entries, now) {
  const stamp = String(now).padStart(13, '0');
  const used = new Set(
    (entries || [])
      .map((entry) => String(entry.id || '').match(/^col-([0-9]{13})-([0-9]{3})$/))
      .filter(Boolean)
      .filter((match) => match[1] === stamp)
      .map((match) => Number(match[2])),
  );
  let sequence = 1;
  while (used.has(sequence)) sequence += 1;
  return `col-${stamp}-${String(sequence).padStart(3, '0')}`;
}

function sameSelection(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((item, index) => item.lecture === b[index].lecture && item.blockId === b[index].blockId);
}

/* ── NX-03（W12）：统一查询八分支扇出（§2.3）─────────────────────────────
 * 分支口径：
 *   lectures / examples → 复用 locate（函数体零改，query/candidates/hits/items/stats 逐字回归）；
 *   fulltext            → 复用 searchFulltext（PX-1=a 维持挂载，wire 逐字不动）；
 *   bookmarks/marks/wrongbook/tags → 读既有 sidecar 条目；
 *   timeline            → 读时间线追加日志。
 * 行结构由 shared/nx-row.mjs 单源序列化（§3.4）；路径元信息（chapterTitle/lectureLabel/blockLabel）
 * 一律在 host 侧填好：章名取 index.chapters（D29：不补 chapter 字段，client 不存章名副本）。 */
const UNIFIED_BRANCH_TYPES = Object.freeze([
  'lectures',
  'examples',
  'fulltext',
  'bookmarks',
  'marks',
  'wrongbook',
  'tags',
  'timeline',
]);

const keywordHit = (text, fields) => {
  const needle = String(text || '').toLowerCase();
  if (!needle) return false;
  return fields.some((field) =>
    String(field == null ? '' : field)
      .toLowerCase()
      .includes(needle),
  );
};

/* 分支行构造的共用上下文：讲次表与章表（章名单源 index.chapters）。 */
function unifiedContext(service) {
  const index = service.store.readIndex();
  const chapters = new Map((index.chapters || []).map((c) => [normalizeChapterId(c.id), c.title || '']));
  const lectures = new Map((index.lectures || []).map((l) => [l.key, l]));
  const metaOf = (lectureKey) => {
    const lecture = lectures.get(lectureKey);
    if (!lecture) return { lectureNumber: undefined, lectureTitle: '', chapterId: undefined, chapterTitle: '' };
    const chapterId = normalizeChapterId(lecture.chapterId);
    return {
      lectureNumber: lecture.number,
      lectureTitle: lecture.title || '',
      chapterId,
      chapterTitle: chapters.get(chapterId) || '',
    };
  };
  return { index, chapters, lectures, metaOf };
}

/* 八分支取数：每支返回 {type, rows, skipped?}。不在这里做总限裁剪。
 * room 是本分支的剩余合计额度（limit - 已取行数），只供 examples 的回退出额裁剪。 */
function unifiedBranchRows(service, text, type, context, room = Infinity) {
  const { metaOf } = context;
  if (type === 'lectures') {
    const located = locate(service.store, text);
    const wanted = located.query && located.query.lectureNumber != null ? located.query.lectureNumber : null;
    const rows = [];
    for (const lecture of context.index.lectures || []) {
      const matched =
        wanted != null
          ? lecture.number === wanted
          : keywordHit(text, [lecture.title, `第${lecture.number}讲`, String(lecture.number)]);
      if (!matched) continue;
      const meta = metaOf(lecture.key);
      rows.push(
        nxRow({
          lecture: lecture.key,
          lectureNumber: meta.lectureNumber,
          lectureTitle: meta.lectureTitle,
          chapterId: meta.chapterId,
          chapterTitle: meta.chapterTitle,
        }),
      );
    }
    return { type, rows };
  }
  if (type === 'examples') {
    const located = locate(service.store, text);
    /* TK-16（D7-#6）：`locate` 只按讲次号/例题序号/标签打分，纯文本查询恒无候选。
     * 无候选时回退全文索引，过滤交给 searchFulltext 自己（type:'example'），
     * 出额取 min(20, 本分支剩余额度)，不挤占 fulltext 的合计上限。 */
    const fallback = located.candidates.length
      ? []
      : searchFulltext(service.store, text, { type: 'example', limit: 50 }).hits.slice(
          0,
          Math.min(20, Math.max(0, room)),
        );
    const candidates = located.candidates.length
      ? located.candidates
      : fallback.map((hit) => ({
          lecture: hit.lecture,
          lectureNumber: hit.lectureNumber,
          blockId: hit.blockId,
          anchor: hit.anchor,
          label: hit.label,
          title: hit.title,
          score: hit.score,
          type: hit.type,
        }));
    const rows = candidates.map((candidate) => {
      const meta = metaOf(candidate.lecture);
      return nxRow({
        lecture: candidate.lecture,
        lectureNumber: candidate.lectureNumber ?? meta.lectureNumber,
        lectureTitle: meta.lectureTitle,
        chapterId: meta.chapterId,
        chapterTitle: meta.chapterTitle,
        blockId: candidate.blockId,
        anchor: candidate.anchor,
        label: candidate.label,
        title: candidate.title,
        score: candidate.score,
        blockLabel: candidate.label,
      });
    });
    return { type, rows };
  }
  if (type === 'fulltext') {
    const found = searchFulltext(service.store, text, { limit: 500 });
    const rows = found.hits.map((hit) => {
      const meta = metaOf(hit.lecture);
      return nxRow({
        lecture: hit.lecture,
        lectureNumber: hit.lectureNumber ?? meta.lectureNumber,
        lectureTitle: meta.lectureTitle,
        chapterId: meta.chapterId,
        chapterTitle: meta.chapterTitle,
        blockId: hit.blockId,
        anchor: hit.anchor,
        label: hit.label,
        title: hit.title,
        snippet: hit.snippet,
        score: hit.score,
        blockLabel: hit.label,
      });
    });
    return { type, rows };
  }
  if (type === 'timeline') {
    /* 时间线分支：按摘要/标签/条目 id/kind/op 命中（事件无正文，命中面就这几项）。 */
    const events = service.store.timelineStore.readEvents().events;
    const rows = events
      .filter((event) => keywordHit(text, [event.summary, event.label, event.entryId, event.kind, event.op]))
      .map((event) => {
        const meta = metaOf(event.lecture);
        return nxRow({
          /* D152 B1：无讲次事件（如 collections 的 save/remove）按 §3.4 加性口径出空串讲次，
           * 须显式标 lectureSource:'other'，nxRow 只对这类行放行空串。 */
          lecture: event.lecture || '',
          lectureSource: event.lecture ? 'lecture' : 'other',
          lectureNumber: meta.lectureNumber,
          lectureTitle: meta.lectureTitle,
          chapterId: meta.chapterId,
          chapterTitle: meta.chapterTitle,
          label: event.label,
          entryId: event.entryId,
          at: event.at,
          op: event.op,
          blockLabel: event.label,
        });
      });
    return { type, rows };
  }
  /* bookmarks / marks / wrongbook / tags：sidecar 条目按关键字命中。 */
  const data = service.store.readSidecar(type);
  const entries = Array.isArray(data.entries) ? data.entries : [];
  if (type === 'tags' && entries.length === 0) {
    /* §2.3：tags kind 无数据时回空组并置 skipped:'capability-unsupported'，不阻断其余分支。 */
    return { type, rows: [], skipped: 'capability-unsupported' };
  }
  const fieldsByType = {
    bookmarks: (entry) => [entry.title, entry.note, entry.label],
    marks: (entry) => [entry.quote, entry.note, entry.label],
    wrongbook: (entry) => [entry.label, entry.title, entry.note],
    tags: (entry) => [entry.name, entry.note],
  };
  const rows = entries
    .filter((entry) => keywordHit(text, fieldsByType[type](entry)))
    .map((entry) => {
      /* D152 B2：行内讲次与 path 必须同源派生。tags 条目没有 lecture 字段，取首个 target 的讲次；
       * 用 metaOf(entry.lecture) 会取空，lectureLabel/chapterTitle 缺失＝行内与路径异源。
       * NX-05（D153 O1）：派生收进 nxTagLectureOf——targets 为空时返回空串，按非讲次源行处理，
       * 不编造讲次（`lectureSource:'other'` + `path.lectureLabel:''`）。 */
      const lectureKey = type === 'tags' ? nxTagLectureOf(entry) : entry.lecture || '';
      const meta = metaOf(lectureKey);
      const common = {
        lecture: lectureKey,
        lectureSource: lectureKey ? 'lecture' : 'other',
        lectureNumber: meta.lectureNumber,
        lectureTitle: meta.lectureTitle,
        chapterId: meta.chapterId,
        chapterTitle: meta.chapterTitle,
        entryId: entry.id,
        note: entry.note,
        blockLabel: entry.label || entry.title || entry.name,
      };
      if (type === 'bookmarks')
        return nxRow({ ...common, blockId: entry.blockId, anchor: entry.anchor, title: entry.title });
      if (type === 'marks')
        return nxRow({ ...common, blockId: entry.blockId, label: entry.label, color: entry.color, title: entry.quote });
      if (type === 'wrongbook')
        return nxRow({ ...common, blockId: entry.blockId, label: entry.label, mastered: entry.mastered === true });
      return nxRow({
        ...common,
        title: entry.name,
        color: entry.color,
        targetCount: Array.isArray(entry.targets) ? entry.targets.length : 0,
      });
    });
  return { type, rows, metadata: { revision: data.revision || 0 } };
}

/* 工具通道 64KiB 截断（§3.4 R11，与 timeline.query 同一把尺）：按「分支顺序摊平后的行前缀」二分，
 * 保住行序与八分支骨架（被截断的分支留空组，不整支丢弃）。
 * 单行就超预算时回 quota-exceeded——不静默丢行，也不返回超预算响应。 */
export function fitUnifiedOutput(groups, budgetBytes) {
  const flat = [];
  for (const group of groups) for (const row of group.items) flat.push({ type: group.type, row });
  const regroup = (count) => {
    const sliced = groups.map((group) => ({ type: group.type, items: [] }));
    const byType = new Map(sliced.map((group) => [group.type, group]));
    for (let index = 0; index < count; index += 1) byType.get(flat[index].type).items.push(flat[index].row);
    return sliced;
  };
  const bytesOf = (count) => Buffer.byteLength(JSON.stringify(regroup(count)), 'utf8');
  if (bytesOf(flat.length) <= budgetBytes) return { cut: false, groups, total: flat.length };
  if (bytesOf(1) > budgetBytes) {
    throw new OperationError('quota-exceeded', 'query.unified: a single row exceeds the tool output budget', {
      budgetBytes,
      rows: flat.length,
    });
  }
  let low = 1;
  let high = flat.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (bytesOf(mid) <= budgetBytes) low = mid;
    else high = mid - 1;
  }
  return { cut: true, groups: regroup(low), total: low };
}

/* 统一查询（§2.3 output）：groups 按 §2.6 的八分支顺序，limit 为每页的全分支合计上限；
 * stats.branches 记每支的本页行数、配额与可匹配总数、耗时（skipped 只在能力缺席时出现）。
 * ST-47（W19）：小 limit 下不再按分支顺序把预算吃光——先让每支取到候选，再按「每轮各支各取
 * 一行」轮转均配（examples 不再饿死 fulltext）；分支拿 0 配额但 available>0 时，stats 里
 * 的 quota=0 就是明确空因。offset 为续取起点（工具面透传上一页 nextOffset），配额窗口按
 * offset+limit 计，轮转序列因此前缀稳定，续取不重不漏。
 * 工具通道再叠一层 64KiB 字节截断（§3.4 R11）：截断时置 truncated 并给 nextOffset
 * （已交付行数＝offset+本页行数口径）。 */
function unifiedQuery(service, params, env) {
  const text = String(params.text || '').trim();
  const include =
    Array.isArray(params.include) && params.include.length ? new Set(params.include) : new Set(UNIFIED_BRANCH_TYPES);
  const limit = channelLimit('query.unified', env, params, 200);
  const offset = Number.isInteger(params.offset) && params.offset > 0 ? params.offset : 0;
  const windowEnd = offset + limit;
  const context = unifiedContext(service);
  /* 每支先取到 windowEnd 行候选；examples 的回退出额也按 windowEnd 计（不再受前序分支挤占）。 */
  const fetched = [];
  for (const type of UNIFIED_BRANCH_TYPES) {
    if (!include.has(type)) continue;
    const started = Date.now();
    const branch = unifiedBranchRows(service, text, type, context, windowEnd);
    fetched.push({
      type,
      rows: branch.rows,
      ms: Date.now() - started,
      ...(branch.skipped ? { skipped: branch.skipped } : {}),
    });
  }

  /* 轮转均配：第 n 轮每支各取第 n 行，直到 windowEnd 行。只有还有候选的分支参与，
   * 所以空分支不会白占一轮；有候选的分支在这一层拿到的配额由 limit 均分决定。 */
  const allocated = new Map(fetched.map((branch) => [branch.type, []]));
  const flat = [];
  let round = 0;
  while (flat.length < windowEnd) {
    let progressed = false;
    for (const branch of fetched) {
      if (flat.length >= windowEnd) break;
      const row = branch.rows[round];
      if (row === undefined) continue;
      allocated.get(branch.type).push(row);
      flat.push({ type: branch.type, row });
      progressed = true;
    }
    if (!progressed) break;
    round += 1;
  }
  /* offset 之前的行是上一页已交付的前缀，本页只取窗口尾段；分支配额同步扣掉已交付部分。 */
  const page = flat.slice(offset, windowEnd);
  const pageByType = new Map(fetched.map((branch) => [branch.type, []]));
  for (const item of page) pageByType.get(item.type).push(item.row);
  let groups = fetched.map((branch) => ({ type: branch.type, items: pageByType.get(branch.type) }));
  let total = page.length;
  /* 还有候选没进窗口（或本页被 offset 截掉一部分）即置 truncated，供工具侧决定是否续取。 */
  let truncated = fetched.some((branch) => branch.rows.length > allocated.get(branch.type).length);
  const branches = fetched.map((branch) => ({
    type: branch.type,
    count: pageByType.get(branch.type).length,
    quota: allocated.get(branch.type).length,
    available: branch.rows.length,
    ms: branch.ms,
    ...(branch.skipped ? { skipped: branch.skipped } : {}),
  }));

  let nextOffset = null;
  if (channelOf(env) === 'tool') {
    /* 预算里留 1KiB 给信封字段（text/total/truncated/nextOffset/stats），保证整个 data 不超 64KiB。 */
    const fitted = fitUnifiedOutput(groups, TOOL_OUTPUT_LIMIT_BYTES - 1024);
    if (fitted.cut) {
      groups = fitted.groups;
      total = fitted.total;
      truncated = true;
      nextOffset = offset + total;
      /* 分支计数跟随截断后的实际交付行数，避免 stats 与 groups 互相打脸。 */
      const delivered = new Map(groups.map((group) => [group.type, group.items.length]));
      for (const branch of branches) branch.count = delivered.get(branch.type) || 0;
    }
    /* 未截断时也给续取起点（已交付行数，含 0），工具侧可据此判断「是否还有剩余」。 */
    if (nextOffset === null) nextOffset = offset + total;
  }
  return { text, groups, total, truncated, nextOffset, stats: { branches } };
}

/* NX-02 host 半操作 handler：七条实现（timeline 3 / collection 3 / renderCollection）＋
 * query.unified（NX-03 落实现，见上方 unifiedQuery）。
 * 时间线读原语走 engine/node/timeline.mjs 的 TimelineStore；collection 写走 sidecar 写路径与
 * 时间线中间件（写成功后落 save/remove 事件）；renderCollection 走 digest 同管线。
 * TK-36（D13b 阶段3）：本工厂与上面三个 helper（unifiedContext / unifiedBranchRows /
 * unifiedQuery）只依赖 operations.mjs 的 HostService 显式 interface，不 import 具体 service 类。 */
/**
 * @param {import('./vendor/math/operations.mjs').HostService} service TK-36 显式 interface 实例
 * @returns {Record<string, Function>}
 */
export function createNxHandlers(service) {
  return {
    'timeline.query': (params, env) => {
      const { events, warnings } = service.store.timelineStore.readEvents();
      assertRange(params.from, params.to);
      const from = params.from ? Date.parse(params.from) : null;
      const to = params.to ? Date.parse(params.to) : null;
      const kinds = Array.isArray(params.kinds) && params.kinds.length ? new Set(params.kinds) : null;
      const ops = Array.isArray(params.ops) && params.ops.length ? new Set(params.ops) : null;
      const matched = events.filter((event) => {
        if (kinds && !kinds.has(event.kind)) return false;
        if (ops && !ops.has(event.op)) return false;
        if (params.lecture && event.lecture !== params.lecture) return false;
        if (params.entryId && event.entryId !== params.entryId) return false;
        const at = Date.parse(event.at);
        if (from != null && at < from) return false;
        if (to != null && at > to) return false;
        return true;
      });
      const rows = sortTimeline(matched, params.order);
      const offset = params.offset || 0;
      const limit = channelLimit('timeline.query', env, params, 100);
      let items = rows.slice(offset, offset + limit);
      let truncated = offset + limit < rows.length;
      let nextOffset = truncated ? offset + limit : null;
      if (channelOf(env) === 'tool') {
        const fitted = fitToolOutput(items);
        items = fitted.items;
        if (fitted.cut) {
          truncated = true;
          nextOffset = offset + items.length;
        }
      }
      return { items, total: rows.length, offset, limit, truncated, nextOffset, warnings };
    },

    'timeline.get': (params) => {
      const byId = typeof params.id === 'string' && params.id ? params.id : null;
      const byEntry = typeof params.entryId === 'string' && params.entryId ? params.entryId : null;
      if (Boolean(byId) === Boolean(byEntry)) {
        throw new OperationError('bad-request', 'timeline.get requires exactly one of id / entryId', {
          id: params.id,
          entryId: params.entryId,
        });
      }
      const { events } = service.store.timelineStore.readEvents();
      if (byId) {
        const event = events.find((item) => item.id === byId);
        if (!event) throw new OperationError('not-found', `timeline event ${byId} not found`, { id: byId });
        return { event };
      }
      const matched = events.filter((item) => item.entryId === byEntry && (!params.op || item.op === params.op));
      if (!matched.length) {
        throw new OperationError(
          'not-found',
          `no timeline event for entry ${byEntry}${params.op ? ` with op ${params.op}` : ''}`,
          { entryId: byEntry, op: params.op },
        );
      }
      const sorted = sortTimeline(matched, 'desc');
      return { event: sorted[0], events: sorted, total: sorted.length };
    },

    'timeline.stats': (params) => {
      assertRange(params.from, params.to);
      const from = params.from ? Date.parse(params.from) : null;
      const to = params.to ? Date.parse(params.to) : null;
      const kinds = Array.isArray(params.kinds) && params.kinds.length ? new Set(params.kinds) : null;
      const { events } = service.store.timelineStore.readEvents();
      const groupBy = params.groupBy || 'kind';
      const groups = new Map();
      let matched = 0;
      for (const event of events) {
        if (kinds && !kinds.has(event.kind)) continue;
        const at = Date.parse(event.at);
        if (from != null && at < from) continue;
        if (to != null && at > to) continue;
        matched += 1;
        const key = groupBy === 'kind' ? event.kind : groupBy === 'op' ? event.op : String(event.at).slice(0, 10);
        const bucket = groups.get(key) || { key, count: 0, firstAt: event.at, lastAt: event.at };
        bucket.count += 1;
        if (Date.parse(event.at) < Date.parse(bucket.firstAt)) bucket.firstAt = event.at;
        if (Date.parse(event.at) > Date.parse(bucket.lastAt)) bucket.lastAt = event.at;
        groups.set(key, bucket);
      }
      const list = [...groups.values()];
      list.sort((a, b) =>
        groupBy === 'day'
          ? String(a.key).localeCompare(String(b.key))
          : b.count - a.count || String(a.key).localeCompare(String(b.key)),
      );
      return { groups: list, total: matched, from: params.from ?? null, to: params.to ?? null };
    },

    'collection.list': async (params, env) => {
      const data = await service.readSidecar('collections');
      const entries = Array.isArray(data.entries) ? data.entries : [];
      const offset = params.offset || 0;
      const limit = channelLimit('collection.list', env, params, 64);
      let items = entries.slice(offset, offset + limit);
      let truncated = offset + limit < entries.length;
      if (channelOf(env) === 'tool') {
        const fitted = fitToolOutput(items);
        items = fitted.items;
        if (fitted.cut) truncated = true;
      }
      return {
        items,
        total: entries.length,
        revision: data.revision || 0,
        offset,
        limit,
        truncated,
        nextOffset: truncated ? offset + items.length : null,
      };
    },

    'collection.save': async (params, env) => {
      const current = await service.readSidecar('collections');
      const entries = Array.isArray(current.entries) ? current.entries : [];
      const items = params.items.map((item) => ({ lecture: item.lecture, blockId: item.blockId }));
      /* §2.2 幂等：同 title 加同 items（同序）判重返回既有条目，不增 revision。 */
      const existing = entries.find((entry) => entry.title === params.title && sameSelection(entry.items || [], items));
      if (existing) return { entry: existing, created: false, revision: current.revision || 0 };
      if (entries.length >= TIMELINE_CAPACITY.collectionMaxEntries) {
        throw new OperationError('quota-exceeded', 'collections capacity reached', {
          limit: TIMELINE_CAPACITY.collectionMaxEntries,
          current: entries.length,
        });
      }
      const now = Date.now();
      const entry = {
        id: collectionId(entries, now),
        title: params.title,
        items,
        ...(params.source ? { source: params.source } : {}),
        createdAt: new Date(now).toISOString(),
      };
      const next = await service.writeSidecar(
        'collections',
        { ...current, entries: [...entries, entry] },
        current.revision || 0,
        { operation: { name: 'collection.save', kind: 'write' }, env },
      );
      /* D-36：新增类动作的逆动作是 remove（撤销保存=删掉新条目），删除类才压 restore。 */
      pushUndo(service, 'collections', { type: 'remove', ids: [entry.id] });
      service.intentQueue.publishEvent(
        'data.collections',
        { op: 'save', id: entry.id, title: entry.title, count: entry.items.length },
        { source: channelOf(env), traceId: env && env.ctx ? env.ctx.traceId : undefined },
      );
      return { entry, created: true, revision: next.revision };
    },

    'collection.remove': async (params, env) => {
      const current = await service.readSidecar('collections');
      const entries = Array.isArray(current.entries) ? current.entries : [];
      const found = entries.find((entry) => entry.id === params.id);
      /* §2.2 幂等（natural）：已删 / 不存在的 id 回 removed:false 不报错，重复删除不炸链路。 */
      if (!found) return { removed: false, entry: null, revision: current.revision || 0 };
      const next = await service.writeSidecar(
        'collections',
        { ...current, entries: entries.filter((entry) => entry.id !== params.id) },
        current.revision || 0,
        { operation: { name: 'collection.remove', kind: 'write' }, env },
      );
      pushUndo(service, 'collections', { type: 'restore', entries: [found] });
      service.intentQueue.publishEvent(
        'data.collections',
        { op: 'remove', id: found.id, title: found.title },
        { source: channelOf(env), traceId: env && env.ctx ? env.ctx.traceId : undefined },
      );
      return { removed: true, entry: found, revision: next.revision };
    },

    'digest.renderCollection': async (params) =>
      renderCollectionDocument(service.store, params.items, params.title, service.digestCache),

    /* §2.3：八分支扇出与路径元信息（NX-03）。tags 无数据的分支在 unifiedBranchRows 里
     * 回空组并置 skipped:'capability-unsupported'；无法降级的能力缺口才走错误出口。 */
    'query.unified': (params, env) => unifiedQuery(service, params, env),
  };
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
 * 路径契约（docs/workspaces-design.md §1.3）：
 *   1. 标准工作区布局优先：<store.outDir>/lectures/<outputFile>；
 *   2. 仅当标准路径不存在时只读回退旧平铺布局：<store.outDir>/<outputFile>（旧 build:all / 旧 npm 包）；
 *   3. 两个候选逐个经 resolveInside 守卫（TK-84 / D8-#4）且 outputFile 须为纯文件名：
 *      `..` 穿越、绝对路径、符号链接越界一律 invalid-path，不放松安全边界；
 *   4. 两处都不存在仍落 math-lecture/not-found，消息只列相对候选位置，不泄露绝对路径；
 *   5. 缓存 stamp 含实际命中路径 + mtime + size，命中时返回同一字符串引用（TK-88）。 */
export function readLectureDocument(store, key, cache) {
  const index = store.readIndex();
  const entry = (index.lectures || []).find((l) => l.key === key);
  if (!entry) throw new RemoteError(errorCode(PREFIX.BUSINESS, 'not-found'), `lecture ${key} not in index`, { key });
  const outputFile = entry.outputFile;
  /* Store.readIndex 已拒绝含路径分隔符的 outputFile；此处对绕过索引校验的直调再守一道（TK-84 第二道闸）。 */
  if (typeof outputFile !== 'string' || outputFile.trim() === '' || /[\\/]/.test(outputFile)) {
    throw new RemoteError(errorCode(PREFIX.STORE, 'invalid-path'), `outputFile is not a plain file name for ${key}`, {
      key,
      input: outputFile,
    });
  }
  const candidates = [
    { label: `lectures/${outputFile}`, base: path.join(store.outDir, 'lectures') },
    { label: outputFile, base: store.outDir },
  ];
  let hit = null;
  for (const candidate of candidates) {
    /* 逐个候选 resolveInside：未命中前才构造下一候选，任一实际使用的候选都过 realpath 守卫。 */
    const filePath = resolveInside(candidate.base, outputFile);
    let stat = null;
    try {
      stat = fs.statSync(filePath);
    } catch {
      /* 该候选缺失：尝试下一个布局 */
    }
    if (stat && stat.isFile()) {
      hit = { label: candidate.label, file: filePath, stat };
      break;
    }
  }
  if (!hit) {
    throw new RemoteError(
      errorCode(PREFIX.BUSINESS, 'not-found'),
      `built file missing for ${key}: ${candidates.map((candidate) => candidate.label).join(' / ')}`,
      { key, outputFile, candidates: candidates.map((candidate) => candidate.label) },
    );
  }
  const stamp = `${hit.file}:${hit.stat.mtimeMs}:${hit.stat.size}`;
  const cached = cache ? cache.get(key, stamp) : null;
  if (cached != null) return { key, outputFile, html: cached };
  const html = fs.readFileSync(hit.file, 'utf8');
  if (cache) cache.set(key, stamp, html);
  return { key, outputFile, html };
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

/* ST-51（W19）：模型可见路径的脱敏口径。项目根内的目录相对化（正斜杠），项目外只留末级
 * 目录名；空串/非字符串原样返回。只用于 catalog.list 的输出投影，不改变任何落盘路径。 */
export function publicDirOf(dir, projectDir) {
  if (typeof dir !== 'string' || !dir) return dir;
  const resolved = path.resolve(dir);
  const root = path.resolve(projectDir);
  const rel = path.relative(root, resolved);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.split(path.sep).join('/');
  return path.basename(resolved);
}

/* ── Remote 服务注册（DSH 0.3.0-alpha.1 适配）────────────────────────────────────
 * 0.3.0 的 typert 协议把根上下文改成符号键 ctx[Context.root]，而插件树里实际解析到的
 * 0.2.x 协议副本仍在读 ctx.root；直接继承 TypertRemoteService 会在构造时抛
 * "Cannot read properties of undefined (reading 'reflect')"，整条插件 fiber 不激活。
 * 网关的 SRC 发现只认三件事：ctx.reflect.props 里 type=service 的条目、服务上的
 * typertRemote 绑定（service/serviceKey/namespace 与网关读到的原对象逐项相等）、
 * 原型上的 Remote 标记；三者都与基类无关。所以这里用 cordis 公开的 ctx.provide
 * 注册（随所属 fiber 卸载自动注销），再补上同形绑定：0.2.x / 0.3.x 宿主都能装，
 * 也不必跟着协议副本一起升级。 */
function provideRemoteService(ctx, serviceKey, service, namespace) {
  const disposeService = ctx.provide(serviceKey, service);
  Object.defineProperty(service, 'typertRemote', {
    value: Object.freeze({ service, serviceKey, namespace }),
    enumerable: false,
  });
  return disposeService;
}

export class MathLectureService {
  constructor(ctx, config, store, workspaceState) {
    /* ctx/name 与 cordis Service 实例的可见形态保持一致，供工具箱与日志读。 */
    this.ctx = ctx;
    this.name = 'mathLecture';
    /* 多工作区（§3.4）：baseConfig 是 parseConfig 的结果，永不修改；config 是当前活动工作区的
     * 有效配置（meta.health / export.run / recognizeFolder 等自动跟随）。旧夹具（Object.create +
     * 手工注入 config/store）不走构造函数，新 RPC 内部用 ensureWorkspaceState() 懒建。 */
    this.baseConfig = (workspaceState && workspaceState.baseConfig) || config;
    this.config = config;
    this.store = store;
    this.logger = createHostLogger();
    /* 汇总分片缓存：游标 token → 已渲染文档，服务 renderDigest 命中与 renderDigestChunk 续片。 */
    this.digestCache = new DigestCache();
    /* 正文取件缓存：页签重开命中同一字符串，不重复读盘（TK-88）。 */
    this.lectureFileCache = new LectureFileCache();
    this.chapters = loadChapters(config.projectDir);
    if (workspaceState) {
      this.workspaceManager = workspaceState.workspaceManager || null;
      this.activeWorkspace = workspaceState.activeWorkspace || null;
    }
    this.intentQueue = new IntentQueue();
    /* AIAPI 阶段3（TK-169 S7）：edit op 契约校验器由 store 的 EDIT_OP_SCHEMA 供值（单一权威源）。 */
    this.editOpSchema = EDIT_OP_SCHEMA;
    this.operationBus = createMathLectureOperations(this, {
      ...createPhase2Handlers(this, { intentQueue: this.intentQueue }),
      ...createPhase3Handlers(this, { intentQueue: this.intentQueue }),
      ...createNxHandlers(this),
    });
    this.bus = this.operationBus;
    /* TK-36（D13b 阶段3）：生产装配点实跑 Host service interface 成员集合断言——
     * 缺成员或类型不符即抛 TypeError；4 个惰性槽缺失放行。契约清单见 operations.mjs。 */
    assertHostServiceShape(this);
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

  /* ── 多工作区（docs/workspaces-design.md §3.1–§3.5）──────────────────────────────
   * 仅两个 UI 专用 RPC：listWorkspaces / switchWorkspace，不进 ALL_MATH_LECTURE_OPERATION_SPECS、
   * 不进 AI 工具面；模块层在注册循环之外手工 markRemote（见文件尾部）。 */

  /* 旧夹具没有 workspaceManager/activeWorkspace：新 RPC 首次调用时按当前 config 懒建。
   * 只做「推断当前活动区」——不替换旧夹具的 store/config。 */
  ensureWorkspaceState() {
    if (!this.workspaceManager) {
      const raw = this.baseConfig || this.config || {};
      this.baseConfig = {
        lectureSourceDir: '',
        outDir: 'out',
        contentDir: 'src/content',
        sidecarDir: 'data/sidecar',
        ...raw,
      };
      this.workspaceManager = createWorkspaceManager(this.baseConfig, { logger: this.logger });
    }
    if (!this.activeWorkspace) {
      const discovery = this.workspaceManager.list();
      const liveDir = this.store && typeof this.store.outDir === 'string' ? path.resolve(this.store.outDir) : null;
      const matched = liveDir
        ? discovery.workspaces.find((workspace) => path.resolve(workspace.dir) === liveDir)
        : null;
      this.activeWorkspace =
        matched ||
        discovery.workspaces.find((workspace) => workspace.id === discovery.activeId) ||
        discovery.workspaces[0] ||
        null;
    }
    return this.workspaceManager;
  }

  /* 同形快照：activeId 必须属于本次发现；失效时按发现结果回落 default / 第一个 / ''。 */
  snapshotFor(discovery, activeId) {
    const ids = new Set(discovery.workspaces.map((workspace) => workspace.id));
    let resolved = activeId;
    if (!ids.has(resolved)) resolved = discovery.activeId;
    if (!ids.has(resolved)) resolved = discovery.workspaces.length > 0 ? discovery.workspaces[0].id : '';
    return snapshotFromDiscovery(discovery, resolved);
  }

  /* 列工作区：现发现 + 活动校验后的公开快照；不写盘，不重建任何缓存。 */
  async listWorkspaces() {
    this.ensureWorkspaceState();
    const discovery = this.workspaceManager.list();
    /* 内存活动区才是实际供数者（指针写失败时也不撒谎）；不在本次发现里时按发现回落。 */
    const liveId = this.activeWorkspace ? this.activeWorkspace.id : '';
    return this.snapshotFor(discovery, liveId);
  }

  /* 切换活动工作区（§3.2 / §3.5）：先构造后提交、同一同步段完成赋值与瞬态清空。 */
  async switchWorkspace(id) {
    if (typeof id !== 'string' || id.trim() === '') {
      throw new RemoteError(
        errorCode(PREFIX.BUSINESS, 'bad-request'),
        'switchWorkspace requires a non-empty string id',
        {
          id: typeof id === 'string' ? id : null,
        },
      );
    }
    this.ensureWorkspaceState();
    const manager = this.workspaceManager;
    const discovery = manager.list();
    const target = discovery.workspaces.find((workspace) => workspace.id === id);
    if (!target) {
      throw new RemoteError(errorCode(PREFIX.BUSINESS, 'not-found'), `workspace not found: ${id}`, { id });
    }
    const currentId = this.activeWorkspace ? this.activeWorkspace.id : '';
    /* 与当前活动 id 相同：幂等返回当前快照，不重建缓存、不写盘。 */
    if (currentId === id) return this.snapshotFor(discovery, id);

    const baseConfig = this.baseConfig || this.config;
    const nextConfig = effectiveConfigFor(target, baseConfig);
    /* 先构造：新 Store 探测索引——未构建返回空；损坏即经 runStore/mapStoreError 抛出，原状态不动。 */
    const nextStore = new Store(nextConfig, { logger: this.logger });
    this.runStore(() => nextStore.readIndex(), { id });
    const nextDigestCache = new DigestCache();
    const nextLectureFileCache = new LectureFileCache();
    const nextIntentQueue = new IntentQueue();
    const oldIntentQueue = this.intentQueue;
    let nextOperationBus;
    try {
      /* handlers 闭包捕获 intentQueue：必须用新 queue 重建 bus（同一 this 上旧工具/旧 RPC 经
       * service.operationBus.dispatch 动态取新 bus）。createPhase2Handlers 会先写 this.intentQueue，
       * 构造失败时在 catch 里还原，保证原活动状态分毫未动。 */
      const handlers = {
        ...createPhase2Handlers(this, { intentQueue: nextIntentQueue }),
        ...createPhase3Handlers(this, { intentQueue: nextIntentQueue }),
        ...createNxHandlers(this),
      };
      nextOperationBus = createMathLectureOperations(this, handlers);
    } catch (err) {
      this.intentQueue = oldIntentQueue;
      nextIntentQueue.dispose();
      throw mapStoreError(err, { id });
    }

    /* ── 同一同步段提交：全部字段一起切到新工作区 ── */
    this.config = nextConfig;
    this.store = nextStore;
    this.digestCache = nextDigestCache;
    this.lectureFileCache = nextLectureFileCache;
    this.intentQueue = nextIntentQueue;
    this.operationBus = nextOperationBus;
    this.bus = nextOperationBus;
    this.activeWorkspace = target;

    /* 瞬态清空（§3.5）：4 个惰性槽 delete；两个按 service 实例键的模块级 WeakMap 显式 delete。
     * queryCache/fulltextCache 按旧 store 键、markTextModels 按旧 content 对象键，新 Store 自动失效。 */
    delete this.phase2UndoStacks;
    delete this.phase3EditStacks;
    delete this.phase2StateSeq;
    delete this.phase2StateSnapshot;
    resetPhase2EphemeralState(this);
    resetPhase3EphemeralState(this);

    /* 旧队列挂起的长轮询以空页 resolve，旧事件不带进新工作区。 */
    if (oldIntentQueue && oldIntentQueue !== nextIntentQueue) oldIntentQueue.dispose();

    /* 成功切换后才写活动指针；写失败只告警，不回滚内存切换。 */
    try {
      writeActiveWorkspaceId(manager.baseSidecarDir, id);
    } catch (err) {
      if (this.logger && typeof this.logger.error === 'function') {
        this.logger.error('active workspace pointer write failed', {
          id,
          error: err && err.message ? err.message : String(err),
        });
      }
    }
    return this.snapshotFor(discovery, id);
  }

  /* 识别规则供值（TK-169 S3 E11）：识别正则/数字表选择来自学科描述符（recognition 字段），
   * host 显式把数学 subject 规则传给 recognizeFolder，不再依赖 shared 内的回落。 */
  recognitionRules() {
    return { ...MATH_SUBJECT.recognition };
  }

  /* 列讲次：预建索引 + 数据文件夹识别报告。
   * ST-55（W22）：识别报告不再附带 lectures 讲次表副本——讲次表只由 index.lectures 提供，
   * 源文件名也只保留 index.lectures[].sourceFile 一个口径（旧 recognition.lectures[].file
   * 是同一讲的第二个文件名写法）。面板识别页走 admin.recognize，那里仍回完整报告。 */
  async listLectures() {
    return this.runStore(() => {
      const recognition = recognizeFolder(this.config.lectureSourceDir, this.chapters, {
        rules: this.recognitionRules(),
      });
      const { lectures: _recognitionLectures, ...recognitionMeta } = recognition;
      /* ST-51（W19）：catalog.list 是模型可见面，输出层脱敏宿主机绝对路径——目录能落在项目
       * 根内就相对化（正斜杠），落在项目外只留末级目录名。面板的识别页走 admin.recognize，
       * 那里仍回真实目录（用户要看清这次用的是哪个路径），两处口径不同属有意设计。 */
      return {
        index: this.store.readIndex(),
        recognition: { ...recognitionMeta, dir: publicDirOf(recognitionMeta.dir, this.config.projectDir) },
      };
    });
  }

  /* 读一讲：内容源（含唯一块清单）与 manifest 元数据。
   * ST-55（W22）：manifest 面去掉 blocks（与 content.blocks 同份块清单，manifest 只多
   * contentHash）；块清单只由 content.blocks 提供，其余 manifest 元数据原样保留。 */
  async readLecture(key) {
    return this.runStore(
      () => {
        const manifest = this.store.readManifest(key);
        if (!manifest)
          throw new RemoteError(errorCode(PREFIX.BUSINESS, 'not-found'), `lecture ${key} has no manifest`, { key });
        const { blocks: _manifestBlocks, ...manifestMeta } = manifest;
        return { manifest: manifestMeta, content: this.store.readContent(key) };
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

  /* sidecar 写（乐观并发）。
   * NX-02：对外 RPC wire 严格三参（kind, data, expectedRevision），与注册表 data.write 的
   * parameters 逐字一致；内部 collection.save/remove 走 arguments[3] 传时间线 context
   * （动词与来源），不进签名。 */
  async writeSidecar(kind, data, expectedRevision) {
    const context = arguments[3];
    if (!SIDECAR_KINDS.includes(kind))
      throw new RemoteError(errorCode(PREFIX.PROTOCOL, 'bad-request'), `unknown sidecar kind ${kind}`, { kind });
    if (data == null || typeof data !== 'object')
      throw new RemoteError(errorCode(PREFIX.PROTOCOL, 'bad-request'), 'sidecar data must be an object');
    try {
      return this.store.writeSidecar(kind, () => data, expectedRevision, context);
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

  /* 数据文件夹识别（subject 识别规则 + 章聚类）。 */
  async recognizeFolder(dir) {
    return this.runStore(
      () => recognizeFolder(dir || this.config.lectureSourceDir, this.chapters, { rules: this.recognitionRules() }),
      { dir },
    );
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

/* 汇总分片游标 token：讲次 + 内容指纹（条目/块数/体积/错题修订）+ 筛选条件 + 缓存实例 salt 决定，
 * 同一 DigestCache 实例、同一次汇总内稳定；不同缓存实例（切工作区后）token 必不相同。 */
function digestToken(collected, filter, salt) {
  const raw = JSON.stringify({
    salt: salt || '',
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
const mathLectureOperationBus = createMathLectureOperations(
  MathLectureService.prototype,
  {},
  /* ST-40（W19）：投影 bus 的曝光名单覆盖**全部** host 半条目（home=host 且 channels 含
   * service/rpc，64 条）——修前只曝光 NX host 八条，phase2/3 的 43 条（含 intent.poll /
   * intent.ack / state.report）从未登记进原型，浏览器侧的方法面整条不通。真 handler 仍在
   * 实例 bus 上：非 legacy 条目经下方 dispatchPhase2Rpc 转发 `this.operationBus.dispatch`。
   * 旧回滚包（src/plugin/host）不跑本文件，曝光面不外溢。 */
  { includePhase2: true, expose: HOST_RPC_PROJECTION_NAMES },
);

/* ST-73（W21 / D-99）：Typert 网关的 SRC 签名从**方法源码**读形参名——`methodParameterNames()`
 * 取 `Function.prototype.toString` 里首个 "(" 到其后首个 ")" 的形参段，逐段要求合法标识符且互不
 * 重复，否则抛 gateway/signature-invalid（dsh-api-gateway/lib/index.js:1755-1783）；`srcDescriptor()`
 * （:1289-1333）再把这些名字直接当 wire 名，按同一顺序解析位置实参（:1235）。网关没有「显式参数表」
 * 入口，只能读源码，所以形参名与顺序必须等于注册表 op.parameters。
 * 本函数按 op.parameters 生成具名形参的 async 函数：形参段因此恒为标识符逗号列表，函数体语义与
 * 旧 wrapper 逐字一致（同一 params 对象、同一 dispatch 信封、同一错误映射与 sanitize 口径）。
 * 两个局部变量带 __ 前缀：注册表里已有名为 result 的参数（intent.ack），裸 result 会与具名声明的
 * const 撞成语法错；撞名与非法名一样在模块加载期抛错，不静默生成网关拒签或语法错的方法。
 * 边界：网关的形参段正则与 JS 标识符同形（首字符收 $ / 字母 / _，其后收 $ / 字母 / 数字 / _），
 * 此处逐字同源。 */
const GATEWAY_PARAMETER_NAME = /^[$A-Z_a-z][$\w]*$/u;
const RPC_BODY_IDENTIFIERS = [
  '__params',
  '__result',
  'RemoteError',
  'sanitizeErrorMessage',
  'sanitizeValue',
  'dispatchPhase2Rpc',
];
/* W2 回补（task-15 / D-43）：data.remove 因 D-34 的确认门把 acknowledge 纳入注册表 parameters，
 * RPC 方法签名必须同步出现该具名形参（网关按源码形参名收位置实参）。运行时 instance bus 在
 * vendor 镜像刷新前可能还是旧的 2 参 schema（不接受 params.acknowledge），故此处把 acknowledge
 * 统一走 envelope 的 acknowledge 字段（bus env.acknowledge = envelope===true || params===true），
 * 与 params 通道等价；vendor 同步后注册表已含该键时不会重复，其它方法签名/信封零变化。 */
const RPC_ENVELOPE_ACK_OPS = new Set(['data.remove']);

function namedRpcMethod(parameters, opName) {
  const ackByEnvelope = RPC_ENVELOPE_ACK_OPS.has(opName);
  const effectiveParameters =
    ackByEnvelope && !parameters.includes('acknowledge') ? [...parameters, 'acknowledge'] : parameters;
  const seen = new Set();
  for (const name of effectiveParameters) {
    if (!GATEWAY_PARAMETER_NAME.test(name) || seen.has(name)) {
      throw new Error(`dispatchPhase2Rpc(${opName}): 形参名不是网关可解析的标识符或已重复：${JSON.stringify(name)}`);
    }
    if (RPC_BODY_IDENTIFIERS.includes(name)) {
      throw new Error(`dispatchPhase2Rpc(${opName}): 形参名与生成体的固定标识符撞名：${JSON.stringify(name)}`);
    }
    seen.add(name);
  }
  const list = effectiveParameters.join(', ');
  const paramsParameters = ackByEnvelope
    ? effectiveParameters.filter((name) => name !== 'acknowledge')
    : effectiveParameters;
  const fields = paramsParameters.map((name) => `${name}: ${name}`).join(', ');
  const acknowledgeField = ackByEnvelope ? ', acknowledge: acknowledge === true' : '';
  const source = `return async function dispatchPhase2Rpc(${list}) {
  const __params = { ${fields} };
  const __result = await this.operationBus.dispatch({ v: 1, op: ${JSON.stringify(opName)}, params: __params, ctx: { caller: 'rpc' }${acknowledgeField} });
  if (!__result.ok) {
    throw new RemoteError(__result.error.code, sanitizeErrorMessage(__result.error.message), sanitizeValue(__result.error.details));
  }
  return __result.data;
}`;
  /* 依赖经 new Function 的形参注入：生成体在全局作用域求值，取不到本模块的 RemoteError 与两个脱敏函数。 */
  try {
    return new Function('RemoteError', 'sanitizeErrorMessage', 'sanitizeValue', source)(
      RemoteError,
      sanitizeErrorMessage,
      sanitizeValue,
    );
  } catch (err) {
    throw new Error(`dispatchPhase2Rpc(${opName}): 具名形参函数构造失败：${err.message}`);
  }
}

for (const op of mathLectureOperationBus.list()) {
  if (op.home !== 'host' || (!op.channels.includes('service') && !op.channels.includes('rpc'))) continue;
  if (!op.legacy) {
    MathLectureService.prototype[op.rpcName] = namedRpcMethod(op.parameters, op.name);
  }
  markRemote(MathLectureService.prototype, op.rpcName, op.rpcName);
}

/* UI 专用工作区 RPC（docs/workspaces-design.md §3.2）：不进入已冻结的 ALL_MATH_LECTURE_OPERATION_SPECS、
 * 不进 panelRemoteMethods / AI 工具面；客户端在独立的 WORKSPACE_REMOTE_METHODS 表里登记。
 * switchWorkspace 的形参名必须叫 id（网关从方法源码读形参名）。 */
markRemote(MathLectureService.prototype, 'listWorkspaces', 'listWorkspaces');
markRemote(MathLectureService.prototype, 'switchWorkspace', 'switchWorkspace');

export function apply(ctx, config) {
  const baseConfig = parseConfig(rawConfigFor(ctx, config));
  /* 资产探测（TK-27 止血）：vendor 风格资产缺失时早失败附指引，不等渲染期才报错。 */
  assertDigestAssets();
  const logger = createHostLogger();
  /* 多工作区启动（§3.1 / §3.4）：从 baseConfig 现发现并读取活动指针（坏指针/缺失回落 default
   * 或第一个）；根 out 不存在时得到未构建合成 default，行为与旧单工作区启动一致（不抛）。 */
  const workspaceManager = createWorkspaceManager(baseConfig, { logger });
  const discovery = workspaceManager.list();
  const activeWorkspace =
    discovery.workspaces.find((workspace) => workspace.id === discovery.activeId) || discovery.workspaces[0] || null;
  const effectiveConfig = activeWorkspace ? effectiveConfigFor(activeWorkspace, baseConfig) : { ...baseConfig };
  const store = new Store(effectiveConfig, { logger });
  // 服务由 ctx.provide 注册到当前 fiber，并随所属 fiber 卸载自动注销（见 provideRemoteService）。
  const service = new MathLectureService(ctx, effectiveConfig, store, {
    baseConfig,
    workspaceManager,
    activeWorkspace,
  });
  provideRemoteService(ctx, 'mathLecture', service, 'mathLecture');
  ctx.effect(() => () => service.dispose(), 'math-lecture-panel: intent queue');
  /* TK-197（D160）/ ST-39：Agent 工具面 22 组注册。宿主启动并发装配时 tools 服务可能
   * 尚未 ACTIVE，registerMathLectureTools 取不到就经 ctx.inject 建等待子 fiber（见
   * lib/tools.mjs 的注册时机说明）；不把 tools 写进本插件 inject，避免宿主无 tools 时
   * 整条面板 fiber 停在 INACTIVE。 */
  registerMathLectureTools(ctx, service);
}
