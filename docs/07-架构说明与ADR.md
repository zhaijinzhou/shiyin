# 拾音（ShiYin）架构说明与架构决策记录

- 文档编号：DOC-ARCH-07 ｜ 版本：v1.0 ｜ 编制日期：2026-11-17
- 对应阶段：阶段二「方案设计」（指南 §3），门禁 G2
- 关联文档：`docs/01-需求目录.md`、`docs/03-版本范围矩阵.md`、`docs/05-需求依赖图.md`、`docs/08-环境准备指南.md`、`docs/09-测试计划与结果.md`、`docs/11-决策登记与问题答复.md`
- 事实基线：本文件描述**已实现**的 v0.1.0 架构；标注「计划」的部分尚未实现，不得当作已交付能力。

> 说明：指南 §1.2 要求「不预设技术栈」，因此本文件先记录选型对比（§2），再记录产品负责人已确认的技术栈结论（§1 C-1/C-2），最后给出实际架构。若后续推翻选型，本文件与 ADR-001 一并修订。

---

## 1 决策前提（已由产品负责人确认）

| 编号 | 前提 | 结论 |
|---|---|---|
| C-1 | 平台 | Windows 桌面优先；macOS/Linux 不在 v0.1.0 承诺范围 |
| C-2 | 技术栈 | Electron + React + TypeScript |
| C-3 | 外部依赖 | 仅公开目录（Apple Podcasts / iTunes Search API）+ RSS feed；核心数据全本地 |
| C-4 | 版本策略 | v0.1.0 核心闭环 MVP；v0.2.0 / v0.3.0 逐步覆盖；实验项单独风险验证 |
| C-5 | 首版范围 | 38 项（详见 `docs/03` §3） |

---

## 2 系统上下文

```mermaid
graph LR
  U[用户] -->|桌面操作| APP[拾音桌面客户端]
  APP -->|HTTPS 搜索| ITUNES[iTunes Search API]
  APP -->|HTTPS 抓取| FEED[播客 RSS feed]
  APP -->|HTTPS 音频流/下载| CDN[播客音频 CDN]
  APP -->|本地磁盘| LOCAL[(library.json + 下载目录)]
  APP -.->|系统通知/托盘| OS[Windows 系统]
```

**离线边界**：订阅、单集元数据、播放进度、播放历史、队列、设置全部在本机；只有「发现/目录搜索」「抓取新单集」「下载音频」需要网络。断网时本地库、本地已下载音频、历史、设置完全可用（REQ-12-001 / 09-001）。

**外部服务失败时的行为**：目录搜索失败 → 界面提示可重试，不写库；feed 抓取失败 → 记录 `lastError/failureCount`，连续 3 次失败标记「订阅源可能已失效」，其余订阅不受影响；音频失败 → 播放器提示错误，进度不丢失。

---

## 3 进程模型与模块边界

```mermaid
graph TB
  subgraph Renderer[渲染进程 renderer]
    UI[React 视图层<br/>views/components/state]
    SHARED1[shared/contracts · i18n · media · genres]
  end
  subgraph Preload[preload]
    BRIDGE[contextBridge 白名单 API]
  end
  subgraph Main[主进程 main]
    IPC[main/ipc.ts 处理函数]
    FEED[main/feed 抓取/解析/订阅/OPML]
    CAT[main/catalog iTunes 目录]
    DL[main/download 下载队列]
    STORE[main/store 本地数据仓]
    NET[main/lib/http 网络层]
    PROTO[shiyin-media 自定义协议]
  end
  UI --> BRIDGE --> IPC
  IPC --> FEED --> NET
  IPC --> CAT --> NET
  IPC --> DL
  FEED --> STORE
  IPC --> STORE
  DL --> STORE
  UI --> PROTO
  PROTO --> DL
```

**依赖方向规则（强制）**：

1. 渲染进程**不得**导入 `node:*`、`electron`、`src/main/**`；只能导入 `@shared/**` 与 `src/renderer/**`。
2. 主进程不得依赖渲染层；`@shared` 是唯一双向共享层，且其中不得出现 Node/Electron API。
3. 所有跨进程能力必须经 `src/shared/contracts.ts` 的 `ShiYinApi` 与 `IPC` 常量，不允许零散字符串通道。
4. `main/store` 不依赖网络；`main/feed`、`main/download` 通过 store 落库，不直接写文件（下载文件除外）。

**模块职责表**：

| 模块 | 路径 | 职责 | 明确不做 |
|---|---|---|---|
| IPC 层 | `src/main/ipc.ts` | 参数校验、错误本地化、快照广播 | 业务规则 |
| 目录 | `src/main/catalog/itunes.ts` | 搜索/分类/详情查询、结果映射、5 分钟内存缓存 | 抓取 feed |
| feed | `src/main/feed/{discover,rss,mapper,service,opml}.ts` | feed 地址发现、RSS/Atom 解析、领域映射、订阅/刷新/OPML | UI 文案 |
| 下载 | `src/main/download/downloader.ts` | 并发队列、`.part` 落盘、Range 续传、路径校验 | 下载调度策略（v0.2） |
| 下载保留 | `src/main/download/retention.ts` | 纯函数策略：保留最近 N 集、总空间上限、保护正在播放 | 实际删文件（由 DownloadManager 执行） |
| 搜索联想 | `src/shared/search-suggest.ts`、`renderer/lib/search-history` | 本地库/近期搜索/分类词联想 + 编辑距离纠错（纯函数）；不发起网络请求 | 目录 API 本身的拼写容错（iTunes 不支持） |
| 痕迹清理 | `src/main/traces.ts`、`src/main/download/manifest.ts` | 扫描 5 类痕迹与占用；下载清单只登记本应用创建的文件，孤儿文件按清单安全清理 | 用户下载目录中的非应用文件（不扫描不删除） |
| 本地导入 | `src/main/local-import.ts` | 多选音频 → 复制到 `<downloadDir>/Imported/` → 固定「本地导入」节目的单集（`isLocalImport`）；启动检测文件缺失 | 在线订阅源（不复制） |
| 字幕 | `src/shared/transcript.ts`、`src/main/transcript-service.ts` | VTT/SRT/JSON 解析与格式化（纯函数）、抓取发布者字幕、本地导入缓存、导出 | 语音转写（实验批，未实现） |
| 数据仓 | `src/main/store/{library-store,stats,defaults}.ts` | JSON 原子持久化、迁移/备份、领域状态变更、统计口径 | 网络 |
| 网络 | `src/main/lib/http.ts` | 超时/体积上限/重试/编码识别/错误分类 | 业务解析 |
| 主进程外壳 | `src/main/index.ts` | 窗口、托盘、通知、定时刷新、协议、生命周期、全局媒体键 | 业务规则 |
| 迷你播放器窗口 | `src/main/mini-window.ts` | 无边框置顶小窗生命周期、播放状态缓存/推送、命令转发 | 音频播放（由主窗口独占） |
| preload | `src/preload/index.ts` | 白名单 API、错误前缀清理 | 任何业务 |
| 渲染状态 | `src/renderer/src/state/{AppProvider,PlayerProvider}.tsx` | 快照订阅、导航、Toast、播放引擎 | 直接读写磁盘 |
| 视图 | `src/renderer/src/views/*` | 发现/订阅库/节目/队列/历史/下载/设置 | 业务持久化 |

---

## 4 领域模型与数据所有权

```mermaid
graph LR
  P[podcast 节目] --> E[episode 单集]
  E --> PR[progress 播放进度]
  E --> D[download 下载信息]
  E --> S[starred/archived 收藏与归档]
  Q[queue 队列] -->|引用 episodeId| E
  H[history 播放历史] -->|引用 episodeId| E
  ST[settings 设置]
  P --> P2[podcasting2 能力标记]
```

| 领域对象 | 唯一事实来源 | 更新者 | 关键不变量 |
|---|---|---|---|
| `Podcast` | `library.json` `podcasts[]` | feed 服务（元数据）、用户（排序/标签/分组/刷新间隔） | `id = podcastIdForFeed(feedUrl)`，与抓取次数无关；`folderId` 必须指向存在的分组或 `null` |
| `Folder` | `library.json` `folders[]` | 用户（创建/重命名/移动/折叠） | 最多 5 级；`parentId` 不得指向自身子孙；删除分组时子分组与节目上移，不删除订阅 |
| `Playlist` | `library.json` `playlists[]` | 用户（新建/编辑规则/增删排序） | `kind=smart` 只存规则、求值走 `shared/playlist.ts`；`kind=manual` 存有序 `episodeIds`；文件名导出只读不写库 |
| `Episode` | `library.json` `episodes[]` | feed 服务（内容字段）、播放器（progress）、下载器（download） | `id` 由 guid/音频地址/标题+时间派生，跨刷新稳定；抓取合并只更新内容字段，不覆盖用户状态 |
| `Progress` | `Episode.progress` | `PlayerProvider` → `progress.save` IPC | 位置、时长单调可信；从未播放为 `null`（不写 0 进度） |
| `DownloadInfo` | `Episode.download` | `DownloadManager` | `state === 'done'` 时 `filePath` 必须存在且位于下载目录内 |
| `QueueRef` | `library.json` `queue[]` | IPC 队列命令 | 单集唯一；播放开始时移出队列 |
| `HistoryEntry` | `library.json` `history[]` | store.saveProgress | 同一单集 30 分钟内合并且累加 `listenedSec`；上限 2000 条 |
| `Settings` | `library.json` `settings` | IPC 设置命令（经 `sanitizeSettingsPatch` 白名单校验） | 非法值被丢弃而不是写入 |

**共享数据更新规则**：进度写回为 5 秒节流 + 暂停/切集/结束强制写；写回失败不阻塞播放（内存态继续），数据落盘由主进程在退出前 `flushNow()`。并发写只发生在主进程单线程事件循环内，无需锁。

---

## 5 本地数据布局、模式版本与迁移恢复

```text
<userData>/                      # Windows: %APPDATA%/拾音
  library.json                   # 唯一事实来源（schema v1）
  library.json.tmp               # 原子写临时文件（写下后 rename）
  library.corrupt-<时间>.json    # 损坏现场备份（读取失败时）
  backups/library-<时间>.json    # 版本迁移前备份（保留最近 5 份）
  Cache/ …                       # Chromium HTTP 缓存（封面等）
<下载目录默认:%USERPROFILE%/Downloads/拾音>/
  <节目名>/<单集名> [短ID].mp3
  <单集名> [短ID].mp3.part       # 未完成分片（支持续传）
```

- **原子性**：写 `.tmp` → `rename`，中断不会留下半截正式文件。
- **备份**：仅在「读到的数据 schemaVersion < 当前版本」时备份当前文件到 `backups/`，保留 5 份；更高版本数据直接拒绝启动以免降级破坏（提示升级应用）。
- **恢复**：`library.json` 解析失败 → 保留 `library.corrupt-*` 现场 → 尝试最近的 `backups/` → 都失败则空库启动（并在 UI 提示，不静默删数据）。
- **迁移**：`LibraryStore.migrate()` 负责字段归一化；新增字段必须给默认值，版本号 +1；**禁止**在原地改变已有字段语义。
- **v3 → v4（ADR-013）**：播放列表增加 `kind`（smart/manual）与 `episodeIds`；旧播放列表迁移为 `kind=smart`、`episodeIds=[]`，迁移流程同前（备份 + 立即落盘）。
- **v2 → v3（ADR-012）**：新增 `playlists[]`（智能播放列表规则）；旧库读取时迁移为空列表，迁移流程与 v1→v2 相同（备份 + 立即落盘）。
- **v1 → v2（ADR-011）**：新增 `folders[]` 与 `Podcast.folderId`；旧库读取时自动迁移为「全部未分组」，迁移前写入 `backups/`，迁移后立即落盘；悬空 `folderId` 自动修正为 `null`。有单测覆盖（`tests/folders.test.ts`）。
- **退出**：`before-quit` 中 `downloads.dispose()` + `store.flushNow()`。
- **反例（明确不做）**：回滚应用版本时不会自动回滚数据；因此禁止在不知道前向兼容性的情况下提高 schema。

