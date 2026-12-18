/* W23 / D62 §4.2：导出覆盖层纯函数（host 侧、无 IO）。
 *
 * 输入是 content.json 的内存副本 + edit-overlay.ops / drag-overlay.moves；输出是可直接交给
 * 构建期同一套渲染器（shared/block-render.mjs 的 createRenderContext）的块表。
 * 语义（D62 §3，与 edit.apply / drag.apply 同口径）：
 *   - create-block：blockId 必须全讲唯一；parent 必须存在（container 校验只约束 drag）；
 *   - update-block：content 覆盖块自身 html 段（保留子块引用段），title/label/data 浅合并；
 *   - delete-block：连子孙一起删，并清掉全部块内指向被删块的引用段；
 *   - convert-type：块 id 与内容保留，只换 type/subtype；
 *   - edit-latex：mathIndex 按块内文档序替换；无 mathIndex 时替换所有 previous 同源公式；
 *   - drag：块必须存在、parent 必须是 container、禁止成环；已被 edit 删除的块回 bad-request。
 * 错误码只用 bad-request / not-found；不写盘、不读盘，路径解析单独由 resolveExportTarget 负责。 */
import path from 'node:path';

import { OperationError } from '../engine/node/ai-bus.mjs';
import { createRenderContext } from '../shared/block-render.mjs';
import { MATH_RE } from '../shared/constants.mjs';

const clone = (value) => JSON.parse(JSON.stringify(value));
const CONTAINER_TYPES = new Set(['card', 'example', 'answer']);

const badRequest = (message, details) => new OperationError('bad-request', message, details);
const notFound = (message, details) => new OperationError('not-found', message, details);

/* target 语义（D62 §3.3 + §5⑧）：项目根相对路径，解析后必须落在 <outDir>/export/ 内。
 * 绝对路径、空串、解析后越出 export 目录（含 out/lectures/*.html、../x.html）一律 bad-request。
 * 缺省 target 用清单里的 outputFile 原名。 */
export function resolveExportTarget(projectDir, exportDir, target, defaultName) {
  const exportRoot = path.resolve(projectDir, exportDir);
  if (target === undefined || target === null) return path.join(exportRoot, defaultName);
  if (typeof target !== 'string' || !target.trim()) throw badRequest('export target 必须是非空相对路径', { target });
  if (path.isAbsolute(target)) throw badRequest('export target 不允许绝对路径', { target });
  const resolved = path.resolve(projectDir, target);
  const rel = path.relative(exportRoot, resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel))
    throw badRequest('export target 越出 out/export 目录', { target, resolved });
  return resolved;
}

/* 块自身 html 段整体替换：保留子块引用段，新的 html 放在原第一段 html 的位置；
 * 纯容器块（没有自身 html）追加在末尾。 */
function replaceOwnHtml(block, html) {
  const next = [];
  let placed = false;
  for (const seg of block.content || []) {
    if (seg.k === 'html') {
      if (!placed) {
        next.push({ k: 'html', html });
        placed = true;
      }
      continue;
    }
    next.push(seg);
  }
  if (!placed) next.push({ k: 'html', html });
  block.content = next;
}

/* edit-latex：块自身 html 段里的公式按文档序定位。mathIndex 命中第 N 个；
 * 未给 mathIndex 时替换所有 previous 与同源串相等的公式。返回替换个数。 */
function replaceLatex(block, latex, mathIndex, previous) {
  let counter = 0;
  let replaced = 0;
  for (const seg of block.content || []) {
    if (seg.k !== 'html' || typeof seg.html !== 'string') continue;
    let out = '';
    let last = 0;
    MATH_RE.lastIndex = 0;
    let m;
    while ((m = MATH_RE.exec(seg.html)) !== null) {
      const inner = m[1] ?? m[2] ?? m[3] ?? m[4];
      const token = m[0];
      const offset = token.indexOf(inner);
      const hit = mathIndex === undefined ? inner === previous : counter === mathIndex;
      counter += 1;
      if (!hit) continue;
      const at = m.index + offset;
      out += seg.html.slice(last, at) + latex;
      last = at + inner.length;
      replaced += 1;
    }
    if (replaced && last) seg.html = out + seg.html.slice(last);
  }
  return replaced;
}

function descendantsOf(blocks, rootId) {
  const removed = new Set([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const b of blocks) {
      if (!removed.has(b.id) && b.parent && removed.has(b.parent)) {
        removed.add(b.id);
        grew = true;
      }
    }
  }
  return removed;
}

/* 把块放进目标分组（parent=null 为根组）：按目标 order 在现有兄弟间插入并顺次重编号，
 * 避免 order 撞值导致「拖到 0 仍排在原 0 之后」。 */
