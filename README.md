<div align="center">
  <img src="site/assets/logo.png" width="96" alt="拾音 ShiYin 图标" />

  # 拾音 · ShiYin

  **把播客，听成自己的知识。**

  本地优先的 Windows 桌面播客客户端<br />
  无账号 · 无遥测 · 可离线 · 你的收听只留在你的电脑里

  <p>
    <a href="https://github.com/zhaijinzhou/shiyin/releases/tag/v0.5.23"><img src="https://img.shields.io/badge/Download-v0.5.23-7C8CFF?style=for-the-badge&logo=windows&logoColor=white" alt="下载 v0.5.23" /></a>
    <a href="https://zhaijinzhou.github.io/shiyin/"><img src="https://img.shields.io/badge/Showcase-Live%20Site-F3B99C?style=for-the-badge&logo=githubpages&logoColor=0B0F1A" alt="在线展示页" /></a>
    <a href="https://github.com/zhaijinzhou/shiyin/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-65E0B1?style=for-the-badge" alt="MIT License" /></a>
  </p>

  <p>
    <img src="https://img.shields.io/github/actions/workflow/status/zhaijinzhou/shiyin/ci.yml?branch=main&label=CI&logo=githubactions&logoColor=white" alt="CI 状态" />
    <img src="https://img.shields.io/github/v/release/zhaijinzhou/shiyin?include_prereleases&label=release&color=8B9CFF" alt="最新版本" />
    <img src="https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-5B8DEF?logo=windows&logoColor=white" alt="支持平台" />
    <img src="https://img.shields.io/badge/tests-436%20passed-2EA043?logo=vitest&logoColor=white" alt="自动化测试" />
    <img src="https://img.shields.io/badge/local--first-no%20account%20%C2%B7%20no%20telemetry-65E0B1" alt="本地优先" />
  </p>
</div>

<a href="https://zhaijinzhou.github.io/shiyin/">
  <img src="site/assets/og-cover.png" alt="拾音 ShiYin — 把播客，听成自己的知识。点击打开在线展示页" width="100%" />
</a>