---

## 6 IPC 契约与状态推送

- 类型契约：`src/shared/contracts.ts`（`ShiYinApi`、`LibrarySnapshot`、`AppEvent`、`IPC` 常量）。
- 通道命名：`shiyin:<域>:<动作>`；主进程与 preload 共用同一常量对象，禁止手写字符串。
- 两条数据通道：
  1. **请求/响应**：`ipcRenderer.invoke`，用于命令与查询；错误在 IPC 边界被 `localizeError()` 转成本地化 `Error`，preload 去掉 Electron 前缀后抛出，界面直接展示；
  2. **推送**：`IPC.snapshotPush` 广播完整快照（每次写操作后），`IPC.eventPush` 推送瞬时事件（下载进度、Toast、托盘命令）。渲染层以快照为唯一事实来源，不做跨进程乐观更新（播放位置例外，由播放引擎本地维护）。
- 快照成本：v0.1.0 全量广播；单库上限（22 集演示 / 每节目 1500 集）下实测可接受；若后续库规模超过 2 万集，改为增量推送（见 §11 技术债）。
- 参数校验：IPC 入口按类型转换 + `sanitizeSettingsPatch` 白名单；文件路径一律经过 `isInsideRoot` 校验后才允许删除/展示。

---

## 7 安全与隐私设计

| 面 | 措施 |
|---|---|
| 渲染进程隔离 | `contextIsolation: true`、`nodeIntegration: false`、`webviewTag: false`、`sandbox: false`（preload 需 require electron） |
| 暴露面 | preload 只暴露 `ShiYinApi` 白名单，不暴露 `ipcRenderer/process/require` |
| CSP | `default-src 'self'`；`img-src` 仅 `self/data/https`；`media-src` 仅 `self/https/http/shiyin-media/blob`；禁止 `object-src`/`base-uri`/`form-action` |
| 不可信内容 | RSS/HTML shownotes 一律 `htmlToText()` 剥离标签后以纯文本渲染（不 `dangerouslySetInnerHTML`），杜绝 XSS |
| 外部链接 | `setWindowOpenHandler` 一律拦截并交系统浏览器；`openExternal` 只允许 `http(s)` |
| 本地文件 | 播放走 `shiyin-media://` 自定义协议，只允许下载目录内文件；删除/显示文件前 `isInsideRoot` 校验，防路径穿越 |
| 网络 | 仅 http(s)；20s 超时；响应体积上限（feed 20MB / 其它 16MB）；HTML 错误页识别为无效 feed |
| 隐私 | 无账号、无遥测、无云端同步；日志只写 stderr，不落用户数据；导出的 JSON 由用户主动选择路径 |
| 权限 | `setPermissionRequestHandler` 默认拒绝网页权限（仅允许剪贴板读取） |

---

## 8 架构决策记录（ADR）

### ADR-001 桌面技术栈：Electron + React + TypeScript

- **背景**：需要 Windows 桌面客户端，具备本地文件、托盘、通知、系统媒体集成能力；团队（代理）需要可验证、可维护、生态成熟的技术。
- **备选**：
  - A. Electron + React + TS：生态最成熟，媒体/文件/托盘 API 齐全，调试与自动化成熟；代价是安装包约 80–120MB、内存占用较高。
  - B. Tauri 2 + React + TS：包小、内存低，但 SMTC/媒体控制等需自写 Rust 插件，迭代成本高；本机虽具备 Rust 1.98 + MSVC 2022，但代理调试链路更长。
  - C. 纯本地 Web 应用（浏览器打开）：验证最快，但托盘/媒体键/全局快捷键/本地文件能力不足。
- **决策**：选 A（产品负责人已确认）。
- **后果**：接受体积与内存代价换取交付速度与可验证性；平台能力通过主进程实现；跨平台打包在发布阶段单独评估。

### ADR-002 进程模型与安全边界

- **背景**：渲染进程会展示不可信的远程文本/封面；本地文件能力必须受控。
- **备选**：A. 渲染进程直接开 `nodeIntegration`（快但危险）；B. 严格隔离 + 白名单 preload（本方案）；C. 把界面放进主进程（不可行）。
- **决策**：B。渲染层零特权；所有特权操作经 `ShiYinApi`；CSP 收紧；不可信文本纯文本渲染。
- **后果**：新增能力必须同时改 contracts + preload + IPC + 类型检查；换来可审计的攻击面。

### ADR-003 外部目录：iTunes Search API + 自建 RSS 解析

- **背景**：需要中文可用的目录搜索，且不得引入账号或 API Key 依赖。
- **备选**：A. Apple Podcasts / iTunes Search API：无需 Key、中国大陆可直连（实测 2026-11-17 可用）、中文库覆盖好；但非正式 SLA、无简介字段、genre 过滤不可用。B. Podcast Index：覆盖好但需 API Key 与用户配置凭据。C. fyyd：需 Key、中文覆盖弱。
- **决策**：v0.1.0 选 A；B/C 放入 v0.2.0 的「多目录聚合」需求（REQ-01-002），届时需要产品负责人确认凭据策略。
- **后果**：发现页卡片无简介；分类浏览用「分类关键词 + 地区目录」近似（`shared/genres.ts` 注释说明）；所有解析防御式处理，接口变化时只影响发现页，不影响订阅与播放。

### ADR-004 IPC 契约与快照推送

- **背景**：多视图需要一致数据；频繁进度写回不能刷爆 IPC。
- **备选**：A. 每个视图各自查询（一致性与时序难保证）；B. 命令 + 全量快照推送（本方案）；C. 增量补丁推送（实现复杂，v0.1.0 不需要）。
- **决策**：B；进度写回不广播快照（播放器本地维护位置），其它写操作后广播。
- **后果**：渲染层代码简单、状态一致；快照体积随库增长，超过阈值时升级为增量（技术债 TD-001）。

### ADR-005 本地存储：JSON + 原子写（暂不上 SQLite）

- **背景**：需本地持久化、可备份、可迁移；v0.1.0 单库规模为千级单集。
- **备选**：
  - A. 单文件 JSON + 原子写：零原生依赖、易导出/备份/诊断、可直接阅读；写入需全量序列化（千级单集 < 5ms）。
  - B. `better-sqlite3`：查询/索引强，但需要 Electron ABI 重编译，打包与升级风险高。
  - C. Node 内置 `node:sqlite`：Electron 33 的 Node 20 不含稳定版本，跨版本可用性未验证。
- **决策**：v0.1.0 选 A，并预留清晰迁移路径。
- **触发迁移 SQLite 的条件**（任一满足）：单库 > 2 万集；快照推送 > 50ms；需要跨单集全文检索（REQ-06-005）或复杂智能播放列表（REQ-02-010）。
- **后果**：容量上限受内存与序列化速度约束；已实现每节目 1500 集清理与历史 2000 条上限作为护栏；导出即备份（`导出数据备份`）。

### ADR-006 网络层与解析：统一超时/体积/重试与纯文本化

- **背景**：外部 feed 质量参差（编码错误、超大文件、HTML 错误页、恶意标签）。
- **决策**：`main/lib/http.ts` 统一处理（超时 20s、体积上限、可重试状态码、`windows-1252`/`gb18030` 识别）；`rss.ts` 只输出中间模型并剥离 HTML；错误统一 `AppError(code)`，边界处本地化。
- **后果**：所有外部调用共享一套行为；新增数据源必须复用该层。

### ADR-007 下载：`.part` + Range 续传 + 原子 rename

- **背景**：REQ-05-001/05-005 要求流式落盘、续传、失败重试、路径可控。
- **决策**：单任务写 `<file>.part`；有分片则 `Range` 续传（服务端不支持则从头覆盖）；完成 `rename`；并发数取设置（1–6，默认 2）；失败退避重试 2 次后进入 `error` 可重试；路径必须位于下载目录内。
- **后果**：不出现「半截却标记完成」的文件；改变下载目录不迁移旧文件（已知限制 KI-004，v0.2 处理）。

### ADR-008 界面层：不引 UI 框架，CSS 变量主题 + 字典 i18n

- **背景**：需要深/浅/纯黑主题、字号缩放、紧凑密度、中英双语；避免引入大型 UI 依赖带来的体积与风格约束。
- **决策**：原生 React + 手写 CSS（`styles.css`，CSS 变量驱动主题/密度/缩放）；i18n 用纯函数字典（`shared/i18n.ts`），并由 `tests/i18n.test.ts` 强制中英 key 与占位符一致。
- **后果**：可控的视觉一致性与零额外依赖；组件复用靠约定，新增视图需遵循 `view`/`view-header` 等既有类名。

### ADR-054 语音增强：轻量 DSP（高通+压缩），非 AI 降噪

- **背景**：REQ-04-003 要求语音增强/降噪；实验批不引入额外神经网络模型，且范围受 D-071 限制为本地/已下载音频。
- **决策**：本地音频 Web Audio 图插入 `highpass(90Hz) → DynamicsCompressor(-24dB/4:1) → makeupGain(1.12)`，开关通过参数平滑切换（`setTargetAtTime`），节点常驻不重连图；旁路时高通 20Hz/压缩 1:1/增益 1。UI 明确「轻量 DSP、非 AI 降噪、仅本地音频」。参数集中 `shared/voice-enhance.ts` 便于校验与后续替换。
- **后果**：能削减低频轰鸣、收敛动态，但**不能**分离人声/背景噪声；对音质有轻微改变，默认关闭；远程流不生效。
- **验证**：`tests/voice-enhance.test.ts`（5 用例：启用/旁路参数、独立副本、时间常数、合法范围）；本地 E2E 开启/关闭语音增强后播放与进度不中断。

### ADR-053 自动章节：字幕停顿/长度启发式，可重建、可编辑数据

- **背景**：REQ-06-008 需要自动生成章节；实验批不希望因此引入额外模型/大依赖。
- **决策**：`shared/chapters.ts` 纯函数基于字幕句子与停顿切分：长停顿（≥4s）优先切、达到目标长度（默认 180s）后在句边界切、保证最短 45s、超过 12 章合并最短相邻章节；标题取首句并清理标点/截断。结果保存为 `<userData>/data/chapters/<episodeId>.json`（可选/可重建，不写 library.json）；逐字稿面板提供章节条（点击跳转）与「生成/重新生成」按钮。
- **后果**：无需模型、生成确定性；分段是启发式，话题边界可能不准确；章节文件可随痕迹清理删除并重建。
- **验证**：`tests/chapters.test.ts`（6 用例：空/单句/停顿切分/目标长度/超限合并/标题清理）与 `tests/chapter-service.test.ts`（4 用例：生成落盘、空字幕、加载失败、参数与损坏缓存）；截图 42。

### ADR-052 窗口位置记忆：独立 JSON + 可见性校验，高 DPI 交给 Chromium

