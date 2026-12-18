# 测试骨架约定（修复期共享规范）

- Runner：Node 22 内置 `node:test`，零新增运行时依赖。运行：`npm test`（= `node --test "tests/**/*.test.mjs"`）。
- 命名：`tests/<area>/tk<NNN>-<slug>.test.mjs`，area ∈ host / client / build / verify / styles / bridge / engineering。
  一个 TK 一个文件（同 TK 多用例同文件）；TK-105/110、TK-106/111 为同一修复，共用文件并在两处登记。
  数字段沿用该 TK 在台账中的写法，不强制补零（`tk2` / `tk86` 与 `tk013` / `tk149` 并存）；
  统一的是 `tk` 前缀，保证按 TK 号 `tk*` glob 检索不漏用例（TK-163）。
  补充任务（ST）用例按 `st<NN>-<slug>.test.mjs` 同域归档（如 `tests/build/st33-cli-params.test.mjs`，
  覆盖值型 CLI 参数缺值与 extract 原子写）。
  波次级回归门禁按 `w<N>-<slug>.test.mjs` 命名（如 `tests/client/w20-panel-api-call-shape.test.mjs`，
  扫面板 `api.call` 实参个数与 `panelRemoteMethods()` 单源对齐；w20 扫描器的识别边界——正则字面量
  按单段处理（前 token 启发式区分除号），拼接常量方法名抛边界错误——见该文件头注释（ST-71）；
  `tests/engineering/w21-host-rpc-signature.test.mjs` 复刻 Typert 网关的形参解析，锁全部 host RPC
  的签名名序（当前 70 条：13 冻结别名 ＋ 57 动态；ST-57 3d 并入六条后 64→70）。
  `tests/host` 另有 tk163 的 `^tk\d+-` 命名门禁，波次门禁用例因此放 `tests/engineering` 或 `tests/client`。
  手动探针（不进 runner、按需运行）命名 `<域>-<slug>.mjs`，如 `tests/host/be-a-digest-perf.mjs`；
  探针改断言型后按上述用例命名收入 runner（如 `tk175-digest-perf.test.mjs`）。
  `tests/client` 的 `fe-*` / `g1-*` 等前缀变体由持有该目录写权限的组收敛，本目录不代改。
- 夹具：需要落盘的用例一律写到 `tests/.tmp/` 下，子目录按每次进程运行唯一命名
  `<前缀>-<pid-时间-序号-随机>/`（`uniqueFixtureName` / `uniqueFixtureRoot` 模式，前缀沿用原夹具名便于识别与残留排查）；
  清理口径尚未统一：部分用例以 `t.after` / 前置 `rmSync` 收尾，相当一部分不在结束时清理、每跑留一目录
  （结束清理缺口是 ST-18 已登记的观察候选，如实记现状）；
  维护口径：测试运行不保证结束清理；仓库维护者可定期清理 `tests/.tmp` 中的过期目录，清理前按 mtime 过滤，
  **不得在测试运行期间清空整个目录**（并行用例正在使用各自的新目录）；
  **严禁写 `data/`（运行时数据，只读）与 `$DSH_INSTALL`（宿主，只读）**；
  读真实项目数据允许（只读），但断言不得依赖会被运行时改写的具体值（如 progress.json）。
- 性能类断言：给出可判定阈值与实测数字，不做无阈值的"看起来更快"。
- 每个用例文件头部注释标注：覆盖 TK / 发现 ID / 核验卡要点。
- 修复执行代理不跑整条 build/verify 管线（由管线负责人与统筹在汇合点统一跑），自查用 `node --check` + 本域 `node --test "tests/<area>/**/*.test.mjs"`。
