# 桥协议说明

## 传输与信封

面板经 iframe 加载讲义单文件，双方用 `window.postMessage` 通信。每条消息是一个 JSON 对象，信封字段为 `channel`、`version`、`type`、`id`、`payload`。`channel` 固定为 `mlp-bridge`，`version` 固定为 `1`；接收方须先核对这两个字段，不符的消息直接丢弃。

请求与应答用 `id` 关联：发送方为每条请求生成唯一 `id`，接收方处理完后发回 `type` 为 `reply` 的消息，`payload.ok` 标记成败，`id` 原样回带。`ready` 与 `progress` 是单向通知，可以省略 `id`。消息载荷的字段约束见 [bridge-protocol.schema.json](bridge-protocol.schema.json)。

## 消息类型

消息类型共 19 种，与 `src/shared/bridge-contract.mjs` 的中央表同源登记（中央表 19 条、`bridge-protocol.schema.json` 的 `type` 枚举 19 值）。

| type | 方向 | 载荷要点 | 应答 |
|---|---|---|---|
| `ready` | iframe → 面板 | 当前风格包 `pack`（可选）、讲次序号、标题、块清单摘要（id/anchor/type/label）、能力列表 | 无 |
| `theme-sync` | 面板 → iframe | `theme` 取 `light` 或 `dark`，iframe 据此设置 `data-theme` | `reply{ok}` |
| `pack-sync` | 面板 → iframe | `pack` 取 `lecture-paper` 或 `host`，iframe 据此切换风格包 | `reply{ok,pack}` |
| `search` | 面板 → iframe | `query`、可选 `caseSensitive`、`limit`；`query` 为空串时清除全部高亮 | `reply{ok,hits,total}` |
| `mark` | 面板 → iframe | `action` 取 `add`/`remove`/`clear`；`add` 带 `mark` 对象，`remove` 带 `markId` | `reply{ok,applied}` |
| `mark-add` | iframe → 面板 | 正文右键菜单加标记或给已有标记改色：可选 `color`、`markId`、`selection`（点击那一刻由 iframe 序列化的选区） | 无 |
| `mark-remove` | iframe → 面板 | `markId`；正文右键菜单删除已有标记 | 无 |
| `wrongbook-add` | iframe → 面板 | `blockId` 必填，可选 `label`、`difficulty`；正文「＋错题本」按钮被点击时发出 | `reply{ok,applied}` |
| `jump` | 面板 → iframe | `blockId` 与 `anchor` 至少给一个，可选 `behavior` | `reply{ok,found,blockId}` |
| `reply` | 双向 | 回带请求 `id`，`ok` 标记成败，失败时带 `error` | 无 |
| `progress` | iframe → 面板 | 当前视口所在 `blockId`、`anchor`、`scrollRatio` | 无 |
| `pack-changed` | iframe → 面板 | 页内切换风格后回报当前 `pack`；面板据此回显并落 `localStorage` | 无 |
| `select` | 面板 → iframe | `blockId`、`quote`，可选 `prefix`、`suffix`；在块内重定位原文并设置浏览器 Range 选区 | `reply{ok,applied,blockId}` |
| `viewport` | iframe → 面板 | 可见块 `visibleBlocks[{blockId,anchor,topRatio}]` 与 `scrollRatio`；供状态快照读取 | 无 |
| `host-tokens` | 面板 → iframe | `tokens` 为 `--dsw-alias-*` 名到计算值的映射；iframe 只应用收到的令牌，不读父页 | `reply{ok}` |
| `selection` | iframe → 面板 | `blockId`、`quote`、`prefix`、`suffix`，可选 `anchor`；选区由 iframe 桥序列化后上报 | 无 |
| `frame` | 面板 → iframe | `action` 取 `append`（追加 section HTML）、`refresh`（重跑阅读脚本）或 `scroll`（按 `scrollRatio` 定位） | `reply{ok,applied}` |
| `digest-open` | iframe → 面板 | 汇总题目块被点击后带 `lecture`、`blockId`、`anchor` 回跳正文 | 无 |
| `panel-event` | iframe → 面板 | `name` 取 `pointerdown` 或 `escape`；面板据此收起弹层 | 无 |