- **背景**：REQ-11-007 要求高 DPI 与多显示器适配；多显示器下窗口坐标可为负，显示器可能在两次启动之间变化。
- **决策**：主窗口 bounds（x/y/width/height/maximized）保存到独立 `<userData>/window-state.json`（不进 library.json，避免 schema 迁移）；`shared/window-state.ts` 纯函数负责最小尺寸/工作区钳制与 35% 可见性判定；启动时仅在可见时恢复，否则主屏居中；`display-removed` 事件触发可见性兜底。**高 DPI 缩放由 Chromium 按 devicePixelRatio 自动处理**（CSS 使用相对单位），本项目只处理逻辑坐标（DIP），不在业务层做缩放换算。
- **后果**：窗口位置不是关键数据，写入失败静默；截图/E2E 使用临时 userData 且默认尺寸，不受历史状态影响；迷你播放器仍固定在右下角（其位置记忆未纳入本轮）。
- **验证**：`tests/window-state.test.ts`（6 用例：主屏居中、可见恢复、屏幕外回退、35% 阈值、非法/过小回退、小屏钳制）；真实启动后 `<userData>/window-state.json` 已写入 bounds（截图运行验证）；**真实多显示器/150% 缩放 GUI 未实测**（记录于 docs/12）。

### ADR-051 按嘉宾/人名搜节目：目录单集索引聚合，不依赖嘉宾字段

- **背景**：REQ-01-006 要求按嘉宾/人名搜索节目；Apple Podcasts 目录结果没有「嘉宾」字段，仅有作者（artistName）。
- **决策**：改用 iTunes **单集索引**（`entity=podcastEpisode`）按人名/关键词检索，`shared/catalog-people.ts` 纯函数做防御式处理：关键词 token 必须命中单集标题/简介/作者（AND，防止目录松匹配）→ 按 `collectionId` 聚合（匹配单集数、最新日期、简介 snippet）；发现页在普通搜索并行请求「单集提及」，以卡片展示，订阅时对 `collectionId` 走 `catalog.lookup` 取 feedUrl；中/美目录并行，单目录失败降级。
- **限制/后果**：需要联网；单集索引覆盖与排序由 Apple 决定，可能漏掉未索引的单集；不改变普通节目搜索。
- **验证**：`tests/catalog-people.test.ts`（6 用例：聚合、命中过滤、大小写/AND/CJK、排序与最新单集、缺字段丢弃、limit）；a11y 12 视图 0 违规。**真实目录请求因本环境无网络未实测**（失败时 UI 静默隐藏，不阻塞普通搜索）。

### ADR-050 音频片段导出：渲染层切片 + WAV 编码，仅本地音频

- **背景**：REQ-07-003 需要从逐字稿选中句子导出对应音频片段；项目不引入 ffmpeg/音频编码原生依赖。
- **决策**：渲染层 `fetch` 本地音频（`shiyin-media://`）→ `decodeAudioData` → 按选中 cue 的 [start,end) 用采样率切片（最多双声道）→ `shared/wav` 纯函数编码 16-bit PCM WAV → 主进程保存对话框写文件（`clips.save`，限制 200MB/文件名清洗）。远程流不抓取（CORS/隐私），UI 提示「仅本地/已下载音频可导出」。
- **后果**：无需新增原生依赖/编码器；WAV 体积较大但无损、可被任意工具打开；后续如需 MP3 可再评估编码器。
- **验证**：`tests/wav.test.ts`（5 用例：WAV 头部、立体声交错、削波保护、非法输入、切片边界）；截图 41 展示逐字稿选句后的「导出片段」按钮；a11y 12 视图 0 违规。

### ADR-049 下载限速：全局令牌桶，所有并发任务共享

- **背景**：REQ-05-004 原标注「限速未做」；下载队列支持 1–6 并发，若各自限速会导致总带宽不可控。
- **决策**：`SpeedLimiter`（令牌桶，容量=1 秒额度，最小 8KB）作为 `DownloadManager` 依赖注入；每个网络分块写入磁盘前 `await consume(bytes)`，**所有并发任务共享一个限速器**，因此设置值即总带宽上限；`0=不限速`；设置变化通过 `onSettingsChanged` 调 `setLimit()` 立即生效；`now/wait` 可注入，测试用虚拟时钟验证平均速率。
- **后果**：限速作用于写入前，已读取的单个网络分块仍会造成一定突发（64KB 级），对播客下载可接受；不改变断点续传/重试语义。
- **验证**：`tests/speed-limit.test.ts`（5 用例：0=不限速、桶内放行与等待、1MB/s×3MB 平均速率、运行时切不限速/调低、非法值安全归零）。

### ADR-048 全文搜索：内存扫描 + 字幕缓存上限，不建外部索引

- **背景**：REQ-06-005 要求跨单集/跨库全文搜索，范围包括节目、单集、笔记与字幕（逐字稿）。
- **决策**：不引入外部索引/数据库。`shared/search.ts` 纯函数对内存快照做大小写不敏感子串匹配（多关键词 AND），标题/作者权重高于正文，返回 snippet 与来源 id；`main/search-service.ts` 扫描字幕缓存 `<userData>/data/transcripts/*.json`，按 mtime 取最近 **300** 个文件、结果缓存 30s（转写/导入后调用 `invalidate()`）；每类默认最多 20 条并标记 `truncated`。
- **理由**：本地优先、零额外索引文件/迁移成本；库规模（数千集）下扫描足够快；字幕缓存本身是可选/可清理数据，搜索不依赖网络。
- **后果**：超大库（>300 个字幕缓存）只搜最近字幕，UI 需显示截断提示；如需更强能力再评估 SQLite FTS。
- **UI（2026-11-18 完成）**：侧栏新增「搜索」页（`SearchView`），220ms 防抖调用 `search.query`；结果按字幕/单集/笔记/节目分组，展示 snippet 与字幕 cue 时间；点击字幕打开逐字稿并跳到命中时间点（`openTranscript(episodeId, startSec)`），点击笔记打开对应单集笔记并定位，单集播放并打开节目详情；每类 20 条截断提示。
- **验证**：`tests/search-shared.test.ts`（6 用例）与 `tests/search-service.test.ts`（4 用例）；a11y 12 视图 0 违规；截图 `40-search-fulltext.png`（搜索「产品」→ 字幕 1/单集 2/笔记 2）。

### ADR-047 原生转写运行时打包：extraResources 携带 sherpa-onnx（不含模型）

- **问题**：`sherpa-onnx-node` 是原生模块（`.node` + `onnxruntime.dll` 等），pnpm 符号链接结构下作为 production dependency 交给 electron-builder 不可靠；直接放入 asar 也会因原生模块无法从 asar 加载而失败。
- **决策**：新增 `scripts/prepare-sherpa-resources.mjs`，把 JS 包与 Windows x64 原生二进制复制到 `resources/sherpa/`（约 22MB），electron-builder 以 `extraResources` 原样放入安装包 `resources/sherpa/`；`loadSherpa()` 先尝试 `require('sherpa-onnx-node')`（开发环境），失败则回退 `join(process.resourcesPath, 'sherpa', 'sherpa-onnx-node', 'sherpa-onnx.js')`。**语音模型不打包**（仍按 D-076 首次使用下载）。
- **构建链**：`pnpm dist` / `dist:dir` 先执行资源准备；`resources/sherpa/` 加入 `.gitignore`；新增 `pnpm dist:asr:selftest` 从打包目录加载原生模块并识别真实语音，`SHIYIN_E2E_EXE=<打包 exe> pnpm test:e2e:asr` 可对打包应用跑完整 E2E。
- **验证（2026-11-18）**：`dist:dir` 产出的 `resources/sherpa` 原生模块加载成功并识别出「欢迎收听时音播客客户端。今天我们来聊一聊本地语音转写。」；**打包应用**（`release/win-unpacked/ShiYin.exe`）跑 `--asr` E2E 全 PASS（播放/均衡器/转写 6 段 10 句/缓存/seek/落盘）；`pnpm dist` 产出 NSIS 94.2MB / portable 82.2MB（较 v0.3.1 首次构建 +~10MB，来自原生运行时）。
- **注意**：v0.3.1 产物已因本轮重打包而变化，历史哈希失效（见 docs/14 重打包说明）；下一次版本化发布应更新发布说明哈希。

### ADR-046 语音模型分发：首次使用时下载 + SHA256 校验 + 原子落盘

- **决策（产品负责人 2026-11-18，Q-018）**：模型约 240MB **不随安装包分发**；首次使用时由设置页「本地转写」下载到 `<userData>/models/sensevoice/`，安装包保持 ~84MB。
- **实现**：`main/transcribe/model-download.ts` 清单含 3 个文件（`model.int8.onnx` / `tokens.txt` / `silero_vad.onnx`，官方 sherpa-onnx 模型源）及大小/SHA256；顺序下载到 `.part`，边下边算 SHA256，**校验通过才原子重命名**，失败/取消清理临时文件；已存在且大小一致的文件跳过（可重复点击/断点式恢复）；进度经 IPC 事件推送到设置页（百分比/速度/取消）。
- **校验来源**：SHA256/大小由本机 DSH 内置模型文件计算，并用 `pnpm asr:model:verify <dir>` 复核通过（230.2MB，3/3 一致）。本环境无法访问 HuggingFace（网络超时），因此**「从官方源实际下载」未能在本轮端到端执行**；下载器行为由 6 个注入 fake fetch 的单元测试覆盖。联网机器首次下载时若哈希不符会明确失败（不会安装损坏文件）。
- **镜像/自定义**：可用 `SHIYIN_ASR_MODEL_BASE_URL` 覆盖清单 URL（私有镜像/离线分发）。
- **后果**：需要网络与存储提示；模型升级需更新清单版本/哈希；隐私说明补充「仅下载模型、不上传音频」。

### ADR-045 本地转写流水线：渲染层解码 → 分块 PCM → 主进程 VAD+识别 → 字幕缓存

- **背景**：POC1/POC2/POC3 已验证 sherpa-onnx + SenseVoice + Silero VAD 的可行性与长音频性能（`docs/18`）；需要把 POC 变成应用内可用的转写能力。
- **范围（受 D-071 同类限制）**：转写输入为**已下载/本地音频**（`shiyin-media://`）；远程流不抓取/不解码（CORS 与隐私约束），UI 提示「下载后可转写」。
- **流水线**：渲染进程对本地音频 `fetch` → `AudioContext.decodeAudioData` → 下混/重采样到 16kHz 单声道 Float32 → 按约 30s 分块经 IPC 发送；主进程 `TranscriptionService`（`src/main/transcribe/service.ts`）注入 VAD/识别器实现：切段 → 逐段识别 → `shared/asr` 合并句子 cue；完成后用既有 `TranscriptService` 缓存为 VTT/JSON，复用逐字稿面板/高亮/导出。
- **内存约束**：POC3 一次性保留所有 VAD 段样本时 RSS 增长明显（148s 音频 Δ385MB，含模型/运行时）；集成实现必须**逐段处理并释放样本**，不累积全量音频。
- **模型分发（未决 Q-018）**：SenseVoice 模型约 240MB，暂不内置；预留 `<userData>/models/sensevoice` 或设置项指定目录，缺失时功能置灰并给出说明。实验批在用户批准模型分发方式前不进入正式发布。
- **验证**：`tests/transcribe-service.test.ts`（6 用例：切段偏移/合并、进度单调、空音频、取消、识别器异常、非法输入）；POC3 长音频 RTF 0.039 通过。
- **落地（2026-11-18，应用内闭环）**：`AsrManager` + `asr.start/push/finish/cancel` IPC；渲染层 `lib/transcribe-audio.ts`（fetch 本地音频 → `decodeAudioData` → 16k 单声道 → 30s 分块）；TranscriptPanel 在无字幕且单集已下载时显示「本地转写（实验）」按钮/进度/错误；结果经 `TranscriptService.saveLocal` 写入缓存（`source=local-asr`）。真实模型应用内 E2E（`pnpm test:e2e:asr`）通过：32.1s 音频 → 6 段/10 句，缓存可读 10 句，播放不受影响。
- **落地细节修复**：Electron 主进程不允许 native external buffer → VAD `front(false)` 复制；流式 VAD 改为 0.5s 子块喂入 + 1s 历史，段偏移不再被错误挤压（此前 32s 音频只出 1 句）。
- **落地（2026-11-18，流式骨架）**：`main/transcribe/streaming.ts` 实现内存有界的 `TranscriptionSession`（push 分块→即时识别闭合段→finish 合并，样本识别后即释放）；`main/transcribe/sherpa.ts` 提供惰性加载的 `SherpaVad`/`SherpaRecognizer` 与流式 `SherpaStreamingVad`/`SherpaStreamingRecognizer` 适配器，以及 `getAsrStatus`（模型/原生可用性）与 IPC `asr.status`。真实模型冒烟（本机 32.1s 中文音频）：状态 available、批式 VAD 6 段、流式 8s 识别出「今天我们来聊一聊本地语音转写」，加载+识别约 1.1s。

