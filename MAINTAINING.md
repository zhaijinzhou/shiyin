# 拾音 · 展示与发版维护手册

这份手册面向后续继续更新拾音的人。目标很简单：**改一处版本信息，展示面、README、CI 和发布页都不会互相打架。**

## 1. 展示面由哪些文件组成

| 位置 | 作用 | 什么时候改 |
|---|---|---|
| [`README.md`](README.md) | GitHub 仓库首页（项目「详情页」） | 每次发版：版本、下载链接、测试计数、亮点、路线图 |
| [`site/index.html`](site/index.html) | GitHub Pages 在线展示页结构 | 新增版块或文案时 |
| [`site/assets/content.js`](site/assets/content.js) | **展示页内容中心**：版本、状态、仓库地址、下载链接、大小、关键数字 | 每次发版优先改这里 |
| [`site/assets/styles.css`](site/assets/styles.css) | 展示页样式与响应式 | 调整视觉、主题时 |
| [`site/assets/app.js`](site/assets/app.js) | 展示页交互：导航、筛选、灯箱、复制 | 调整交互时 |
| `site/assets/screens/*.webp` | 展示页使用的 8 张精选界面图（1280×860，WebP） | `pnpm run screenshot` 后同步替换 |
| [`site/og-card.html`](site/og-card.html) | 1280×640 社交分享封面源文件 | 品牌文案变化时；改完重新渲染 `site/assets/og-cover.png` |
| `site/assets/og-cover.png` | README 首图 + Open Graph / Twitter 分享封面 | 随 `og-card.html` 重新生成 |
| [`screenshots/`](screenshots/) | 43 张自动化验证截图（PNG），同时作为 README 相册与交付证据 | 发版后 `pnpm run screenshot` |
| [`.github/workflows/ci.yml`](.github/workflows/ci.yml) | Windows CI：typecheck / 测试 / 构建 / E2E / a11y / 迁移 / 截图 | 少改；改动后本地跑 `pnpm run ci` |
| [`.github/workflows/pages.yml`](.github/workflows/pages.yml) | 推送 `site/` 到 GitHub Pages | 一般不用改 |
| [`docs/14-发布说明-vX.Y.Z.md`](docs/) | 每个版本的变更、制品与 SHA-256 | 每次发版新增 |

展示站是**零构建依赖的静态站点**，不需要 `pnpm install` 或打包步骤。改动 `site/` 后直接推送，Pages 工作流会自动部署。

## 2. 本地预览

直接双击 `site/index.html` 即可预览；如果想按线上路径测试，运行：

```powershell
python -m http.server 4321 -d site
# 打开 http://127.0.0.1:4321/
```

建议至少检查：

- 1440px 桌面宽度：首屏、特性卡片、界面墙、路线图、下载区；
- 390px 手机宽度：导航菜单、单列卡片、灯箱（点击截图放大、方向键、Esc 关闭）；
- 点击界面筛选按钮，确认每类只显示 2 张；
- 点击「下载安装版 / 下载便携版」跳转到实际 Release 资产。

## 3. 发一个新版本：更新清单

以从 `v0.5.23` 升到 `vX.Y.Z` 为例，按顺序执行。

### 3.1 先让工程门禁全绿

```powershell
pnpm install
pnpm run check       # 类型检查 + 测试 + 构建
pnpm run ci          # 完整质量门禁（含文档一致性、a11y、E2E、迁移）
pnpm run screenshot  # 重新生成 screenshots/ 下的真实界面图
```

如果只改了展示站或 README，不涉及应用代码，也至少跑：

```powershell
pnpm run check:docs
```

### 3.2 更新版本一致性

需要同步的位置：

1. `package.json` 的 `version`；
2. 新增 `docs/14-发布说明-vX.Y.Z.md`（变更、制品、SHA-256、验证）；
3. `docs/09-测试计划与结果.md` 的测试计数（若测试数变化）；
4. `site/assets/content.js` 的 `version`、`releaseTag`、下载 `href` / `size`、`stats`；
5. `README.md` 的：顶部版本徽章与下载链接、状态提示、下载表格、SHA-256、核心数字、路线图最近版本；
6. 如品牌/社媒文案变化，更新 `site/og-card.html` 并重新渲染封面（见 §4）。