function placeInGroup(blocks, byId, blockId, parentId, order) {
  const block = byId.get(blockId);
  const siblings = blocks.filter((b) => b.parent === parentId && b.id !== blockId).sort((a, b) => a.order - b.order);
  const at = Math.min(Math.max(Number.isInteger(order) ? order : 0, 0), siblings.length);
  siblings.splice(at, 0, block);
  siblings.forEach((b, index) => {
    b.order = index;
  });
  block.parent = parentId;
}

/* 按块表 parent/order 重建每个父块的子段位置：保留原有子段槽位与 html 段交错，
 * 多出的子块追加在最后一个子段之后，少掉的槽位删除。 */
function rebuildChildSegments(blocks) {
  for (const parent of blocks) {
    const content = parent.content || [];
    const slots = [];
    content.forEach((seg, index) => {
      if (seg.k !== 'html') slots.push(index);
    });
    const kids = blocks
      .filter((b) => b.parent === parent.id)
      .sort((a, b) => a.order - b.order)
      .map((b) => b.id);
    if (!slots.length && !kids.length) continue;
    if (!slots.length) {
      parent.content = [...content, ...kids.map((id) => ({ k: 'child', id }))];
      continue;
    }
    let cursor = 0;
    for (const index of slots) {
      content[index] = cursor < kids.length ? { k: 'child', id: kids[cursor++] } : null;
    }
    const anchor = slots[slots.length - 1];
    const extra = kids.slice(cursor);
    if (extra.length) content.splice(anchor + 1, 0, ...extra.map((id) => ({ k: 'child', id })));
    parent.content = content.filter(Boolean);
  }
}

export function applyEditOps(content, ops, lecture, options = {}) {
  const work = clone(content);
  const blocks = work.blocks || [];
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const seen = new Set();
  const changedIds = [];
  const markChanged = (id) => {
    if (id && !changedIds.includes(id)) changedIds.push(id);
  };
  let appliedOps = 0;
  const applyLatex = options.applyLatex !== false;

  for (const op of ops || []) {
    if (op.lecture && op.lecture !== lecture)
      throw badRequest(`edit op ${op.opId} 的 lecture 与导出讲次不符`, { opId: op.opId, lecture: op.lecture });
    if (seen.has(op.opId)) continue;
    seen.add(op.opId);

    if (op.op === 'create-block') {
      if (!op.blockId) throw badRequest('create-block 缺少 blockId（新块 id）', { opId: op.opId });
      if (byId.has(op.blockId)) throw badRequest(`create-block 的 blockId 已存在：${op.blockId}`, { opId: op.opId });
      const create = op.create;
      if (!create || !create.type || typeof create.content !== 'string')
        throw badRequest('create-block 缺少 create.type/content', { opId: op.opId });
      if (create.parent !== null && !byId.has(create.parent))
        throw badRequest(`create-block 的 parent 不存在：${create.parent}`, { opId: op.opId });
      const block = {
        id: op.blockId,
        anchor: op.blockId,
        type: create.type,
        subtype: create.subtype,
        parent: create.parent ?? null,
        order: Number.isInteger(create.order) ? create.order : 0,
        title: create.title || '',
        label: create.label || '',
        content: [{ k: 'html', html: create.content }],
        data: create.data || {},
      };
      blocks.push(block);
      byId.set(block.id, block);
      placeInGroup(blocks, byId, block.id, block.parent, block.order);
      markChanged(block.id);
      appliedOps += 1;
      continue;
    }

    if (op.op === 'edit-latex') {
      const block = byId.get(op.blockId);
      if (!block) throw notFound(`块不存在：${op.blockId}`, { opId: op.opId, blockId: op.blockId });
      const latex = op.latex || {};
      if (typeof latex.latex !== 'string') throw badRequest('edit-latex 缺少 latex.latex', { opId: op.opId });
      if (latex.mathIndex === undefined && latex.previous === undefined)
        throw badRequest('edit-latex 须给 mathIndex 或 previous', { opId: op.opId });
      /* rebuildMath:false（D62 §3.3）：只承认 op 已受理，不写渲染；导出件该块字节保持原样。 */
      if (!applyLatex) {
        appliedOps += 1;
        continue;
      }
      const replaced = replaceLatex(block, latex.latex, latex.mathIndex, latex.previous);
      if (!replaced) throw notFound('edit-latex 未命中原公式', { opId: op.opId, blockId: op.blockId });
      markChanged(block.id);
      appliedOps += 1;
      continue;
    }

    const block = byId.get(op.blockId);
    if (!block) throw notFound(`块不存在：${op.blockId}`, { opId: op.opId, blockId: op.blockId });

    if (op.op === 'update-block') {
      const update = op.update || {};
      if (update.content !== undefined) {
        if (typeof update.content !== 'string') throw badRequest('update.content 必须是字符串', { opId: op.opId });
        replaceOwnHtml(block, update.content);
      }
      if (update.title !== undefined) block.title = update.title;
      if (update.label !== undefined) block.label = update.label;
      if (update.data !== undefined) block.data = { ...(block.data || {}), ...update.data };
      markChanged(block.id);
      appliedOps += 1;
      continue;
    }

    if (op.op === 'convert-type') {
      const convert = op.convert || {};
      if (!convert.toType) throw badRequest('convert-type 缺少 convert.toType', { opId: op.opId });
      block.type = convert.toType;
      if (convert.toSubtype !== undefined) block.subtype = convert.toSubtype;
      markChanged(block.id);
      appliedOps += 1;
      continue;
    }

    if (op.op === 'delete-block') {
      /* D-135：delete 也必须先验存在性（共享守卫已在上面覆盖，这里按派发单显式落一道，
       * 防止后续重构把 delete 提前到共享守卫之前时静默把不存在的 id 算作删除成功）。 */
      if (!byId.has(op.blockId)) throw notFound(`块不存在：${op.blockId}`, { opId: op.opId, blockId: op.blockId });
      const removed = descendantsOf(blocks, op.blockId);
      const kept = blocks.filter((b) => !removed.has(b.id));
      for (const b of kept) b.content = (b.content || []).filter((seg) => seg.k === 'html' || !removed.has(seg.id));
      blocks.length = 0;
      blocks.push(...kept);
      byId.clear();
      for (const b of kept) byId.set(b.id, b);
      appliedOps += 1;
      continue;
    }

    throw badRequest(`未知 edit op：${op.op}`, { opId: op.opId });
  }

  work.blocks = blocks;
  rebuildChildSegments(blocks);
  return { content: work, appliedOps, changedIds };
}