### ADR-044 跳过静音：Analyser RMS 检测 + 阈值/最短静音 + 时间轴连续

- **背景**：REQ-04-001 要求开启后压缩静音段、时间轴连续、无爆音/卡顿；关闭后恢复原时间轴。范围受 D-071 限制为本地/已下载音频。
- **决策**：在本地音频图 `…→ filters → AnalyserNode(fftSize=1024) → masterGain → destination` 上每 100ms 读取时域数据算 RMS(dBFS)；`shared/silence.ts#detectSilenceSkip` 纯函数负责累计/阈值/接近结尾不跳/用户 seek 重置；达到最短静音后向前快进（步长=min(累计静音, maxSkip=2s)），**静音持续时保留「仍静音」状态以连续压缩**（否则每跳一次要重新累计 1s，压缩率仅 1:1）；快进只改 `currentTime`，不改语速、不重载音频，进度照常落盘。
- **后果**：远程流无分析器、自动忽略（UI 提示）；设置项 `skipSilence`（默认关）、`skipSilenceThresholdDb`（-30/-38/-45）、`skipSilenceMinSec`（0.5/1/1.5/2s）。
- **验证**：`tests/silence.test.ts`（6 用例：dB 换算、累计触发、阈值边界、结尾不跳、seek 重置、默认参数）；`pnpm test:e2e:local` 用含 5s 静音的 WAV：开启后 2.6s 内位置 >4s（实际 ~4.8s），关闭并 seek 归零后 1.5s 内位置 <3.5s。
- **附带修复**：`sanitizeSettingsPatch` 白名单此前未包含 `eqPreset/eqBands/crossfadeSec/skipSilence/autoContinueNext`，导致这些 UI 修改被静默丢弃；已补齐并加回归测试。

### ADR-043 均衡器：本地音频图上的 5 段 peaking 均衡 + 预设/自定义

- **背景**：REQ-04-002 要求预设（人声增强/夜间/播客等）与自定义频段，切换立即生效、播放不中断、进度不重置；范围受 D-071 限制为本地/已下载音频。
- **决策**：在 ADR-042 的本地音频图（MediaElementSource → 5×BiquadFilter(peaking) → masterGain → destination）上实现；5 段固定 60/230/910/3600/14000 Hz、Q=1、增益 -12..+12 dB；预设 `flat/voice/night/podcast/custom` 定义在 `shared/equalizer.ts`（纯函数 `resolveEqBands` 校验/钳制/非法回退 flat）；切换时用 `setTargetAtTime(target, now, 0.02)` 平滑改增益，不重载音频；远程流无音频图，设置自动忽略（UI 文案说明）。
- **后果**：预设切换实时、进度不受影响；自定义频段存 `settings.eqBands`；非法预设回退平直并 console 警告（UI 仍显示回退后的取值）。
- **验证**：`tests/equalizer.test.ts`（6 用例：预设长度/差异、flat、custom 补齐钳制、非法回退、dB 换算、钳制）；`pnpm test:e2e:local` 在播放中切换 `eqPreset=voice` 后断言仍播放、进度前进、源类型不变，再恢复 flat。

### ADR-042 跳过静音/均衡器：仅本地/已下载音频启用 Web Audio

- **背景**：REQ-04-001/04-002 需要 Web Audio 分析/滤波。实测（`docs/19`）：远程 `http(s)` 音频若源未发 CORS，`MediaElementAudioSourceNode` 会被 taint（分析器全 0、输出静音）；带 CORS + `crossOrigin=anonymous` 可用、blob 可用、`shiyin-media://` 自定义协议可用、`captureStream()` 跨域不可用。
- **决策（产品负责人 2026-11-18 确认）**：**仅对本地/已下载音频启用**跳过静音与均衡器；远程流播放继续直连输出（不建 Web Audio 图），功能入口置灰并提示「下载后可启用」。不采用「远程代理/强制先下载」方案。
- **实现约束**：`<audio>` 一旦接入 MediaElementSource 便不能恢复直连，且远程媒体在图中会被静音。因此播放引擎需要**按源类型使用不同音频元素**（远程用普通元素、本地用接入音频图的元素），切换单集时选择对应元素并保持播放状态/事件一致；`shiyin-media://` 协议响应补 `Access-Control-Allow-Origin: *` 作为双保险。
- **后果**：功能范围受限但主流程零风险；需额外维护双元素播放状态同步与音频图生命周期（创建/旁路/销毁）。
- **验证计划**：双元素切换的 E2E（本地↔远程播放、seek、暂停、切集）；均衡器预设切换不重载/不重置进度；跳过静音在本地音频上时间轴连续；远程源功能置灰。
- **落地（2026-11-18，基础完成）**：PlayerProvider 改为双元素——`plainAudioRef`（远程直连）与 `processedAudioRef`（`shiyin-media://`/blob，接入 MediaElementSource → masterGain → destination）；事件统一绑定并按当前元素过滤；`PlayerStatus.sourceKind/audioGraph` 暴露状态；`shiyin-media` 协议显式返回 `Content-Type/Content-Length/Accept-Ranges/Access-Control-Allow-Origin`（修复本地音频 duration 异常）。
- **验证（已完成）**：`pnpm test:e2e`（远程直连：`sourceKind=remote`、无音频图）与 `pnpm test:e2e:local`（本地 20s WAV：`sourceKind=local`、`audioGraph=true`、时长 15–25s、seek/进度/媒体会话）均 PASS，已纳入 `pnpm run ci` 与 GitHub Actions。

### ADR-041 淡入淡出：基于 volume 渐变，不做音频重叠交叉渐变

- **背景**：REQ-04-004 要求切集/暂停/恢复时以设定时长渐变而非突断、无爆音；关闭后立即切换。
- **备选**：A. Web Audio（AudioContext + 增益节点）实现真正交叉渐变 → 需把 `<audio>` 接入 MediaElementSource，跨域/自定义协议下可能被静音或破坏播放（风险高）；B. 直接对 `HTMLAudioElement.volume` 分步渐变（本方案）。
- **决策**：B。`shared/fade.ts#buildFadePlan` 生成单调音量步骤（30ms 步进、最终值精确、非法输入钳制 0..1）；PlayerProvider 在播放时淡入、暂停时淡出后再暂停、切集时先淡出旧音频再加载新集（700ms 防抖）；`settings.crossfadeSec` 0/0.2/0.5/1/2s，默认 0（关闭，行为与之前一致）。
- **后果**：无 Web Audio 路由风险、实现简单、可单测；但**不是**两集音频重叠的交叉渐变（切换期间有短暂静音），文档如实说明；跳过静音/均衡器仍需 Web Audio 可行性验证，不在本 ADR 范围。
- **验证**：`tests/fade.test.ts`（5 用例：淡出/淡入单调、0 时长立即、非法钳制、间隔下限）；默认关闭下 E2E 播放/暂停行为不变（`pnpm test:e2e` 通过）。

### ADR-040 第三方笔记同步：接口/数据边界先行，暂不联网不存凭据

- **背景**：REQ-07-005 属实验批；产品负责人（2026-11-18）明确「先留好接口和结构，方便后续升级」。
- **决策**：定义 `NoteSyncProviderInfo`（云端/本地、是否需凭据、可用性/原因）、`NoteSyncPayload`（幂等键 `shiyin-note-<id>`、来源深链 `shiyin://episode/<id>?t=<sec>`、引用文本/标签/时间戳，**不含音频**）与 `NoteSyncExportResult`；`shared/note-sync.ts` 提供 provider 清单、payload 纯函数与递归凭据脱敏（token/secret/password/apiKey/authorization/cookie）；`main/notes/sync.ts` 的 `NoteSyncService` 当前只返回不可用结果，**不发起任何网络请求、不读写凭据**；IPC `noteSync.providers/export` 为后续升级预留稳定入口。
- **后果**：未来接入 Readwise/Notion 时补 provider 实现、系统凭据存储与 OAuth 流程即可；Obsidian 可走本地目录写入。当前 UI 不放置死按钮，避免误导。
- **验证**：`tests/note-sync.test.ts`（6 用例：provider 边界、payload 映射/幂等键/来源深链、来源缺失跳过、凭据脱敏、export 不发网络请求、未知 provider 失败）。

### ADR-039 长音频转写分块：Silero VAD + 0.3s padding + 句子级 cue 合并

- **背景**：REQ-06-001/06-002 需要把 30–120 分钟播客转成带时间戳的逐句字幕；整段送入 SenseVoice 会带来内存/延迟尖峰，且无句边界。
- **决策（POC2）**：用 Silero VAD 切出语音段（阈值 0.5、minSilence 0.6s、maxSpeech 20s），每段前后补 **0.3s** 音频（防止 VAD 起点晚于语音起始而丢音素）；每段单独识别，token 时间戳加段偏移；`shared/asr.ts#tokensToCues` 按标点（。！？；，、.）断句并按最大时长/字符数兜底，`mergeChunkCues` 合并重叠/去重并修正非重叠时间轴。
- **验证**：32.1s 中文合成音频 → VAD 6 段 → 10 句字幕，时间轴有序且在时长内；VAD 162ms + 识别 809ms（RTF 0.03，POC 合成语音）；padding 0.3s 相比 0.2s 明显减少句首丢字。详见 `docs/18`。
- **后果**：句子单元可直接复用现有字幕面板/高亮/导出；长音频可按段增量处理与进度上报；剩余风险为同音字/专名错误（POC 中「拾音→时音」「成带→承待」）与真实播客语速/重叠人声下的分段质量，需后续真实样本验证。

### ADR-038 本地转写技术选型：sherpa-onnx + SenseVoice（POC）

- **背景**：REQ-06-001 本地语音转写属实验批；产品负责人要求参考 DSH `@deepseek-ai/dsh-experimental-voice-input-bundle` 的本地语音实现。
- **参考项目结论**：该 bundle 使用 sherpa-onnx 原生模块（`sherpa-onnx.node` + onnxruntime DLL）+ SenseVoice ONNX 模型 + Silero VAD 检测，完全离线、无网络调用。
- **决策（POC 阶段）**：本项目采用 `sherpa-onnx-node@2.0.1` + SenseVoice `model.int8.onnx` + `tokens.txt`；离线识别输出 text/tokens/timestamps；模型暂不随安装包内置，通过 `SHIYIN_ASR_MODEL_DIR` 指向本地模型目录做验证。
- **验证**：`scripts/asr-poc.mjs` 实测 Windows SAPI 生成的 16kHz 单声道样本：英文 6.0s 音频 → 文本逐词正确；中文 11.5s → 除同音「拾/时」外准确；模型加载 1.0–1.1s、解码 0.2–0.37s、token 时间戳 15/44 个。详见 `docs/18`。
- **后续**：集成需解决长音频分块（VAD/切片）、renderer 解码（Web Audio → 16k 单声道 PCM）、字幕缓存与导入、模型分发（内置 vs 首次下载 vs 用户自备）与 CPU/内存预算；未决前不进入正式版本。

