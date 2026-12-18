/* 共享 HTML 转义工具（TK-66）。
 * 原四份复刻：build.mjs esc、digest.mjs esc、extract.mjs escapeText/escapeAttr、
 * katex.mjs escapeText/escapeAttr，口径一致后单点于此。
 * 三个导出：
 *   escapeText(s) — 文本节点转义（& < >）；空值回退空串（原 digest esc 口径，null 安全）；
 *   escapeAttr(s) — 属性值转义（文本转义后再转义双引号）；
 *   esc(s)        — 兼容别名，等价 escapeAttr（build/digest 原 esc 调用点不改语义）。
 * 本模块为纯 Node ESM，可被 host/build/verify 共享；client 浏览器 bundle 经宿主种子模块
 * 表加载，不能 require 本文件，其镜像值由一致性测试兜底（见 tests/client 与 be-s 片段）。 */

export function escapeText(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function escapeAttr(s) {
  return escapeText(s).replace(/"/g, '&quot;');
}

export const esc = escapeAttr;