export function applyDragMoves(content, moves) {
  const work = clone(content);
  const blocks = work.blocks || [];
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const list = moves || [];
  const changedIds = [];

  for (const move of list) {
    if (!byId.has(move.blockId)) throw badRequest(`drag 目标块不存在（可能已被 edit 删除）：${move.blockId}`, move);
    if (move.parent !== null && !byId.has(move.parent)) throw badRequest(`drag parent 块不存在：${move.parent}`, move);
    if (move.parent !== null && !CONTAINER_TYPES.has(byId.get(move.parent).type))
      throw badRequest(`drag parent 不是容器块：${move.parent}`, move);
  }
  const byBlock = new Map(list.map((m) => [m.blockId, m]));
  for (const move of list) {
    let guard = 0;
    let cursor = move.parent;
    while (cursor !== null) {
      if (cursor === move.blockId) throw badRequest(`drag moves 成环：${move.blockId}`, move);
      const nextParent = byBlock.has(cursor) ? byBlock.get(cursor).parent : byId.get(cursor).parent;
      cursor = nextParent;
      if (guard++ > blocks.length + 1) throw badRequest(`drag moves 成环：${move.blockId}`, move);
    }
  }

  for (const move of list) {
    const block = byId.get(move.blockId);
    placeInGroup(blocks, byId, block.id, move.parent ?? null, move.order);
    if (!changedIds.includes(block.id)) changedIds.push(block.id);
  }

  rebuildChildSegments(blocks);
  return { content: work, applied: list.length, changedIds };
}

/* 用构建期同一套渲染器（shared/block-render.mjs）重渲染整讲 main 区内容。 */
export function renderLectureContent(content, cache) {
  return createRenderContext(content, cache);
}

const MAIN_OPEN = '<main class="mlp-main" id="mlp-main">';

/* 只替换 main 槽内部：main 起点之前、闭合之后逐字节保持。槽位两侧的换行/缩进按原样保留。 */
export function renderExportedHtml(builtHtml, contentHtml) {
  const start = builtHtml.indexOf(MAIN_OPEN);
  if (start < 0) throw new OperationError('internal', 'built HTML 缺少 <main class="mlp-main" id="mlp-main"> 容器');
  const openEnd = start + MAIN_OPEN.length;
  const close = builtHtml.indexOf('</main>', openEnd);
  if (close < 0) throw new OperationError('internal', 'built HTML 的 main 容器未闭合');
  const inner = builtHtml.slice(openEnd, close);
  const lead = (inner.match(/^\r?\n/) || [''])[0];
  const trail = (inner.match(/\r?\n[ \t]*$/) || [''])[0];
  return builtHtml.slice(0, openEnd) + lead + contentHtml + trail + builtHtml.slice(close);
}