### ADR-037 智能续播：纯函数选择 + 可选开关 + 明确停止语义

- **背景**：REQ-03-007 要求「队列为空且开启自动续上同节目下一集时，播放结束自动续播并按发布时间顺序、不循环；无匹配时正常停止并提示」。此前实现无条件续播同节目较旧一集，会选到已听完/已归档单集，且无开关与提示。
- **决策**：`shared/auto-continue.ts#findAutoContinueEpisode` 纯函数：同节目、`!archived`、`progress.completed !== true`、`pubDate < 当前`，取发布时间最大者；不向新回绕、不跨节目、同 pubDate 不歧义。设置 `autoContinueNext`（默认开）控制是否启用；命中时 PlayerBar 显示「智能续播」标记；关闭或无候选时停止并 toast 提示。
- **后果**：自动续播不再是隐式行为，可关闭；已听内容不会被自动重播；「队列为空」与「无可续播」有明确用户提示。
- **验证**：`tests/auto-continue.test.ts`（5 用例）；`screenshots/03-settings.png`（开关与说明）。

### ADR-036 存储明细：以磁盘实际文件为准 + 逐项删除

- **背景**：REQ-05-007 要求「按节目分组占用、文件大小与总量一致、清理失败逐项报告」；旧实现只累加 `download.bytes` 记录值，不扫描磁盘，外部删除后数字不下降（KI-005）。
- **决策**：`main/download/storage.ts` 的 `buildStorageReport` 接收「下载记录 + 实际 stat 结果 + 目录文件列表」，按节目分组并输出 totals（存在文件之和=分组之和）、缺失数/记录字节、孤儿文件；`deleteStorageFiles` 以注入的 `unlink` 逐项删除：文件不存在→清记录标记 missing；抛错（占用/权限）→保留记录并报告；路径不在下载目录内→拒绝；目录不可访问时返回 `dirAccessible=false` 降级。
- **后果**：存储页显示「实际占用」，与记录值差异（外部删除/未落盘）可见；清理不再「全删」，失败不谎报成功；封面/字幕缓存仍在「清理痕迹」中单独管理（口径 Q-012 未纳入本页总量）。
- **验证**：`tests/storage-report.test.ts`（6 用例：分组求和与排序、缺失、孤儿过滤 .part/非音频、目录不可用、相对路径、删除 EBUSY 失败保留记录/ENOENT 清记录/目录外拒绝）；`screenshots/14-downloads.png`。

### ADR-035 客户端迁移：格式嗅探 + 逐项映射报告 + 复用 OPML 导入管线

- **背景**：REQ-02-006 要求识别 Pocket Casts / 小宇宙 / Apple / AntennaPod 的导出并逐项报告映射；其中前三者的公开导出实际都是 OPML，Apple Podcasts 无官方订阅导出格式。
- **决策**：`main/feed/migration.ts` 提供 `detectMigrationFormat`（OPML/JSON/未知）与 `parseMigrationFile`（OPML 或 JSON 数组/`podcasts` 包装 → 映射报告：订阅、跳过原因、未映射字段）；迁移结果通过 `buildMigrationOpml` 转回标准 OPML 并调用既有 `importOpml`，从而复用分组创建、去重与逐条失败报告，不新增第二套订阅写入路径；未知格式只返回报告，不写库。
- **后果**：迁移只保证「订阅 + 分组」映射（进度/笔记等字段依赖源格式，未承诺）；Apple Podcasts 用户会看到明确的不支持原因；报告在设置页对话框中展示。
- **验证**：`tests/migration.test.ts`（7 用例：OPML 嵌套/重复/缺 feed、Pocket Casts category、JSON 两种包装与缺 feed、未知格式、损坏 JSON、格式嗅探、OPML round-trip 与转义）。

### ADR-034 多目录聚合：并行检索 + 去重合并 + 单目录失败降级

- **背景**：REQ-01-002 要求同时查询多个公开目录并去重合并，单目录不可用时仍返回其它目录结果；当前 `ItunesCatalog.search` 的 auto 模式是「中国无结果再查美国」的串行回退，不是聚合且无来源标注。
- **决策**：`shared/catalog-merge.ts` 提供纯函数 `mergeCatalogResults`（feedUrl 优先去重、来源优先级保留首次出现、合并 `sources` 标注）；`ItunesCatalog.search` 在 auto 模式下用 `Promise.allSettled` 并行查询 `itunes-cn`/`itunes-us`，仅失败来源记入 `failedSources`（全部失败才抛错）；`CatalogPodcast`/`CatalogSearchResult` 增加可选 `sources`/`failedSources` 字段，卡片显示来源 chip。
- **后果**：中文优先展示但美国目录的独有结果也会并入；每个条目可能标注多个来源；为将来接入 Podcast Index 等第三目录保留同一合并路径（新增 provider 即可）。
- **验证**：`tests/catalog-merge.test.ts`（5 用例：顺序/去重合并来源/去重键/单目录可用/limit 与空）；`tests/itunes.test.ts` 新增 2 用例（美国目录网络失败仍返回中国结果并标注 failedSources；显式国家只查该目录）；`screenshots/02-discover.png`。

### ADR-033 系统媒体控制：纯函数元数据 + 渲染层 Media Session

- **背景**：REQ-03-014 要求系统媒体面板显示标题/封面/进度并可控制播放；Electron 无跨平台 SMTC API，Windows 上由 Chromium 的 Media Session 映射。此前元数据构造内联在 PlayerProvider，`playbackState` 未同步（SMTC 可能显示错误状态）。
- **决策**：`shared/media-session.ts` 提供 `buildMediaSessionMetadata`（单集→标题/作者/专辑/封面，封面回退节目封面）与 `mediaSessionPlaybackState`（none/paused/playing）；PlayerProvider 用纯函数设置 `metadata`、`playbackState`、`setPositionState`、`setActionHandler`；E2E 在真实播放/暂停时断言 `navigator.mediaSession.playbackState` 与标题。
- **后果**：元数据规则可单测；真实 SMTC 浮层/锁屏/耳机键仍需人工验收（KI-015），失败也不会阻塞播放。
- **验证**：`tests/media-session.test.ts`（4 用例）+ `pnpm test:e2e` 新增断言（playing 带标题、暂停 paused）。

### ADR-032 目录筛选：客户端安全过滤（未知字段不参与）

- **背景**：REQ-01-004 要求对搜索结果/分类列表按语言/地区/时长筛选；iTunes Search 返回 `country`，但 podcast 实体没有语言字段、没有单集时长字段（时长是单集级）。
- **备选**：A. 用 `country` 推断语言（不可靠）；B. 为缺失字段直接过滤掉该条目（违反异常 B「不静默丢弃」）；C. 只对持有字段的条目过滤、未知条目保留并计数（本方案）。
- **决策**：C。`shared/catalog-filter.ts` 的 `applyCatalogFilters` 返回 `{items, filtered, untouched}`；地区按 `country` 归一化（cn/us/other/unknown），unknown 保留；语言/时长条件不生效但保留数据模型与说明文案；UI 显示「已按本地条件过滤」，0 结果显示空态 + 清除筛选。
- **后果**：语言/时长筛选当前不会真正收敛结果（目录数据限制，已在面板与文档说明）；地区筛选真实可用；后续接入多目录/带语言字段的源时组件可复用。
- **验证**：`tests/catalog-filter.test.ts`（5 用例：无筛选、归一化/多选、unknown 保留、语言时长不丢弃、0 结果）；`screenshots/31-discover-filter.png`。

### ADR-031 抓取条件请求与失败退避

- **背景**：REQ-02-007 要求到期抓取时先带 ETag/Last-Modified（未变化跳过解析），以及失败按退避延长下次尝试（KI-009：此前失败后每分钟重试）。
- **决策**：`lib/http` 的 `fetchResource` 增加 `ifNoneMatch`/`ifModifiedSince` 并识别 304；`FeedConditionalCache` 把每个 feed 的验证器持久化到 `<userData>/data/feed-cache.json`（可重建、损坏自动重建）；`FeedService.refreshOne` 走 `loadFeedConditional`，304 时只更新 `lastFetchedAt` 并清零失败计数、不解析不插入；失败时 `recordFailure` 记录最后一次尝试时间，`refreshStale` 对 `failureCount ≥3` 的节目按 `10min × failureCount`（上限 60min）跳过。
- **后果**：未变化 feed 不再重复解析，网络流量下降；失败不再每分钟重试；`lastFetchedAt` 语义变为「最后一次尝试时间」（失败也更新），界面「最近更新」会显示尝试时间——已在文档注明。
- **验证**：`tests/feed-conditional.test.ts`（真实 HTTP：304 后单集数不变、带 If-None-Match；连续 3 次失败后 30min 内不重试、超时后重试）。

### ADR-030 离线封面缓存：独立缓存层 + 自定义协议读取

- **背景**：REQ-05-011 要求离线元数据可用；元数据已在 `library.json`，但封面仅依赖 Chromium HTTP 缓存（不可控、断网可能缺失、无法统计/清理）。
- **备选**：A. 依赖 Chromium 磁盘缓存（现状，不可控）；B. 主进程独立缓存目录 + 自定义协议（本方案）；C. 把封面 base64 写入 library.json（库膨胀）。
- **决策**：B。`CoverCache` 下载远程封面到 `<userData>/data/covers/<sha1>.<ext>`（仅 image/jpeg|png|webp|gif、单张 ≤5MB、`.tmp`+rename 原子写），并返回 `shiyin-media://cover/<file>`；协议 handler 新增 `cover` 分支（仅允许缓存目录内的 basename，防目录穿越）。目录超过 200MB 时按 mtime 从旧到新淘汰；缓存作为「可重建」类别纳入痕迹清理。渲染层 `CoverImage` 首次解析走 IPC，失败回退远程 URL/首字母占位。
- **后果**：封面在首次在线显示后离线可用；缓存不进入 `library.json`；清理痕迹可删除；Chromium 自身缓存仍存在（`cache` 类别单独清理）。
- **验证**：`tests/cover-cache.test.ts`（真实 HTTP：下载/缓存命中不重发/非图片拒绝/容量淘汰/clear 统计）；运行验证见 `docs/09`（seed 启动后 6 张封面入缓存）。

### ADR-029 分类数量估算：50 条采样 + 6h 缓存 + 单点失败降级

- **背景**：REQ-01-003 要求分类卡片标注节目数；但 iTunes Search API 的 `resultCount` 只表示「本次返回条数（受 limit 限制）」，没有真实总量；且 16 个分类逐一出请求会造成慢与限流。
- **备选**：A. 每分类 limit=1 读 resultCount（永远 1，错误）；B. 每分类 limit=50 采样，达到上限显示「≥50」（本方案）；C. 维护本地分类计数缓存文件（更新策略复杂）。
- **决策**：B。`ItunesCatalog.genreCounts` 并发 4 逐分类请求（limit=50），读取 `resultCount` 作为估算；结果整体缓存 6h；单个分类失败该项为 `null`（UI 显示「数量未知」），不让整页失败；UI 注明「目录侧估算」。
- **后果**：数量是估算值，可能小于真实总量（尤其大型分类）；搜索地区切换会重新估算；分类失败时展示可重试错误态与搜索/粘贴备用入口（AC-2）。
- **验证**：`tests/itunes.test.ts`（genreCounts：16 分类、缓存命中不重发、6h 过期重取、单分类失败为 null 其它正常）；`screenshots/30-discover-genres.png`。

### ADR-028 播放跟随高亮：二分查找当前句 + 用户滚动优先

