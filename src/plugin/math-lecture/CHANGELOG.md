# 变更记录

## 0.3.0 — 2026-12-24

适配 DeepSeek Harness 0.4.0-alpha.1（Cordis 4.2.2-alpha.3）。

### 兼容性

- `engines.dsh` 从 `>=0.3.0-alpha.1 <0.4.0-0` 改为 `^0.4.0-alpha.1`，不再声明支持 DSH 0.3.x。
- `peerDependencies` 与 0.4.0-alpha.1 安装对齐：`@deepseek-ai/cordis` 为 `~4.2.2-alpha.3`，`@deepseek-ai/dsh-typert-protocol` 从 `0.3.0-alpha.1` 升到 `0.4.0-alpha.1`，`zod` 保持 `~4.6.6`。
- 按升级指南 `v0.4.0-alpha.1/cordis-associate-colon` 迁移 Client 的关联服务键：`ctx.get('remote.mathLecture')` 改为 `ctx.get('remote:mathLecture')`；`ctx.remote.mathLecture` 属性访问保持不变，并保留为 `ctx.get` 未命中时的回退。
- 重建 `client.js` 构建产物（709,388 B，内容指纹 `4ba2b60`）；Host 半的 `Remote` 注册与 Agent 工具注册无需改动，已按 0.4.0-alpha.1 安装源码复核。
- 新增 `tests/engineering/w25-dsh-040-alpha1-compat.test.mjs` 锁定清单声明、新服务键与 `createApi` 取数路径。

## 0.2.0 — 2026-12-18

- 单包双半（Host 供数半 + Client UI 半）与多工作区发布：各工作区的索引、正文、汇总与学习数据相互隔离。
- 兼容 DSH 0.3.x（`>=0.3.0-alpha.1 <0.4.0-0`）。