`progress`、`pack-sync`、`pack-changed`、`wrongbook-add`、`mark-add`、`mark-remove`、`select`、`viewport`、`host-tokens`、`selection`、`frame`、`digest-open`、`panel-event` 是登记在册的扩展消息：`progress` 供面板把阅读进度写入 sidecar；`pack-sync`/`pack-changed` 双向同步风格包；`mark-add`/`mark-remove` 把正文右键菜单的加标记、改色与删除转给面板；`select` 下发块内原文重定位、`viewport` 上报当前可见块；`host-tokens` 承载宿主令牌——正文帧的 sandbox 含 `allow-same-origin`（不是无同源边界），令牌仍只经桥下发，正文不读父页样式；`selection`/`digest-open`/`panel-event` 把页内事件转成结构化消息；`frame` 承载 iframe 内的追加、重跑与滚动。核心五种消息（`theme-sync`、`search`、`mark`、`jump`、`ready`）的语义以本文件为准。消息/能力中央表（类型/方向/载荷/能力标志）权威来源为 `src/shared/bridge-contract.mjs`，构建期注入桥脚本占位符，本文件与 schema 枚举与之同源登记。

## 来源校验

接收方须核对 `event.source`：面板侧只接受 `event.source === iframe.contentWindow` 的消息，iframe 侧只接受 `event.source === window.parent` 的消息。窗口身份由浏览器保证，其他窗口无法伪造 `event.source`，所以这一条核对能挡住来自无关窗口的消息。

经 http(s) 加载时，面板侧须把 `event.origin` 与配置的本机来源清单比对，不在清单内的消息丢弃。file:// 加载的 iframe 的 `origin` 是 `"null"`，这时面板侧以窗口身份核对为准。iframe 侧的消息处理只改本页主题、高亮与滚动位置，不读取本地数据，所以来源校验以窗口身份核对为主。

## 握手与降级

iframe 加载完成后向面板发 `ready`。面板收到 `ready` 后才发 `theme-sync` 等指令，因为过早发送的消息会落在尚未初始化的文档上。

单文件被独立打开时 `window.parent === window`，讲义检测不到面板，于是隐藏增强控件，保留阅读核心（目录、主题、折叠答案、进度、返回顶部）。

## 搜索与标记语义

`search` 命中后，iframe 在正文把命中文字包上 `<mark class="mlp-hit">`，并以 `reply.hits` 返回命中块与次数；`query` 为空串时拆除全部高亮。`mark` 消息按 `quote` 加 `prefix`/`suffix` 上下文在 `blockId` 指定的块内重定位句子：`add` 把句子包上 `<mark data-mark-id>`，`remove` 按 `markId` 拆包，`clear` 清除全部标记。重定位失败时 `reply.ok` 为 `false` 并带 `error`，面板据此提示标记失效。

## 错题收录

正文每条例题的「＋错题本」按钮由面板在嵌入时解禁：按钮点击后经桥发 `wrongbook-add`，载荷带 `blockId` 与可选的 `label`、`difficulty`。面板按 `wb-{lecture}-{blockId}` 去重写 wrongbook sidecar，然后回 `reply{ok,applied}`：`ok` 表示写入成功，`applied` 表示这条是新收录（重复点击时为 `false`，按钮仍显示已收录）。单文件独立打开时按钮保持禁用。

## 进度上报

iframe 在滚动停止 300ms 后发一次 `progress`。面板收到后写 progress sidecar；单文件独立打开时，进度只写 localStorage，因为此时没有面板可写 sidecar。

## 选区与视口

`nav.select` 经 `select` 在指定块内按原文和两侧上下文定位句子，iframe 用浏览器 Range 设置真实选区，并以 `reply.applied` 报告结果。`select` 能力未声明时，面板返回 `capability-unsupported`。

iframe 上报 `progress` 时也发送 `viewport`，列出当前可见块及滚动比例。面板消费后组合活动页签、界面开关和选区，经 `state.report` 写入 host 缓存；`state.current` 读取该缓存并计算时效。