- **背景**：REQ-06-003 要求「播放推进时高亮当前句并自动滚动；用户手动滚动后暂停自动跟随，点击『回到当前』才恢复」。现有字幕已带起止时间，无需等实验性转写。
- **备选**：A. 逐帧比较所有句子（O(n) 每 250ms，长字幕浪费）；B. 二分查找 `start<=pos<end`（本方案）；C. 用 `requestAnimationFrame` 同步（无必要）。
- **决策**：B。`shared/transcript.ts#findActiveCueIndex` 二分查找，间隙返回 -1 避免误高亮；面板用 `data-cue-index` + `offsetTop` 居中滚动；`onWheel`/`onTouchMove` 视为手动滚动 → `autoFollow=false` 并显示「回到当前」；点击句子/回到当前恢复跟随。
- **后果**：只在面板打开且当前集匹配时高亮；不改变字幕解析与导出；无播放时不高亮（截图通过 `?cue=` 注入位置）。
- **验证**：`tests/transcript.test.ts` 新增 4 用例（命中/间隙/非法值/1000 句二分）；`screenshots/29-transcript-follow.png`。

### ADR-027 自动更新：评估后推迟，v0.2.0 维持手动更新

- **背景**：G8 剩余项包含「自动更新机制」。electron-updater 是 Electron 生态的常规方案，但引入它会带来新的分发与信任要求。
- **评估**：A. electron-updater + GitHub Releases / 静态文件源：需要**代码签名**（否则 SmartScreen/杀软拦截更新包）、稳定的更新源与版本清单、失败回滚策略；B. 自建更新检查（HTTP 拉取版本清单 + 手动下载）：可实现，但「检查更新」本身是网络请求，与「本地优先、无遥测」承诺冲突，需默认关闭或显式触发；C. 维持手动更新（本决策）。
- **决策**：v0.2.0 维持手动更新（发布说明提供新安装包与校验值）。自动更新推迟到：①Q-019 完成代码签名决策；②确定更新源（GitHub Releases 或内测分发）；③定义隐私默认值（默认不联网检查，或仅手动触发）。
- **后果**：用户需手动下载新版本；不引入后台网络请求；G8 的「自动更新」项保持未完成状态（KI-021 记录）。
- **验证**：本轮无代码改动（仅评估文档）；发布说明 `docs/14-发布说明-v0.2.0.md` 记录手动更新流程。

### ADR-026 分享卡片：SVG 纯字符串生成，不做截图合成

- **背景**：REQ-07-008 要求把金句/摘录做成含引用文本与出处的图片卡，且不包含未授权音频内容。
- **备选**：A. 用 Chromium/Canvas 截图合成 PNG（依赖 DOM、字体与渲染稳定性，测试困难）；B. 纯函数生成 SVG 文本（本方案）；C. 引入图像库（体积/许可成本）。
- **决策**：B。`shared/share-card.ts` 提供 `buildShareCardSvg`（1080×1080、深/浅主题、强调色、按字宽折行最多 6 行、XML 转义）与 data URI；主进程用 `notes.exportCard` 保存为 `.svg`（原子写）。卡片只渲染用户笔记文本、节目/单集名、时间戳与标签，不含音频或波形，符合授权边界。
- **后果**：输出为矢量 SVG（聊天软件/浏览器可直接打开），未提供 PNG 位图；卡片不含字幕截图/波形（KI-033 已记录）；字体依赖查看端系统字体。
- **验证**：`tests/share-card.test.ts`（6 用例：文本/出处/时间戳/标签、主题配色、XML 转义、长文本折行与截断、来源缺失回退、data URI 可解析）。

### ADR-025 收听统计：纯函数聚合 + 本地时区口径

- **背景**：REQ-14-001 要求总时长、连续天数、常听时段、年度回顾，且「跨时区/跨日边界计算符合口径、清理历史后不产生矛盾、不上传」。
- **备选**：A. 后台增量累计（需持久化额外计数，清理历史后易矛盾）；B. 每次从历史 + 单集实时聚合（本方案）；C. 引入图表库（增加依赖与体积）。
- **决策**：B。`shared/listening-stats.ts` 纯函数 `computeListeningDashboard`：总时长=历史 `listenedSec` 之和；连续天数=有收听的连续自然日（今天没听从昨天起算）；时段=本地时间 0–23；月度=最近 12 个自然月；年度=当前自然年。UI 用 CSS 柱状/进度条渲染，不引入图表依赖。演示数据由 `store.seedHistoryEntries` 写入（仅 seed 路径）。
- **后果**：清理历史后统计立即同步减少（不出现矛盾）；历史时间戳按**当前**机器时区归属，跨时区/夏令时变化会影响历史时段/日界（KI-032 已记录）；年度回顾为简单汇总卡，非分享图片。
- **验证**：`tests/listening-stats.test.ts`（7 用例：聚合/时段/12 个月/年度/Top5/来源不可用降级/空历史/连续天数与格式化边界）。

### ADR-024 引用笔记：复用 Note 的可选引用字段（不升 schema）

- **背景**：REQ-07-002 要求「在逐字稿里划句，保留上下文与时间，可回跳；媒体更新导致定位失效时标注引用已失效并保留原文」。
- **备选**：A. 新增 `segments` 表与独立高亮实体（依赖逐句时间戳稳定 ID，成本高）；B. 在既有 `Note` 上增加可选 `quoteText/quoteStartSec/quoteEndSec`，用时间范围表达高亮（本方案）；C. 保存整段逐字稿快照（数据膨胀）。
- **决策**：B。逐字稿面板提供「选择片段」模式，勾选若干句后以 `positionSec=首句起点` 创建「摘录」笔记，引用原文与起止秒一并保存；笔记视图/导出以 blockquote 呈现。失效检测为启发式：`quoteEndSec > episode.durationSec + 5` 时显示「引用可能已失效」但保留原文。可选字段为增量，schema 维持 v5。
- **后果**：逐字稿更新但单集时长不变时无法自动识别失效（KI-031 已记录）；不依赖逐句稳定 ID，因此不要求转写能力。
- **验证**：`tests/notes.test.ts`（引用字段持久化）与 `tests/notes-format.test.ts`（Markdown 引用块与范围）+ 逐字稿选择模式截图（18-transcript.png 更新）。

### ADR-023 时间戳笔记：独立于单集的 Note 实体 + schema v5

- **背景**：REQ-07-001 要求「在某秒写笔记，点笔记回到那一秒」，且「删除单集后笔记保留并标注来源不可用」。
- **备选**：A. 笔记挂在 Episode 上（删除单集即丢笔记，违反 AC）；B. 独立 `notes[]` 集合，以 `episodeId` 弱引用（本方案）；C. 单独 notes.json（多一个文件与迁移路径）。
- **决策**：B。schema v5 新增 `notes: Note[]`（`id/episodeId/podcastId/positionSec/text/tags/createdAt/updatedAt`），笔记不随单集级联删除；`removePodcast`/`pruneOrphanEpisodes` 保留「有笔记的单集」以免引用悬空（来源不可用仅在单集已不存在时出现）。UI 通过全局事件打开笔记弹窗（播放条/单集菜单），笔记视图按单集分组并支持正文搜索、标签筛选与 Markdown 导出（front-matter + `#t=<秒>` 链接）。
- **后果**：`library.json` 增加 notes 字段；笔记数量上限宽松（5000 字/条、8 标签）；全库导出在无网络下可用；第三方同步（07-005）不在本轮。
- **验证**：`tests/notes.test.ts`（CRUD/归一化/取消订阅保留/v4→v5 迁移）、`tests/notes-format.test.ts`（单集/全库 Markdown、front-matter 转义、来源不可用）。

### ADR-022 Podcasting 2.0 能力过滤：标志位读取而非重解析

- **背景**：REQ-01-010 要求按「有章节 / 有转录 / 有 funding」过滤节目，且非法标签按不具备处理、不导致整页失败。
- **备选**：A. 过滤时重新抓取/解析 feed 判断（网络与性能不可接受）；B. 读取 RSS 解析阶段已写入的 `podcasting2` 标志与单集字段（本方案）；C. 只按单集字段判断（会漏掉仅声明 funding 的节目）。
- **决策**：B。`shared/library-filter.ts` 纯函数：`chapters`/`transcripts` = 节目级标记 OR 任一单集带对应 URL；`funding` = 节目级标记；非法/缺失字段按不具备处理。UI 过滤在渲染层对已加载快照计算，不发起额外网络请求。
- **后果**：解析层需保证非法 `podcast:chapters`/`podcast:transcript`/`podcast:funding` 不抛错（已由 RSS 解析容错保证）；旧库缺失 `podcasting2` 时降级为不具备。
- **验证**：`tests/library-filter.test.ts`（5 用例：节目级/单集级来源、跨节目不误计、四种过滤结果、字段缺失降级）。

### ADR-021 下载计划：纯函数求值 + 主进程电源状态 + pump 门禁

- **背景**：REQ-05-009 要求「仅在指定时段/充电时下载」，且「系统电源状态不可读时按不满足条件处理并提示原因」。
- **备选**：A. 在 UI 层判断后禁止入队（用户看不到任务排队状态，体验割裂）；B. 下载器 `pump` 门禁 + 任务保持 `queued`（本方案）；C. 独立调度进程（过重）。
- **决策**：B。`shared/` 之外新增 `main/download/schedule.ts` 纯函数（窗口跨午夜、`start===end` 视为全天、电源不可读按不满足）；主进程把设置 + `powerMonitor.isOnBatteryPower()` 组合成 `scheduleGuard` 注入 `DownloadManager`。
- **触发**：设置变更（`onSettingsChanged`）、`powerMonitor` 的 `on-ac`/`on-battery` 事件、每 30s 定时器（仅当有排队任务）；`pumpNow()` 重新求值并尝试启动。
- **后果**：计划不满足时任务保持 `queued` 并计入 pending；`download.status()` 返回 `schedule: {enabled, allowed, reason}` 供下载页显示原因；不提供「临时忽略计划」入口（如需 v0.3 加）。
- **验证**：`tests/download-schedule.test.ts`（9 用例：跨午夜窗口、越界小时归一化、未启用放行、窗口外/电池/未知电源阻止、真实 HTTP 门禁集成：窗口外不外发请求、放开后完成）。

### ADR-020 下载暂停/恢复：中止写入但保留 `.part`

- **背景**：REQ-05-004 要求「暂停后所有任务停止写入并可恢复，恢复后不重复下载已完成部分」。
- **备选**：A. 暂停时删除 `.part` 并恢复时重下（浪费流量）；B. 中止 fetch 但保留 `.part`，恢复时以现有字节做 Range 续传（本方案）；C. 客户端限速读取（实现复杂且依赖服务端支持）。
- **决策**：B。`DownloadManager.pauseAll()` 中止所有进行中任务的 AbortController；`run()` 捕获中止时若处于暂停态，把任务放入 `pausedQueue` 并把单集状态置为 `paused`（`.part` 保留）；`resumeAll()` 将暂停任务重新排队并调用 `pump()`，下载时已有 `.part` 会自动带 `Range: bytes=<n>-`。并发上限仍由 `pump()` 严格保证。单任务带宽限速未实现。
- **后果**：新增 `DownloadState.paused`；下载页与单集行需要处理该状态；暂停期间服务端可能继续向已关闭连接写少量数据，因此「是否停止」以客户端 `.part` 大小为准（测试已按此断言）。
- **验证**：`tests/download-pause.test.ts`（真实 HTTP + 文件系统；并发 ≤ 设置、暂停后 `.part` 不增长、恢复 Range 续传且内容完整、暂停期间排队任务恢复后全部完成）。

