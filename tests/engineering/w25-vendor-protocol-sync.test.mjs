/* W25 vendored typert-protocol 同步回归：
 * - 根 private 包仍通过 file: 协议使用仓内 tools/vendor/dsh-typert-protocol 快照；
 * - 快照版本、依赖图谱与 DSH 0.4.0-alpha.1 安装对齐，且 audit:local 的清单/运行副本校验通过；
 * - 实际解析到 0.4.0-alpha.1 运行副本及配套 Cordis 4.2.2-alpha.3 / dsh-error / dsh-util-values；
 * - 仓库消费的 Remote、TypertRemoteService、RemoteError、remoteErrorOf、remoteMethods 表面保持可用。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  Remote,
  RemoteError,
  TypertRemoteService,
  remoteErrorOf,
  remoteMethods,
} from '@deepseek-ai/dsh-typert-protocol';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const VENDOR = path.join(ROOT, 'tools/vendor/dsh-typert-protocol');

test('W25 vendor: 根 private 包 file: 指向 0.4.0-alpha.1 的仓内快照', () => {
  const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(rootPkg.name, 'math-lecture-panel');
  assert.equal(rootPkg.private, true);
  assert.equal(rootPkg.dependencies['@deepseek-ai/dsh-typert-protocol'], 'file:tools/vendor/dsh-typert-protocol');

  const vendorPkg = JSON.parse(fs.readFileSync(path.join(VENDOR, 'package.json'), 'utf8'));
  assert.equal(vendorPkg.version, '0.4.0-alpha.1');
  assert.equal(vendorPkg.dependencies['@deepseek-ai/dsh-brand'], '0.4.0-alpha.1');
  assert.equal(vendorPkg.dependencies['@deepseek-ai/dsh-util-values'], '0.4.0-alpha.1');
  assert.equal(vendorPkg.dependencies.zod, '4.6.6');
  assert.equal(vendorPkg.peerDependencies['@deepseek-ai/cordis'], '~4.2.2-alpha.3');
  assert.equal(vendorPkg.peerDependencies['@deepseek-ai/dsh-error'], '0.4.0-alpha.1');
});

test('W25 vendor: audit:local 校验快照哈希清单与 node_modules 运行副本一致', () => {
  const result = spawnSync(process.execPath, [path.join(ROOT, 'tools/dev/check-local-dep.mjs')], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  const output = `${result.stdout || ''}${result.stderr || ''}`;
  assert.equal(result.status, 0, output);
  assert.match(output, /LOCAL @deepseek-ai\/dsh-typert-protocol@0\.4\.0-alpha\.1\b/);
  assert.match(output, /\[verify\] 一致 @deepseek-ai\/dsh-typert-protocol@0\.4\.0-alpha\.1\b/);
  assert.match(output, /\[runtime\] 一致 @deepseek-ai\/dsh-typert-protocol\b/);
});

test('W25 vendor: 运行副本及依赖图谱对齐 0.4.0-alpha.1，公开协议 API 可用', () => {
  const requireFromRoot = createRequire(path.join(ROOT, 'package.json'));
  const runtimePackagePath = requireFromRoot.resolve('@deepseek-ai/dsh-typert-protocol/package.json');
  const runtimePkg = JSON.parse(fs.readFileSync(runtimePackagePath, 'utf8'));
  assert.equal(runtimePkg.version, '0.4.0-alpha.1');

  const requireFromProtocol = createRequire(runtimePackagePath);
  const expectedVersions = new Map([
    ['@deepseek-ai/cordis', '4.2.2-alpha.3'],
    ['@deepseek-ai/dsh-brand', '0.4.0-alpha.1'],
    ['@deepseek-ai/dsh-error', '0.4.0-alpha.1'],
    ['@deepseek-ai/dsh-util-values', '0.4.0-alpha.1'],
    ['zod', '4.6.6'],
  ]);
  for (const [name, version] of expectedVersions) {
    const depPkg = JSON.parse(fs.readFileSync(requireFromProtocol.resolve(`${name}/package.json`), 'utf8'));
    assert.equal(depPkg.version, version, `${name} 与 0.4.0-alpha.1 安装依赖图谱对齐`);
  }

  assert.equal(typeof Remote, 'function');
  assert.equal(typeof TypertRemoteService, 'function');
  assert.equal(typeof remoteMethods, 'function');
  assert.equal(typeof RemoteError, 'function');
  assert.equal(typeof remoteErrorOf, 'function');

  const error = new RemoteError('math-lecture/test', 'boom', { id: 1 });
  assert.ok(error instanceof Error);
  assert.equal(error.name, 'RemoteError');
  assert.equal(error.code, 'math-lecture/test');
  assert.deepEqual(error.details, { id: 1 });
  assert.equal(remoteErrorOf(error), error);
  assert.equal(remoteErrorOf(new Error('plain')), undefined);
});