> **文档门禁的两个硬约束（`scripts/check-docs.mjs`）**
>
> - README 中必须保留 `共 N 张，见 \`screenshots/\``，且 N 等于 `screenshots/*.png` 的实际数量；
> - README 中必须保留 `typecheck + N 个自动化测试`，且 N 等于 `docs/09` 的常规通过数。
>
> 改版文案时不要删掉这两个句式，否则 `pnpm run check:docs` 会失败。

### 3.3 更新展示页图片与封面

`pnpm run screenshot` 会刷新 `screenshots/` 中的 28 张界面截图（其余为历史验收证据）。展示站只使用 8 张精选图，映射关系如下：

| 展示站文件 | 来源截图 | 页面位置 |
|---|---|---|
| `site/assets/screens/player.webp` | `screenshots/43-player.png` | 首屏应用窗口、界面墙 01 |
| `site/assets/screens/discover.webp` | `screenshots/30-discover-genres.png` | 界面墙 02 |
| `site/assets/screens/library.webp` | `screenshots/01-library.png` | 界面墙 03 |
| `site/assets/screens/share-card.webp` | `screenshots/25-share-card.png` | 界面墙 04 |
| `site/assets/screens/stats.webp` | `screenshots/24-stats.png` | 界面墙 05 |
| `site/assets/screens/clip-export.webp` | `screenshots/41-clip-export.png` | 界面墙 06 |
| `site/assets/screens/library-light.webp` | `screenshots/05-library-light.png` | 界面墙 07 |
| `site/assets/screens/settings-en.webp` | `screenshots/06-settings-en.png` | 界面墙 08 |

文件名保持不变时，只需覆盖图片，不用改 HTML。用 Pillow 批量转换（保留 1280×860，质量 90）：

```powershell
@'
from pathlib import Path
from PIL import Image

root = Path(r"E:\boke")
mapping = {
    "player": "43-player.png",
    "discover": "30-discover-genres.png",
    "library": "01-library.png",
    "share-card": "25-share-card.png",
    "stats": "24-stats.png",
    "clip-export": "41-clip-export.png",
    "library-light": "05-library-light.png",
    "settings-en": "06-settings-en.png",
}
for name, file in mapping.items():
    image = Image.open(root / "screenshots" / file).convert("RGB")
    image.save(root / "site" / "assets" / "screens" / f"{name}.webp", "WEBP", quality=90, method=6)
'@ | python -
```

> 若截图名单或界面标题变化，同时更新 `site/index.html` 中对应 `.shot` 的 `data-title`、`data-desc` 与可见文案。

### 3.4 重新渲染社交分享封面（可选，改了文案再做）

`site/og-card.html` 是 1280×640 的封面源文件。先用 Chrome/Edge 无头模式渲染：

```powershell
$browser = "C:\Program Files\Google\Chrome\Application\chrome.exe"
# Edge 的常见路径：C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe
& $browser --headless=new --disable-gpu --hide-scrollbars --no-first-run --disable-extensions `
  --user-data-dir="$env:TEMP\shiyin-og" --window-size=1280,640 --force-device-scale-factor=1 `
  --virtual-time-budget=4000 --run-all-compositor-stages-before-draw `
  --screenshot="E:\boke\site\assets\og-cover.png" "file:///E:/boke/site/og-card.html"
```

如果只在 `og-card.html` 里改了版本号，也可以不改；不想动封面时可沿用旧图，但建议与新版本保持一致。

### 3.5 提交、打标签、推送

```powershell
git add -A
git commit -m "release: vX.Y.Z"
git tag REL-X.Y.Z          # check:docs 用它核对发布说明
git tag vX.Y.Z             # GitHub Release 的展示标签
git push origin main
git push origin REL-X.Y.Z vX.Y.Z
```

推送后：

1. 打开仓库 **Actions**，确认 `CI` 与 `Showcase Pages` 均通过；
2. 打开 `https://zhaijinzhou.github.io/shiyin/` 确认新版本、新截图与下载链接生效（Pages 可能需要 1–2 分钟）；
3. 如果 CI 的「Full CI gate」在 GitHub runner 上因环境差异失败，以本地 `pnpm run ci` 的证据排查并修复工作流，**不要为了让 CI 变绿而删掉真实门禁**。

### 3.6 发布 GitHub Release 与上传安装包