### ADR-019 CI 门禁：GitHub Actions + 本地镜像脚本

- **背景**：G5 要求可重复的门禁与评审记录；此前只有本地 `pnpm run check`（KI-027）。
- **决策**：新增 `.github/workflows/ci.yml`（Windows runner）：pnpm 12.3.4 + Node 24 + `pnpm install --frozen-lockfile` → `pnpm run check` → `pnpm test:e2e` → `pnpm test:crash` → `pnpm screenshot` 并上传截图产物。同时提供 `pnpm run ci`（`scripts/ci.mjs`）在本机复刻同一顺序，作为提交前门禁。
- **后果**：CI 尚未在云端实际运行（本仓库无远端 CI 执行记录），因此 G5 仍为「部分通过」——工作流已配置、本地镜像实测通过；独立评审记录仍缺。Electron GUI 在 Windows runner 上可运行（E2E 依赖真实窗口），若云端受限可退化为 `pnpm run check`。
- **验证**：本地 `pnpm run ci` 实测：Gate（25 文件 / 191 通过 + 4 网络跳过）→ 播放 E2E PASS → 崩溃恢复 E2E PASS，全流程 13.6s。

### ADR-018 搜索联想：本地计算 + 显式提交

- **背景**：REQ-01-009 要求「拼写错误仍能命中」并给出输入联想，且「联想请求失败不得阻塞手动提交搜索」。
- **备选**：A. 每次按键请求目录/第三方 suggestions API（网络依赖、可能阻塞、限流）；B. 完全本地联想 + 编辑距离纠错（本方案）；C. 不做联想。
- **决策**：B。联想数据 = 近期搜索（localStorage，10 条）+ 本地库节目名 + 内置分类词；按「前缀 → 包含 → 编辑距离」优先级去重排序；编辑距离阈值随词长放宽（≤2 字不纠错、3–4 字 1、5–8 字 2、更长 3）；联想在渲染进程同步计算，搜索仍只在用户提交时发起。目录搜索结果为零时，若本地有纠错候选则展示「你是不是想搜」。
- **后果**：目录侧的拼写容错受限于 iTunes API（只覆盖本地库/分类词能纠正的词），已在 KI-030 记录；近期搜索只存本机、可清空。
- **验证**：`tests/search-suggest.test.ts`（12 用例：编辑距离/阈值、缺字母/多字母/错字母纠错、前缀优先、空输入、去重限量、大小写、历史持久化）。

### ADR-017 痕迹清理：分类扫描 + 下载清单防误删

- **背景**：REQ-12-004 要求清理播放历史、缓存、临时文件与取消订阅残留，且不能误删用户文件、失败要报告。下载目录可由用户改成任意路径，直接扫描「不在库中的文件」并删除是危险的。
- **备选**：A. 全目录扫描删除未引用文件（会误删用户文件）；B. 维护「本应用创建的文件清单」，只清理清单中的孤儿（本方案）；C. 只清 `.part` 与缓存（能力不足）。
- **决策**：B + C 组合。`DownloadManifest`（`<userData>/data/download-manifest.json`）在下载完成时登记、删除文件时同步移除；启动时对账清理缺失记录。清理对话框 5 类：`history`（正式）/`cache`（可重建）/`tempFiles`（`.part` + 清单孤儿）/`transcripts`（可重建）/`orphanEpisodes`（正式，仅无进度/未收藏/未归档）。默认勾选可重建项，逐项报告失败。
- **后果**：老版本安装没有清单，因此旧孤儿文件不会被自动清理（只能清 `.part` 与新清单孤儿），安全优先；`cache` 是按 Chromium 缓存整体清理。
- **验证**：`tests/traces.test.ts`（6 用例：清单记录/移除/对账/孤儿判定、5 类扫描、选择性清理、残留单集保留有状态项）。

### ADR-016 本地音频导入：复制入库 + 固定聚合节目 + 启动缺失检测

- **背景**：REQ-05-010 要求把本地 mp3/m4a 当单集入队，支持标题/封面，且文件被外部移动/删除时标记「文件缺失」而不是静默消失。
- **备选**：A. 直接引用用户原路径（原文件被移动即失效，且用户清理桌面会误删）；B. 复制到下载目录 `Imported/` 后引用副本（本方案）；C. 每次导入时让用户选择目录并登记（多一步操作，仍需处理移动）。
- **决策**：B。复制文件到 `<downloadDir>/Imported/<原名>`（重名自动加序号），以固定 ID `pod_local_import` 的「本地导入」节目承载单集，复用既有播放/进度/下载文件校验链路。启动时对 `isLocalImport` 且 `state=done` 的单集检查文件存在性，缺失则置 `state=error` + `error='文件缺失'`（单集保留）。
- **后果**：导入会占用双份磁盘空间（弹窗已提示）；时长在首次播放前为 0（播放器加载后回填）；本地导入节目不参与刷新/自动下载；删除/取消订阅语义沿用现有「保留孤儿单集」规则。
- **验证**：`tests/local-import.test.ts`（7 用例：扩展名/标题、describe 过滤、复制与去重、非法输入、缺失检测与标记）。

### ADR-015 字幕/逐字稿：统一 Cue 模型 + 独立缓存目录

- **背景**：REQ-06-004/006 要求「点文字跳转」与「字幕导入导出」，字幕可能来自发布者 `podcast:transcript`，也可能由用户本地导入；音频可能是任意时长。
- **备选**：A. 把字幕写入 `library.json`（schema 频繁变更、数据文件膨胀）；B. 独立缓存目录 + 统一 Cue 模型（本方案）；C. 每次打开都重新抓取（离线不可用、慢）。
- **决策**：B。`shared/transcript.ts` 负责「解析/格式化」纯函数；主进程 `TranscriptService` 负责抓取、缓存（`<userData>/data/transcripts/<episodeId>.json`）与导入导出。
- **重要约束**：缓存**不能**放在 `<userData>/cache/`——Windows 下该路径与 Chromium 的 `Cache` 同名目录冲突，浏览器进程会管理/清空它（第十轮实测踩坑并修正）。
- **后果**：schema 不变；「清理痕迹」会清空字幕缓存；导入的字幕覆盖网络字幕；字幕不参与搜索索引（v0.3 可扩展）。
- **验证**：`tests/transcript.test.ts`（9 用例：SRT/VTT/JSON 解析、时间戳、导出 round-trip、格式猜测）；`screenshots/18-transcript.png`；真实抓取路径由网络冒烟与手动导入覆盖。

### ADR-014 下载保留策略：纯函数选择 + 主进程执行

- **背景**：REQ-05-006 要求「听完删除 / 保留最近 N 集 / 总空间上限」，且不能误删正在播放的音频。
- **备选**：A. 在下载器内部做淘汰（与文件系统 I/O 耦合、难测）；B. 独立纯函数 `selectRetentionEvictions` 决定淘汰集合，主进程调用 `DownloadManager.remove` 执行（本方案）。
- **决策**：B。策略在 `retention.ts` 中计算：每节目按发布时间保留最近 N 集；总空间超限时按「最久未听 → 最旧发布」淘汰；`protectedIds`（正在播放的单集）永不删除；设置值为 0 表示不限制。
- **触发点**：下载完成、设置变更、应用启动；「听完删除」在 `progressSave` 完成判定后立即执行。
- **后果**：策略可单测（5 个用例覆盖叠加、保护、MB→字节换算）；淘汰会触发快照广播，下载页实时更新；不提供「按节目白名单保护」（v0.3 可选）。

### ADR-013 手动播放列表：有序单集列表 + 可分享导出

- **背景**：REQ-02-011 要求「跨节目混排、自定义顺序、可分享」，与智能列表的规则求值语义不同。
- **备选**：A. 单独建 `ManualPlaylist` 集合（两种实体、两套 API 与迁移）；B. 统一 `Playlist` 实体用 `kind` 区分，`rules`/`episodeIds` 按类型存一端（本方案）；C. 手动列表也建模成特殊规则（表达不了任意顺序）。
- **决策**：B。手动列表保存有序 `episodeIds`（去重、忽略不存在的单集），支持拖拽排序与移出；「可分享」= 导出 M3U（已下载单集写本地路径，可离线导入其他播放器）+ 复制 Markdown 分享文本。
- **后果**：schema v4 迁移；`EpisodeRow` 增加「加入播放列表」子菜单；M3U 是单向导出（不解析导入）；播放列表与队列相互独立（加入队列需显式操作）。
- **验证**：`tests/playlists.test.ts`（手动 CRUD/排序/移出/v3→v4 迁移）、`tests/m3u.test.ts`（M3U 与分享文本格式）；`screenshots/13-manual-playlist.png`。

### ADR-012 智能播放列表：只存规则、实时求值

- **背景**：REQ-02-010 要求「规则组合：时长 <30 分、未听、最近 7 天、来自指定分组」等自动聚合，且规则会随订阅/进度变化。
- **备选**：A. 保存「匹配结果快照」（规则变化/进度变化后需要全量重算并写库，容易过期）；B. 只存规则，界面渲染时用同一纯函数对当前快照求值（本方案）；C. 定时后台任务维护列表（引入调度复杂度）。
- **决策**：B。规则结构 `PlaylistRules` 存库（schema v3），求值在 `shared/playlist.ts` 完成，主进程与渲染进程共享同一实现；主进程只做规则归一化（夹紧数值、枚举白名单、去重）。
- **后果**：播放列表永远是「实时正确」的；规则字段扩展需要同时改 contracts + 求值函数 + 编辑器 + 单测；不做「手动增删项」的混合列表（如需，v0.3 引入 manual 类型）。
- **验证**：`tests/playlist.test.ts` 9 个用例覆盖每条规则、AND 组合、排序与 limit；`tests/playlists.test.ts` 5 个用例覆盖 CRUD、规则归一化与 v2→v3 迁移。

### ADR-011 数据模式 v2：分组模型与迁移

- **背景**：REQ-02-002 需要多级分组与折叠，REQ-02-003 需要多标签；v1 数据只有扁平 `Podcast.tags`，无分组概念。
- **备选**：A. 用 `tags` 模拟分组（无法表达层级、删除语义混乱）；B. 新增 `Folder` 实体 + `Podcast.folderId`，一个节目最多属于一个分组（本方案）；C. 多对多「节目-分组」关联表（表达力强但 UI 复杂、用户认知成本高）。
- **决策**：B。分组最多 5 级；删除分组时子分组与节目上移到父级（根级删除则变未分组），绝不连带删除订阅；标签保持多对多（单节目 20 个上限）。
- **迁移**：schema v1 → v2 自动迁移 + 备份 + 立即落盘；未知更高版本拒绝启动。
- **后果**：OPML 导入导出保留分组层级（嵌套 outline，用 `/` 连接路径）；`Snapshot` 增加 `folders[]`；手动拖拽排序（分组内节目重排、节目拖到分组、分组重排）已实现（KI-010 关闭），拖拽只改排序/归属字段，不删除数据。
- **验证**：`tests/folders.test.ts` 10 个用例（CRUD、深度/成环拒绝、删除上移、v1→v2 迁移、悬空引用修正、标签归一化）；`tests/opml.test.ts` 嵌套分组往返；集成测试覆盖 OPML 分组导入。

### ADR-010 迷你播放器：主窗口独占音频 + 跨窗口状态广播

