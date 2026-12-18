/* 隔离项目副本夹具（TK-15 / TK-22 复现测试共用）。
 * 把运行 build/verify/batch 所需的最小项目骨架复制到系统临时目录，node_modules 用目录 junction
 * 指回真实仓库（只读消费，不写真实 node_modules）。副本内 ROOT 由脚本自身 import.meta.url 推导，
 * 因此 build/verify/batch 的默认路径与写盘全部落在副本内，绝不触碰真实 out/、src/content、backup/。
 * 清理时先摘除 junction 再递归删除副本，避免沿 junction 误删真实 node_modules。 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '../..');

/* TK-169（D25 依赖闭包同步先例）：shared/constants、shared/recognition 经 TK-169 S2/S3 委托
 * subject 描述符派生，新增 src/engine 依赖闭包，复制清单随之纳入。 */
const CORE_DIRS = ['src/template', 'src/shared', 'src/engine', 'schema', 'src/content/l3'];

export function makeProjectCopy(name) {
  /* ST-09：原 path.join(os.tmpdir(), name) 是跨进程共享的固定名目录，g15/verify 用例并行跑时
   * 互相 rmSync 对方正在使用的副本（EBUSY / ENOTEMPTY / ENOENT 根因，W4 fix-audit-scripts 与
   * fix-fixture-root 实测）。改用 mkdtempSync 唯一目录，name 退化为可读前缀。 */
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));
  try {
    for (const rel of CORE_DIRS) {
      fs.cpSync(path.join(REPO_ROOT, rel), path.join(copy, rel), { recursive: true });
    }
    /* ST-05：副本内 build/verify/batch 的全部相对说明符都落在 CORE_DIRS 内
     * （src/template/verify/scripts/batch.mjs:16 起只 import src/shared/** 与 src/engine/**），
     * src/plugin/math-lecture/{lib/recognition.mjs,vendor/} 在副本内无任何消费者，故不再复制。
     * 若将来副本脚本改 import 包内 vendor（lib/recognition.mjs → ../vendor/shared/recognition.mjs），
     * 须同步恢复这两项复制（lead D25 依赖闭包约定）。 */
    fs.copyFileSync(path.join(REPO_ROOT, 'package.json'), path.join(copy, 'package.json'));
    /* 目录 junction：Windows 无需管理员权限；ESM 裸说明符（katex/node-html-parser）经此解析。 */
    fs.symlinkSync(path.join(REPO_ROOT, 'node_modules'), path.join(copy, 'node_modules'), 'junction');
  } catch (err) {
    /* 唯一目录在复制/junction 中途失败时同样要清理，避免 tmp 残留（先摘 junction 再删）。 */
    cleanProjectCopy(copy);
    throw err;
  }
  return copy;
}

export function cleanProjectCopy(copy) {
  if (!copy || !fs.existsSync(copy)) return;
  const nm = path.join(copy, 'node_modules');
  /* 先摘 junction（unlink 只删链接本身，不跟随目标），再递归删副本。 */
  try {
    const st = fs.lstatSync(nm);
    if (st.isSymbolicLink()) fs.unlinkSync(nm);
  } catch {
    /* 链接已不存在 */
  }
  fs.rmSync(copy, { recursive: true, force: true });
}

/* 把真实 l3 原件复制进副本的 backup 候选链第三位置，供 verify 默认 source 解析命中。 */
export function seedL3Original(copy) {
  const basename = '第3讲_一元函数微分学的概念_v3.html';
  const src = path.join(REPO_ROOT, 'backup/pre-replace-20261130-102442-867/original', basename);
  const destDir = path.join(copy, 'backup/pre-replace-20261130-102442-867/original');
  fs.mkdirSync(destDir, { recursive: true });
  fs.copyFileSync(src, path.join(destDir, basename));
  return path.join(destDir, basename);
}