先打包并核对哈希：

```powershell
pnpm dist
pnpm verify:dist
Get-FileHash .\release\ShiYin-X.Y.Z-setup.exe -Algorithm SHA256
Get-FileHash .\release\ShiYin-X.Y.Z-portable.exe -Algorithm SHA256
```

推荐把 `docs/14-发布说明-vX.Y.Z.md` 作为 Release 说明，并标记为预发布（签名与正式分发成熟前）：

```powershell
gh release create vX.Y.Z `
  .\release\ShiYin-X.Y.Z-setup.exe `
  .\release\ShiYin-X.Y.Z-portable.exe `
  --title "拾音 vX.Y.Z · 内测预览" `
  --notes-file .\docs\14-发布说明-vX.Y.Z.md `
  --prerelease
```

或直接在 GitHub 网页 **Releases → Draft a new release** 上传两个 `.exe` 并粘贴说明。发布后核对：

- 资产文件名与 `content.js` / README 中下载 URL 完全一致（`tag` + 文件名区分大小写）；
- `README.md` 的 `Download`、`release` 徽章自动刷新；
- 若发布的是正式版，去掉 `--prerelease` 并更新文案里的「内测预览」。

## 4. 展示页内容修改速查

大部分日常更新只改 `site/assets/content.js`：

```js
window.SHIYIN_CONTENT = Object.freeze({
  version: '0.5.23',       // 页面中所有 v0.5.23 文案
  releaseTag: 'v0.5.23',
  status: '内测预览',       // 顶部与下载区状态
  releaseDate: '2026-11-19',
  repo: 'https://github.com/zhaijinzhou/shiyin',
  releases: 'https://github.com/zhaijinzhou/shiyin/releases',
  docs: 'https://github.com/zhaijinzhou/shiyin/tree/main/docs',
  downloads: {
    setup: { href: '…/releases/download/v0.5.23/ShiYin-0.5.23-setup.exe', size: '94.2 MB' },
    portable: { href: '…/releases/download/v0.5.23/ShiYin-0.5.23-portable.exe', size: '82.2 MB' }
  },
  stats: { tests: '429', screenshots: '43', themes: '4' }
});
```

HTML 中带 `data-content="…"` 或 `data-href="…"` 的元素会自动读取上述字段。注意以下文案是直接写在 HTML 里的，发版时若数字/状态变化需要手工搜一遍：

- 路线图卡片中的「现在可用 / 下一步计划 / 暂不承诺」；
- 「最近的版本更新」三条 `.release-note`；
- `og-card.html` 中的版本号与封面文案；
- `index.html` 的 `<title>`、meta description、Open Graph 文案（如定位发生变化）。

## 5. 回滚与故障处理

- **页面样式错乱**：先清浏览器缓存强制刷新；检查 `site/assets/` 是否完整提交。Pages 部署后可在 Actions 的 `Showcase Pages` 日志里看到具体失败步骤。
- **下载 404**：确认 Release 已发布（不是草稿）、tag 与文件名完全一致；必要时把 `content.js` 的下载链接临时指向 `/releases` 总览页。
- **CI 失败**：本地先跑 `pnpm run check`、`pnpm run check:docs`、`pnpm run ci`。如果是截图计数/测试计数不同步，按 §3.2 修正。
- **回滚页面**：`git revert <commit>` 后推送即可，Pages 会自动重新部署；不要直接改 `gh-pages` 分支（本项目由 Actions 部署，不维护该分支）。
- **不要提交**：`node_modules/`、`out/`、`release/`、`.tmp/`、模型文件与个人用户数据（`.gitignore` 已覆盖）。

## 6. 首次启用 GitHub Pages（仓库管理员一次性操作）

仓库推送后，在 GitHub 仓库页面：**Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。之后 `.github/workflows/pages.yml` 会在每次 `main` 分支的 `site/` 变更时自动部署。如果使用 API：

```powershell
gh api --method POST repos/zhaijinzhou/shiyin/pages -f build_type=workflow
```

（若 Pages 已启用，改用 `PUT repos/zhaijinzhou/shiyin/pages` 并传 `build_type=workflow`。）

然后手动运行一次 `Showcase Pages` 工作流或再推一次 `site/` 变更。

---

最后更新：2026-12-28 · 适用于 v0.5.23。