- **背景**：REQ-03-015 需要桌面小窗常驻且不占主界面，而音频播放必须只有一个事实来源，否则会出现双声道/进度双写。
- **备选**：A. 迷你窗口复制一份 `<audio>` 并同步播放（容易漂移、双请求、进度双写）；B. 迷你窗口只做「遥控器」，主窗口独占音频并广播状态（本方案）；C. 主进程用原生音频（需重写播放器与编解码，成本高）。
- **决策**：B。主窗口播放器每 700ms 通过 `player:publish` 上报 `PlayerBroadcast`，主进程缓存并推给迷你窗口（`player:push`）；迷你窗口命令经 `mini:command` 由主进程转成 `command` 事件交给主窗口执行；`seek-to` 携带秒数。
- **后果**：迷你窗口无需 Library 快照即可渲染（拿到的是窄接口状态）；新增命令必须同时改 `PlayerCommand`、主进程白名单与主窗口 switch；窗口可见性不持久化（重启不自动弹出）。
- **验证**：`shared/broadcast.ts` 纯函数 4 个单测；`screenshots/09-mini.png` 为真实 Electron 迷你窗口截图（注入演示播放状态）。

### ADR-009 测试策略：单元 + 真实 HTTP 集成 + 截图冒烟

- **背景**：无浏览器 E2E 框架；需要可复现证据且能覆盖下载/续传这种真实 I/O 行为。
- **决策**：
  1. 纯逻辑单元测试（解析/ID/存储/OPML/i18n/统计）；
  2. 集成测试在本机起 HTTP 服务，覆盖「订阅→刷新→下载→断点续传→失败重试」；
  3. UI 用 `scripts/screenshot.mjs` 启动真实 Electron 并截图（隔离数据目录 + 种子数据），人工检查视觉与布局；
  4. 全量门禁命令 `pnpm run check`（typecheck + test + build）。
- **后果**：不引入 Playwright 等重依赖；交互级自动化（点击流）在 v0.2.0 评估补充（已知缺口，见 `docs/09`）。

---

## 9 非功能目标（暂定值，待产品负责人批准，见 Q-010）

| 指标 | 暂定目标 | 当前状态 |
|---|---|---|
| 冷启动到窗口可显示 | ≤ 3s（本机 SSD） | **已实测**：3 次采样 spawn→window-ready 中位数 387ms（main 入口→ready 293ms），见 `docs/09` §7 |
| 目录搜索响应（国内网络） | p95 ≤ 2s | 未实测 |
| 本地库操作（写一次快照） | ≤ 50ms（≤2000 集） | 未实测 |
| 内存占用（空库/常规使用） | ≤ 350MB / ≤ 500MB | 未实测 |
| 下载并发 | 默认 2，可调 1–6 | 已实现 |
| 数据安全 | 任何中断不产生半截正式文件；解析失败保留现场 | 已实现（有测试） |
| 可访问性 | 键盘可完成播放/暂停/切集/搜索聚焦 | 已实现（部分） |

以上数值为**待批准目标**；「已实测」项为真实测量结果，其余仍为待验证目标（G7 前需补齐或经批准调整）。

---

## 10 技术债与后续动作

| 编号 | 内容 | 触发/计划 |
|---|---|---|
| TD-001 | 快照全量广播；库规模大时改增量 | 单库 > 2 万集或推送 > 50ms |
| TD-002 | JSON 存储迁移 SQLite | 见 ADR-005 触发条件 |
| TD-003 | 分类浏览为关键词近似；接入真实分类榜单 | v0.2.0（REQ-01-003） |
| TD-004 | 下载目录变更不迁移旧文件 | v0.2.0（REQ-05-008 完善） |
| TD-005 | 无交互级 E2E（点击流） | v0.2.0 评估 Playwright |
| TD-006 | 打包/签名未开始（electron-builder 未安装） | 发布阶段 G8（Q-019） |
| TD-007 | 转写/笔记/导出执行器模块尚未建（对应 Q-021） | v0.2.0+，规划 `main/transcribe`、`main/notes`、`main/export` |
| TD-008 | 托盘/通知/无边框窗口仅 Windows 实测 | 跨平台版本前补验 |

---

## 11 变更记录

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-11-18 | v1.45 | 新增 ADR-054（语音增强：轻量 DSP 高通+压缩，非 AI 降噪）与 `shared/voice-enhance` |
| 2026-11-18 | v1.44 | 新增 ADR-053（自动章节：字幕停顿/长度启发式）与 `shared/chapters`、`main/chapter-service` |
| 2026-11-18 | v1.43 | 新增 ADR-052（窗口位置记忆：独立 JSON + 可见性校验，高 DPI 交给 Chromium）与 `shared/window-state` |
| 2026-11-18 | v1.42 | 新增 ADR-051（按嘉宾/人名搜节目：目录单集索引聚合）与 `shared/catalog-people` |
| 2026-11-18 | v1.41 | 新增 ADR-050（音频片段导出：渲染层切片 + WAV 编码，仅本地音频）与 `shared/wav` |
| 2026-11-18 | v1.40 | 新增 ADR-049（下载限速：全局令牌桶，所有并发任务共享）与 `main/download/speed-limit` |
| 2026-11-18 | v1.39 | 新增 ADR-048（全文搜索：内存扫描 + 字幕缓存上限）与 `shared/search`、`main/search-service` |
| 2026-11-18 | v1.38 | 新增 ADR-047（原生转写运行时 extraResources 打包，不含模型）与 `prepare-sherpa-resources`/`dist-asr-selftest` |
| 2026-11-18 | v1.37 | 新增 ADR-046（语音模型首次使用下载 + SHA256 校验 + 原子落盘）与 `main/transcribe/model-download` |
| 2026-11-18 | v1.36 | 新增 ADR-045（本地转写流水线：渲染层解码 → 分块 PCM → 主进程 VAD+识别 → 字幕缓存）与 `main/transcribe/service`、`shared/asr` |
| 2026-11-18 | v1.35 | 新增 ADR-044（跳过静音：Analyser RMS + 阈值/最短静音 + 时间轴连续）与 `shared/silence`；设置白名单回归修复 |
| 2026-11-18 | v1.34 | 新增 ADR-043（均衡器：本地音频图 5 段 peaking + 预设/自定义）与 `shared/equalizer` |
| 2026-11-18 | v1.33 | 新增 ADR-042（跳过静音/均衡器：仅本地/已下载音频启用 Web Audio）与 `scripts/webaudio-probe.cjs`、`docs/19` |
| 2026-11-18 | v1.32 | 新增 ADR-041（淡入淡出：基于 volume 渐变，不做音频重叠交叉渐变）与 `shared/fade` |
| 2026-11-18 | v1.31 | 新增 ADR-040（第三方笔记同步：接口/数据边界先行，暂不联网不存凭据）与 `shared/note-sync`、`main/notes/sync` |
| 2026-11-18 | v1.30 | 新增 ADR-039（长音频转写分块：Silero VAD + padding + 句子 cue 合并）与 `shared/asr` |
| 2026-11-18 | v1.29 | 新增 ADR-038（本地转写：sherpa-onnx + SenseVoice POC）与 `scripts/asr-poc.mjs` |
| 2026-11-18 | v1.28 | 新增 ADR-037（智能续播：纯函数选择 + 可选开关 + 明确停止语义）与 `shared/auto-continue` |
| 2026-11-18 | v1.27 | 新增 ADR-036（存储明细：以磁盘实际文件为准 + 逐项删除）与 `main/download/storage` |
| 2026-11-18 | v1.26 | 新增 ADR-035（客户端迁移：格式嗅探 + 逐项映射报告 + 复用 OPML 导入管线）与 `main/feed/migration` |
| 2026-11-18 | v1.25 | 新增 ADR-034（多目录聚合：并行检索 + 去重合并 + 单目录失败降级）与 `shared/catalog-merge` |
| 2026-11-18 | v1.24 | 新增 ADR-033（系统媒体控制：纯函数元数据 + Media Session playbackState）与 `shared/media-session` |
| 2026-11-18 | v1.23 | 新增 ADR-032（目录筛选：客户端安全过滤，未知字段不参与）与 `shared/catalog-filter` |
| 2026-11-18 | v1.22 | 新增 ADR-031（抓取条件请求与失败退避）与 `feed/conditional-cache` |
| 2026-11-18 | v1.21 | 新增 ADR-030（离线封面缓存：独立缓存层 + 自定义协议读取）与 `main/cover-cache` |
| 2026-11-18 | v1.20 | 新增 ADR-029（分类数量估算：50 条采样 + 6h 缓存 + 单点失败降级） |
| 2026-11-18 | v1.19 | 新增 ADR-028（播放跟随高亮：二分查找当前句 + 用户滚动优先）与 `findActiveCueIndex` |
| 2026-11-18 | v1.18 | 新增 ADR-027（自动更新：评估后推迟，维持手动更新）；发布 v0.2.0（安装包 + 便携版 + 发布说明 + REL-0.2.0） |
| 2026-11-18 | v1.17 | 新增 ADR-026（分享卡片：SVG 纯字符串生成）与 `shared/share-card`、`ShareCardDialog` |
| 2026-11-18 | v1.16 | 新增 ADR-025（收听统计：纯函数聚合 + 本地时区口径）与 `shared/listening-stats`、`renderer/stats` 模块 |
| 2026-11-18 | v1.15 | 新增 ADR-024（引用笔记：Note 可选引用字段，不升 schema）与逐字稿选句交互 |
| 2026-11-18 | v1.14 | 新增 ADR-023（时间戳笔记：独立 Note 实体 + schema v5）与 `shared/notes`、`renderer/notes` 模块 |
| 2026-11-18 | v1.13 | 新增 ADR-022（Podcasting 2.0 能力过滤）与 `shared/library-filter` 模块 |
| 2026-11-18 | v1.12 | 新增 ADR-021（下载计划：纯函数求值 + powerMonitor + pump 门禁）与 `main/download/schedule` 模块 |
| 2026-11-18 | v1.11 | 新增 ADR-020（下载暂停/恢复：保留 `.part` + Range 续传）与 `DownloadState.paused` |
| 2026-11-18 | v1.10 | 新增 ADR-019（CI 门禁：GitHub Actions + 本地镜像）与 `.github/workflows/ci.yml`、`scripts/ci.mjs` |
| 2026-11-18 | v1.9 | 新增 ADR-018（搜索联想：本地计算 + 显式提交）与 `shared/search-suggest`、`renderer/lib/search-history` 模块 |
| 2026-11-18 | v1.8 | 新增 ADR-017（痕迹清理：分类扫描 + 下载清单防误删）与 `main/traces`、`download/manifest` 模块 |
| 2026-11-18 | v1.7 | 新增 ADR-016（本地音频导入）与 `main/local-import` 模块；补渲染进程崩溃恢复（REQ-15-006）实现说明 |
| 2026-11-18 | v1.6 | 新增 ADR-015（字幕/逐字稿：统一 Cue 模型 + 独立缓存目录）与字幕服务模块；补 E2E 测试钩子说明 |
| 2026-11-18 | v1.5 | 新增 ADR-014（下载保留策略）与 `main/download/retention` 模块；补批量下载与按节目占用统计说明 |
| 2026-11-18 | v1.4 | 新增 ADR-013（手动播放列表 + M3U 分享导出）与 `Playlist.kind` 模型；schema v4 迁移说明 |
| 2026-11-18 | v1.3 | 新增 ADR-012（智能播放列表：只存规则 + 实时求值）与 `SmartPlaylist` 领域对象；schema v3 迁移说明 |
| 2026-11-18 | v1.2 | 新增 ADR-011（schema v2 分组模型与迁移）与 `Folder` 领域对象；补 OPML 分组层级与标签归一化规则 |
| 2026-11-18 | v1.1 | 新增 ADR-010（迷你播放器跨窗口架构）与 `main/mini-window` 模块；补全局媒体键、睡眠定时、自动下载接线说明 |
| 2026-11-17 | v1.0 | 初版：v0.1.0 架构、8 条 ADR、安全与数据设计 |
