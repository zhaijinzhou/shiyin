/**
 * 自动化截图冒烟（用于 UI 验证与交付证据，见 docs/07-测试计划与结果.md）。
 *
 * 前置：`pnpm build` 已产出 out/。
 * 行为：以隔离的数据目录启动应用（SHIYIN_SEED=1 注入演示数据），
 *      依次截取 订阅库 / 发现 / 设置 / 播放队列 四个视图，输出到 screenshots/。
 *
 * 用法：node scripts/screenshot.mjs [--keep]
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'screenshots')
const userDataDir = join(root, '.tmp', 'screenshot-userdata')
const mainEntry = join(root, 'out', 'main', 'index.js')

if (!existsSync(mainEntry)) {
  console.error('[screenshot] 缺少 out/main/index.js，请先运行 pnpm build')
  process.exit(1)
}
mkdirSync(outDir, { recursive: true })
if (!process.argv.includes('--keep')) rmSync(userDataDir, { recursive: true, force: true })
mkdirSync(userDataDir, { recursive: true })

const only = process.argv.find((arg) => arg.startsWith('--only='))?.slice('--only='.length) || null
const views = [
  { view: 'library', file: '01-library.png' },
  { view: 'discover', file: '02-discover.png' },
  { view: 'settings', file: '03-settings.png' },
  { view: 'queue', file: '04-queue.png' },
  { view: 'library', file: '05-library-light.png', theme: 'light' },
  { view: 'settings', file: '06-settings-en.png', locale: 'en-US' },
  { view: 'starred', file: '07-starred.png' },
  { view: 'podcast', file: '08-podcast.png', podcastId: 'pod_seed_tech' },
  { view: 'library', file: '09-mini.png', mini: true },
  { view: 'library', file: '10-library-manual.png', librarySort: 'manual' },
  { view: 'playlists', file: '11-playlists.png' },
  { view: 'playlist', file: '12-playlist-detail.png', playlistId: 'first' },
  { view: 'playlist', file: '13-manual-playlist.png', playlistId: 'manual-first' },
  { view: 'downloads', file: '14-downloads.png' },
  { view: 'settings', file: '19-traces.png', traces: true },
  { view: 'discover', file: '20-search-suggest.png', search: '科技知道' },
  { view: 'settings', file: '21-settings-downloads.png', settingsSection: 'downloads' },
  { view: 'library', file: '22-library-capability.png', capability: 'chapters' },
  { view: 'notes', file: '23-notes.png' },
  { view: 'stats', file: '24-stats.png' },
  { view: 'notes', file: '25-share-card.png', card: true },
  { view: 'podcast', file: '29-transcript-follow.png', podcastId: 'pod_seed_tech', transcript: 'first', cue: '33' },
  { view: 'discover', file: '30-discover-genres.png', scroll: 'genres' },
  { view: 'discover', file: '31-discover-filter.png', search: '科技', region: 'cn', run: true },
  { view: 'search', file: '40-search-fulltext.png', search: '产品', seedTranscript: true },
  { view: 'podcast', file: '41-clip-export.png', podcastId: 'pod_seed_tech', transcript: 'first', quote: true, picks: '0,1' },
  { view: 'podcast', file: '42-chapters.png', podcastId: 'pod_seed_tech', transcript: 'first', seedTranscript: true, chapters: true },
  { view: 'podcast', file: '18-transcript.png', podcastId: 'pod_seed_tech', transcript: 'first', quote: true },
  { view: 'player', file: '43-player.png', episodeId: 'pod_seed_tech_ep0', seedTranscript: true }
]

const baseEnv = { ...process.env }
// 从 DSH 等 Electron 宿主继承的 ELECTRON_RUN_AS_NODE 会让 electron.exe 退化成纯 Node，
// 必须剔除，否则主进程拿不到 app 模块。
delete baseEnv.ELECTRON_RUN_AS_NODE
delete baseEnv.NODE_OPTIONS

const runOnce = (view, output, extra = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(electronPath, [root], {
      env: {
        ...baseEnv,
        SHIYIN_SCREENSHOT: output,
        SHIYIN_SCREENSHOT_VIEW: view,
        SHIYIN_SCREENSHOT_DELAY: '6000',
        SHIYIN_SEED: '1',
        SHIYIN_USER_DATA: userDataDir,
        // 每次截图都显式指定界面维度，保证可复现（不继承上一次运行留下的设置）
        SHIYIN_THEME: extra.theme ?? 'dark',
        SHIYIN_LOCALE: extra.locale ?? 'zh-CN',
        ...(extra.podcastId ? { SHIYIN_SCREENSHOT_PODCAST: extra.podcastId } : {}),
        ...(extra.episodeId ? { SHIYIN_SCREENSHOT_EPISODE: extra.episodeId } : {}),
        ...(extra.mini ? { SHIYIN_SCREENSHOT_MINI: '1' } : {}),
        ...(extra.librarySort ? { SHIYIN_LIBRARY_SORT: extra.librarySort } : {}),
        ...(extra.playlistId ? { SHIYIN_SCREENSHOT_PLAYLIST: extra.playlistId } : {}),
        ...(extra.transcript
          ? {
              SHIYIN_SCREENSHOT_TRANSCRIPT: extra.transcript,
              SHIYIN_SEED_TRANSCRIPT: '1',
              ...(extra.quote ? { SHIYIN_SCREENSHOT_QUOTE: '1' } : {})
            }
          : {}),
        ...(extra.traces ? { SHIYIN_SEED_TRANSCRIPT: '1', SHIYIN_SCREENSHOT_TRACES: '1' } : {}),
        ...(extra.seedTranscript ? { SHIYIN_SEED_TRANSCRIPT: '1' } : {}),
        ...(extra.chapters ? { SHIYIN_SEED_TRANSCRIPT: '1', SHIYIN_SEED_CHAPTERS: '1' } : {}),
        ...(extra.card ? { SHIYIN_SCREENSHOT_CARD: '1' } : {}),
        ...(extra.cue ? { SHIYIN_SCREENSHOT_CUE: extra.cue } : {}),
        ...(extra.picks ? { SHIYIN_SCREENSHOT_PICKS: extra.picks } : {}),
        ...(extra.scroll ? { SHIYIN_SCREENSHOT_SCROLL: extra.scroll } : {}),
        ...(extra.region ? { SHIYIN_SCREENSHOT_REGION: extra.region } : {}),
        ...(extra.run ? { SHIYIN_SCREENSHOT_SEARCH_RUN: '1' } : {}),
        ...(extra.search ? { SHIYIN_SCREENSHOT_SEARCH: extra.search } : {}),
        ...(extra.settingsSection ? { SHIYIN_SCREENSHOT_SECTION: extra.settingsSection } : {}),
        ...(extra.capability ? { SHIYIN_SCREENSHOT_CAPABILITY: extra.capability } : {})
      },
      stdio: 'inherit',
      windowsHide: false
    })
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`electron exited with ${code}`))))
    child.on('error', reject)
  })

for (const item of views) {
  if (only && item.file !== only) continue
  const target = join(outDir, item.file)
  process.stdout.write(`[screenshot] ${item.view} -> ${target}\n`)
  // eslint-disable-next-line no-await-in-loop
  await runOnce(item.view, target, {
    theme: item.theme,
    locale: item.locale,
    podcastId: item.podcastId,
    episodeId: item.episodeId,
    mini: item.mini,
    librarySort: item.librarySort,
    playlistId: item.playlistId,
    transcript: item.transcript,
    quote: item.quote,
    traces: item.traces,
    seedTranscript: item.seedTranscript,
    chapters: item.chapters,
    card: item.card,
    cue: item.cue,
    picks: item.picks,
    scroll: item.scroll,
    region: item.region,
    run: item.run,
    search: item.search,
    settingsSection: item.settingsSection,
    capability: item.capability
  })
}
process.stdout.write('[screenshot] 完成\n')