> **拾音（ShiYin）** 是一款本地优先的 Windows 桌面播客客户端。它把订阅、播放、下载、逐字稿、笔记、搜索与统计收进一个安静的桌面空间：不需要注册账号，不收集遥测数据，能离线完成的事就不麻烦网络。
>
> **[打开在线展示页](https://zhaijinzhou.github.io/shiyin/)** · **[下载 v0.5.23 内测包](https://github.com/zhaijinzhou/shiyin/releases/tag/v0.5.23)** · **[浏览工程文档](docs/)**

> [!NOTE]
> **当前状态：v0.5.23 · 内测预览（Windows 10/11 x64）**<br />
> 核心收听闭环已经可用，项目仍在持续打磨。当前安装包**暂未签名**，Windows SmartScreen 可能提示「未知发布者」，可选择「更多信息 → 仍要运行」。版本记录见 [Releases](https://github.com/zhaijinzhou/shiyin/releases)，后续计划见 [继续在路上](#继续在路上)。

## 为什么是拾音

- **本地优先，不是口头承诺。** 订阅、进度、历史、笔记与设置保存在本机的 `library.json`；无账号、无云端、无遥测。数据可一键导出为 OPML、整库 JSON 或 Markdown。
- **听见，也看见。** 独立播放器页面内置逐字稿跟读：整段阅读、当前段落随声音高亮并自动滚动、点句跳转、章节导航，让长节目也能跟上思路。
- **把听过的，变成留下的。** 带时间戳的笔记与摘录、全文搜索、智能播放列表、矢量分享卡片和本地收听统计，组成一条从「听到」到「记住」的路径。
- **为 Windows 桌面认真打磨。** 无边框窗口、托盘常驻、迷你播放器、全局媒体键、睡眠定时、四套主题与完整中英双语界面。

## 界面预览

> 在线展示页提供**可筛选的高清界面墙、灯箱浏览与完整特性导览**：[zhaijinzhou.github.io/shiyin](https://zhaijinzhou.github.io/shiyin/)

<table>
  <tr>
    <td width="50%"><img src="screenshots/43-player.png" alt="独立播放器页面：逐字稿跟随播放高亮" width="100%" /><br /><sub><b>播放器</b> · 逐字稿随声音流动，当前段落自动高亮</sub></td>
    <td width="50%"><img src="screenshots/30-discover-genres.png" alt="发现页：分类浏览与节目检索" width="100%" /><br /><sub><b>发现</b> · 双目录检索、16 个分类与结果筛选</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="screenshots/01-library.png" alt="订阅库：分组后的播客卡片与未听计数" width="100%" /><br /><sub><b>订阅库</b> · 分组、标签、未听计数与能力过滤</sub></td>
    <td width="50%"><img src="screenshots/24-stats.png" alt="收听统计：常听时段与最近 12 个月" width="100%" /><br /><sub><b>收听统计</b> · 时间留下的形状，全部本地计算</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="screenshots/25-share-card.png" alt="分享卡片：摘录生成矢量图片卡" width="100%" /><br /><sub><b>分享卡片</b> · 把一句话带走，保留节目出处与时间戳</sub></td>
    <td width="50%"><img src="screenshots/41-clip-export.png" alt="逐字稿选句、保存摘录与音频片段导出" width="100%" /><br /><sub><b>逐字稿摘录</b> · 选句存笔记、导出音频片段与字幕文件</sub></td>
  </tr>
</table>

> 自动化验证截图共 43 张，见 `screenshots/`，上方为 v0.5.23 构建的精选展示。

## 核心能力

| 模块 | 你可以做什么 |
|---|---|
| **发现与订阅** | 中英双目录并行检索并去重合并；16 个分类浏览、地区筛选、输入联想与拼写纠错；粘贴 RSS / Apple Podcasts / 节目主页链接订阅；OPML 导入导出、其他客户端迁移映射报告 |
| **订阅库与整理** | 多级分组、标签、拖拽排序与移动；Podcasting 2.0 能力过滤；手动播放列表与 M3U 导出；按未听/已听/收藏、时长、最近 N 天、分组、标签与数量上限组合的智能播放列表 |
| **播放与队列** | 0.5×–3.0× 倍速、±5–60s 自定义快进快退、独立音量与静音、睡眠定时、显式播放队列、队列空时智能续播；独立播放器页、章节导航、迷你播放器、托盘与全局媒体键 |
| **下载与离线** | 单集/批量/自动下载、1–6 并发、限速、下载计划、Range 断点续传、失败自动重试、完整性校验与本地 MIME 嗅探；听完删除、保留最近 N 集、总空间上限等策略；存储明细、本地音频导入、封面离线缓存 |
| **逐字稿与搜索** | 发布者字幕抓取、本地导入 VTT/SRT/JSON、本地语音转写（实验批）、逐段跟读、播放跟随高亮、点句跳转、选句导出音频片段；节目、单集、笔记与本地逐字稿全文搜索；自动章节 |
| **笔记与知识沉淀** | 时间戳笔记、逐字稿摘录、±5 秒当前片段、回到原声位置、全局笔记搜索与标签、Markdown 导出（front-matter + 时间戳链接）、深/浅主题 SVG 分享卡片 |
| **统计与外观** | 累计时长/次数/天数/连续天数、24 小时常听时段、最近 12 个月、常听节目 Top 5、年度回顾卡；跟随系统/深色/浅色/纯黑 OLED 四套主题、强调色、字号缩放、列表密度、中英双语 |
| **数据与隐私** | 纯本机 `library.json`、原子写入、迁移前备份、损坏现场保留；OPML / 整库 JSON / 进度 JSON / 笔记 Markdown 导出；五类痕迹扫描与清理；渲染层无 Node 权限，CSP 限制远程脚本，shownotes 纯文本渲染 |

<details>
<summary><b>展开更多已打磨的细节</b></summary>

- **阅读与专注**：逐字稿段落聚合（时间间隔、长度、时长）、窗口高度自适应、开启/关闭跟随滚动；轻量语音增强 DSP（实验）、均衡器预设、跳过静音与自定义快进快退。
- **下载可靠性**：重新下载时清理遗留 `.part`，HTTP 416 自动丢弃断点重试；启动时检查本地下载文件完整性；旧下载目录中的文件仍可播放。
- **数据迁移与恢复**：schema 版本迁移、自动备份（保留最近 7 份）、损坏文件先备份再尝试恢复、数据版本高于应用时拒绝写入；崩溃恢复 E2E 验证。
- **桌面体验**：无边框窗口位置/多显示器记忆、关窗到托盘提示、关闭系统通知提示音选项、开箱默认设置、快捷键覆盖播放与跳转。
- **国际化与可访问性**：中英文 key 由测试强制对齐；axe-core 可访问性审计覆盖 12 个视图。

</details>

## 下载与安装

当前发布版本：**v0.5.23（内测预览）**。系统要求：**Windows 10/11 x64**；安装包为免签名内测包。

| 版本 | 文件 | 大小 | 适合谁 |
|---|---|---|---|
| **安装版（NSIS）** | [`ShiYin-0.5.23-setup.exe`](https://github.com/zhaijinzhou/shiyin/releases/download/v0.5.23/ShiYin-0.5.23-setup.exe) | 94.2 MB | 日常使用：可选安装目录，创建桌面与开始菜单快捷方式，支持卸载 |
| **便携版** | [`ShiYin-0.5.23-portable.exe`](https://github.com/zhaijinzhou/shiyin/releases/download/v0.5.23/ShiYin-0.5.23-portable.exe) | 82.2 MB | 单文件随启随用，不改动安装目录 |

> [!IMPORTANT]
> **关于签名：** 当前为免签名内测包，SmartScreen 可能提示未知发布者：点「更多信息 → 仍要运行」。正式签名与自动更新尚未启用，升级请手动下载新版本；卸载不会删除用户数据。
>
> 更多历史版本、发布说明与校验值见 **[GitHub Releases](https://github.com/zhaijinzhou/shiyin/releases)**；已知限制见 [`docs/12-已知问题与限制.md`](docs/12-已知问题与限制.md)。

<details>
<summary><b>SHA-256 校验值（v0.5.23）</b></summary>

```text
ShiYin-0.5.23-setup.exe     2BA0483E1F0D20CF44E12C0F06707CF2826549A228A9041A53028A89CF73E958
ShiYin-0.5.23-portable.exe  4BBB25C89B68F618C6ADE136298F8A191A41A9AD29884BE55285CC6A758E03CB
```

```powershell
Get-FileHash .\ShiYin-0.5.23-setup.exe -Algorithm SHA256
```

</details>

## 快速开始（源码）

环境：**Node.js 24 + pnpm 12**（更早版本可能可用，但当前基线为上述版本；首次环境准备见 [`docs/08-环境准备指南.md`](docs/08-环境准备指南.md)）。

```powershell
git clone https://github.com/zhaijinzhou/shiyin.git
cd shiyin
pnpm install

pnpm dev           # 开发模式（热更新）
pnpm run check     # typecheck + 436 个自动化测试 + 构建
pnpm run ci        # 完整质量门禁：文档一致性 + a11y + E2E + 崩溃恢复 + 迁移
pnpm run screenshot # 用隔离数据目录截取真实界面截图
pnpm dist          # 打包 Windows 安装版与便携版到 release/
```

- 演示数据：设置环境变量 `SHIYIN_SEED=1` 后启动，空库时会注入 6 个示例节目（仅开发用途）。
- 本地预览构建产物：`pnpm build` 后运行 `pnpm start`。
- 发布与一致性检查：`pnpm release:check`、`pnpm maintain:check`。

## 工程与架构

```mermaid
flowchart LR
  subgraph R["渲染层 · React 18 + TypeScript"]
    V["视图 / 播放器 / 逐字稿 / 队列"]
  end
  subgraph M["主进程 · Electron 33"]
    S["LibraryStore · 原子 JSON"]
    F["FeedService · RSS / OPML"]
    D["DownloadManager · 断点续传"]
    Q["Search / Transcript / Notes"]
  end
  L[("本机 library.json")]
  N["播客目录 · RSS · 音频源"]

  V -->|"preload 白名单 IPC"| M
  S --> L
  F --> N
  D --> N
```

- **进程隔离**：`contextIsolation: true`、`nodeIntegration: false`；渲染层只能通过 preload 白名单调用 IPC。
- **本地存储**：单一 `library.json` 数据仓 + schema 迁移 + 原子写入 + 自动备份；缺失或损坏时先留档，不静默清空。
- **媒体安全**：本地文件播放走受控自定义协议，只允许访问下载目录与库内记录的文件；外部链接交给系统浏览器。
- **可重复验证**：类型检查、单元与集成测试、构建、文档一致性、可访问性审计、真实 Chromium E2E、崩溃恢复、安装器/迁移检查组成一条质量门禁（[`.github/workflows/ci.yml`](.github/workflows/ci.yml)）。

| 质量项 | 当前状态（v0.5.23） |
|---|---|
| 类型检查 | `tsc --noEmit`（主进程 + 渲染进程）通过 |
| 自动化测试 | **436 通过**（63 个测试文件通过 + 1 个真实网络文件默认跳过 4 项） |
| UI 可访问性 | axe-core 审计覆盖 12 个视图 |
| 界面截图 | 43 张，其中 28 张为 v0.5.23 重新生成 |
| 发布制品 | Windows NSIS 安装版 + 便携版，SHA-256 已核对 |
| 平台 | Windows 10/11 x64 实测；macOS / Linux 未验证、未承诺 |

## 继续在路上

**v0.5.23 是一个可以日常使用的内测预览，但不是 1.0 终点。** 项目会继续围绕发布体验、稳定性与知识工作流迭代；这里不写没有依据的日期承诺，实际进展以 [Releases](https://github.com/zhaijinzhou/shiyin/releases) 与 [`docs/14-发布说明`](docs/) 为准。

| 状态 | 内容 |
|---|---|
| **现在可用** | 本地优先的订阅/播放/下载/备份闭环；逐字稿跟读、章节、全文搜索、笔记与统计；Windows 安装版与便携版内测包；429 项自动化测试与 Windows CI 门禁 |
| **下一步重点** | 代码签名与更正式的发布渠道；SMTC、多显示器、长音频等真机体验补验；本地语音转写实验能力的持续收敛；安装、升级与故障恢复路径完善 |
| **暂不承诺** | macOS / Linux 打包（目前仅验证 Windows）；自动更新机制（待发布工程条件成熟）；Readwise / Notion 等第三方笔记同步；说话人分离（本阶段明确不做） |

最近的版本变化：

- **v0.5.23**：逐字稿按段落展示；修复跟随高亮越滚越被埋在下方的问题；窗口高度与字号/行高优化。
- **v0.5.22**：修复重新下载 HTTP 416（清理遗留 `.part`，自动丢弃断点重试）；启动时校验损坏的下载文件。
- **v0.5.21**：下载文件完整性校验、本地 MIME 嗅探，避免坏文件被标记为完成并在播放时转为在线。
- **v0.5.20**：独立播放器页面替代详情弹层；逐字稿内嵌在播放器并跟随高亮。

### 后续如何更新与发版

仓库按「可持续迭代」组织：版本与校验、发布说明、截图、展示站、CI 和发布流程都有明确入口。发新版本时按 **[MAINTAINING.md](MAINTAINING.md)** 的清单执行：

1. 更新 `package.json` 版本、补充 `docs/14-发布说明-vX.Y.Z.md` 与 `docs/09` 计数；
2. 更新 `README.md` 的版本/下载链接/测试计数，运行 `pnpm run check` 与 `pnpm run ci`；
3. 运行 `pnpm run screenshot` 刷新真实界面截图，并按需更新 `site/assets/screens/` 与 `site/assets/og-cover.png`；
4. 修改 **`site/assets/content.js`** 中的版本号、下载地址与关键数字（展示页会同步更新），提交并推送；
5. GitHub Actions 自动运行 CI 并重新部署展示页；在 Releases 上传新安装包、粘贴发布说明与 SHA-256。

> 展示站源码在 [`site/`](site/)，零构建依赖，由 [`.github/workflows/pages.yml`](.github/workflows/pages.yml) 自动发布到 GitHub Pages。详细清单见 [MAINTAINING.md](MAINTAINING.md)。

## 文档索引

| 文档 | 内容 |
|---|---|
| [功能清单](播客功能清单.md) | 原始需求（83 项已选功能） |
| [01-需求目录](docs/01-需求目录.md) | 83 张需求卡（REQ 编号、验收条件） |
| [03-版本范围矩阵](docs/03-版本范围矩阵.md) | 每项需求的版本归属与取舍 |
| [04-需求追踪矩阵](docs/04-需求追踪矩阵.md) | REQ → 模块 → 任务 → 测试 → 状态 |
| [07-架构说明与ADR](docs/07-架构说明与ADR.md) | 架构、数据、安全、ADR 与技术债 |
| [08-环境准备指南](docs/08-环境准备指南.md) | 从零搭环境与排错 |
| [09-测试计划与结果](docs/09-测试计划与结果.md) | 测试策略、实际结果、缺口与复现步骤 |
| [12-已知问题与限制](docs/12-已知问题与限制.md) | 当前限制与已知问题（KI 编号） |
| [14-发布说明](docs/14-发布说明-v0.5.23.md) | 各版本变更、制品与 SHA-256 |
| [20-交付清单与第三方许可](docs/20-交付清单与第三方许可-v0.5.23.md) | 交付物与第三方依赖许可 |
| [24-故障排查与运维手册](docs/24-故障排查与运维手册.md) | 故障排查与维护 |
| [28-维护运行手册](docs/28-维护运行手册.md) | 日常维护周期与检查 |
| [MAINTAINING.md](MAINTAINING.md) | 展示页、README 与发版更新清单 |

## 已知限制

- **平台**：仅 Windows 10/11 x64 实测；macOS / Linux 未验证、未承诺。
- **分发**：当前为免签名内测包，SmartScreen 会提示未知发布者；自动更新未启用，需手动下载新版本覆盖安装（用户数据保留）。
- **外部目录**：发现页依赖 iTunes 公开搜索接口，无 SLA；分类浏览为关键词近似与目录数量估算，不是官方榜单。
- **播放格式**：HLS（`.m3u8`）暂不支持；遇到 HLS 源会明确提示不支持（已评估，不再作为待办）。
- **语音转写**：本地语音转写仍属实验能力，首次使用需下载约 240MB 模型；说话人分离本阶段明确不做。
- **数据存储**：单库 `library.json` 明文 JSON（依靠系统账户与磁盘加密保护静态数据），未提供 SQLite、云同步或静态加密。

完整清单与规避方式见 [`docs/12-已知问题与限制.md`](docs/12-已知问题与限制.md)。

## 安全与隐私

- 渲染进程无 Node 权限，所有特权操作经 preload 白名单 API；CSP 限制外部资源与脚本类型。
- shownotes、逐字稿等不可信内容按纯文本渲染；外部链接交给系统浏览器打开。
- 不收集使用数据；除目录搜索、feed 抓取、音频/字幕下载与可选模型下载外，不发起其他网络请求。
- 本地音频只允许访问下载目录与库中记录的文件路径；清理下载不会误删清单之外的文件。

## 许可

[MIT License](LICENSE) © 2026 ShiYin Project。第三方依赖与素材许可见 [`docs/20-交付清单与第三方许可-v0.5.23.md`](docs/20-交付清单与第三方许可-v0.5.23.md)。

<div align="center">
  <sub>安静地听，认真地记。 · Built with care, local by design.</sub>
</div>
