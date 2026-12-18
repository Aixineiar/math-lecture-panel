#!/usr/bin/env node
/* 工作区构建命令行入口（docs/workspaces-design.md §2.1）。
 *
 * 用法：
 *   node tools/dev/build-workspace.mjs --id <id> [--name <显示名>] \
 *        (--content <已抽取内容目录> | --source <原始 HTML 目录>) [--out out]
 *
 * --id 必填，必须匹配 ^[a-z0-9][a-z0-9_-]{0,63}$；非法 id 在任何写盘之前失败。
 * --name 仅写入 workspace.json 作展示，默认取 id，永不参与路径。
 * --content 与 --source 二选一；--out 默认 out（相对仓库根）。相对路径均按仓库根解析。
 */
import { parseArgs } from '../../src/shared/args.mjs';
import { REPO_ROOT, buildWorkspace, assertWorkspaceId } from './lib/workspace-build.mjs';

const USAGE =
  'node tools/dev/build-workspace.mjs --id <id> [--name <显示名>] (--content <已抽取内容目录> | --source <原始 HTML 目录>) [--out out]';
const VALUE_FLAGS = ['id', 'name', 'content', 'source', 'out'];
const KNOWN_FLAGS = new Set(VALUE_FLAGS);

function usageError(message) {
  return new Error(`${message}\n用法：${USAGE}`);
}

function readValueArg(args, key, required) {
  const value = args[key];
  if (value === undefined) {
    if (required) throw usageError(`缺少 --${key}。`);
    return undefined;
  }
  if (typeof value !== 'string') throw usageError(`--${key} 缺少参数值。`);
  if (!value.trim()) throw usageError(`--${key} 参数值为空。`);
  return value;
}

function main(argv) {
  const args = parseArgs(argv);
  if (args.help !== undefined) {
    console.log(USAGE);
    return;
  }
  for (const key of Object.keys(args)) {
    if (key === 'positional') continue;
    if (!KNOWN_FLAGS.has(key)) throw usageError(`未知参数：--${key}`);
  }
  if (args.positional.length) {
    throw usageError(`不接受位置参数：${args.positional.join(' ')}`);
  }

  const id = readValueArg(args, 'id', true);
  /* id 校验先于任何其他参数解析/路径解析/写盘。 */
  assertWorkspaceId(id);
  const name = readValueArg(args, 'name', false);
  const contentArg = readValueArg(args, 'content', false);
  const sourceArg = readValueArg(args, 'source', false);
  const outArg = readValueArg(args, 'out', false);

  if ((contentArg === undefined) === (sourceArg === undefined)) {
    throw usageError('--content 与 --source 必须二选一，且必须给一个。');
  }

  const summary = buildWorkspace({
    id,
    name,
    contentDir: contentArg,
    sourceDir: sourceArg,
    outRoot: outArg === undefined ? 'out' : outArg,
    projectRoot: REPO_ROOT,
  });
  console.log(JSON.stringify(summary, null, 2));
}

try {
  main(process.argv.slice(2));
} catch (err) {
  console.error(err && err.message ? err.message : String(err));
  process.exitCode = 2;
}
