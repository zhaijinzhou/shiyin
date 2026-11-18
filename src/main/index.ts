import { BrowserWindow, Menu, Notification, Tray, app, globalShortcut, nativeImage, net, powerMonitor, protocol, screen, session, shell } from 'electron'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { APP_ID, APP_NAME, IPC, type AppEvent, type LibrarySnapshot, type PlayerBroadcast, type Podcast } from '@shared/contracts'
import { normalizeXimalayaAudioUrl, sniffAudioMime } from '@shared/media'
import { mediaHeaderProfiles } from './lib/media-headers'
import { ItunesCatalog } from './catalog/itunes'
import { DownloadManager } from './download/downloader'
import { DownloadManifest } from './download/manifest'
import { retentionFromSettings, selectRetentionEvictions } from './download/retention'
import { evaluateDownloadSchedule } from './download/schedule'
import { runA11yAudit, runPlaybackSelfTest, runCrashRecoverySelfTest } from './e2e'
import { TraceService } from './traces'
import { CoverCache } from './cover-cache'
import { NoteSyncService } from './notes/sync'
import { AsrManager } from './transcribe/manager'
import { SearchService } from './search-service'
import { ChapterService } from './chapter-service'
import { SpeedLimiter } from './download/speed-limit'
import { WindowStateStore, resolveRestoredBounds } from './window-state'
import { AutoBackupService } from './backup/auto-backup'
import { installLogCapture, mainLogs } from './logging'
import { AsrModelDownloader } from './transcribe/model-download'
import { SherpaStreamingRecognizer, SherpaStreamingVad, getAsrStatus, resolveAsrModelPaths } from './transcribe/sherpa'
import { TranscriptionSession } from './transcribe/streaming'
import { LocalImportService } from './local-import'
import { FeedConditionalCache } from './feed/conditional-cache'
import { FeedService } from './feed/service'
import { registerIpcHandlers } from './ipc'
import { isAllowedLocalFile } from './lib/paths'
import { MiniPlayerWindow } from './mini-window'
import { seedDemoLibrary, seedDemoTranscript, shouldSeed } from './seed'
import { LibraryStore } from './store/library-store'
import { TranscriptService } from './transcript-service'

/**
 * 主进程入口（ADR-001 / ADR-004）。
 *
 * 启动顺序：单实例锁 → 自定义协议注册 → ready 后初始化数据仓 → 服务 → IPC → 窗口 → 托盘 → 定时刷新。
 * 退出顺序：before-quit 标记 → 数据 flush → 下载中断（保留 .part）。
 */

const SCREENSHOT_PATH = process.env.SHIYIN_SCREENSHOT
const SCREENSHOT_DELAY = Number(process.env.SHIYIN_SCREENSHOT_DELAY ?? '3200')
const CUSTOM_SCHEME = 'shiyin-media'
/** 从主进程脚本加载开始计时，用于「冷启动到窗口可交互」的实测（GAP-005）。 */
const processStartedAt = Date.now()

installLogCapture()

if (process.env.SHIYIN_USER_DATA) {
  app.setPath('userData', process.env.SHIYIN_USER_DATA)
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: CUSTOM_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true }
  }
])

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let miniPlayer: MiniPlayerWindow | null = null
let store: LibraryStore
let autoBackup: AutoBackupService | null = null
let catalog: ItunesCatalog
let feeds: FeedService
let downloads: DownloadManager
let transcripts: TranscriptService
let localImport: LocalImportService
let manifest: DownloadManifest
let traces: TraceService
let coverCache: CoverCache
let noteSync: NoteSyncService
let asrManager: AsrManager
let asrModelDownloader: AsrModelDownloader
let searchService: SearchService
let windowStateStore: WindowStateStore
let chapterService: ChapterService
let windowSaveTimer: ReturnType<typeof setTimeout> | null = null
let quitting = false
let refreshTimer: ReturnType<typeof setInterval> | null = null

const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    showMainWindow()
  })
  app.whenReady().then(bootstrap).catch((error) => {
    console.error('[main] 启动失败', error)
    app.quit()
  })
}

/* ------------------------------------------------------------------ */
/* 工具                                                                */
/* ------------------------------------------------------------------ */

function resourcePath(file: string): string {
  return app.isPackaged ? join(process.resourcesPath, file) : join(app.getAppPath(), 'resources', file)
}

function appIcon(): Electron.NativeImage {
  const iconPath = resourcePath('icon.png')
  if (existsSync(iconPath)) return nativeImage.createFromPath(iconPath)
  return nativeImage.createEmpty()
}

function defaultDownloadDir(): string {
  try {
    return join(app.getPath('downloads'), APP_NAME)
  } catch {
    return join(app.getPath('userData'), 'downloads')
  }
}

/**
 * 界面维度的确定性覆盖（仅用于自动化截图/验收脚本，通过环境变量显式开启）。
 * 生产启动不设置这些变量，因此不会改写用户设置。
 */
function applyUiOverrides(target: LibraryStore): void {
  const locale = process.env.SHIYIN_LOCALE
  if (locale === 'en-US' || locale === 'zh-CN') target.updateSettings({ locale })
  const theme = process.env.SHIYIN_THEME
  if (theme === 'light' || theme === 'dark' || theme === 'oled' || theme === 'system') {
    target.updateSettings({ theme })
  }
  const sortMode = process.env.SHIYIN_LIBRARY_SORT
  if (sortMode === 'manual' || sortMode === 'recent' || sortMode === 'unplayed') {
    target.updateSettings({ librarySort: sortMode })
  }
  target.flushNow()
}

function getSnapshot(): LibrarySnapshot {
  return store.snapshot()
}

function broadcastSnapshot(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.webContents.send(IPC.snapshotPush, getSnapshot())
}

/**
 * 处理“关闭窗口”请求（标题栏 X / 系统关闭统一入口）。
 * - closeToTray 且托盘可用：先 toast 提示，再隐藏；避免用户以为按钮无反应。
 * - 否则：保存并退出应用。
 */
function requestCloseWindow(): void {
  const window = mainWindow
  if (!window || window.isDestroyed()) return
  const settings = store.getSettings()
  if (settings.closeToTray && tray) {
    emitEvent({
      type: 'toast',
      level: 'info',
      message:
        settings.locale === 'en-US'
          ? 'Minimized to tray. Click the tray icon to reopen (disable "Close to tray" in Settings to quit).'
          : '已最小化到托盘，点击任务栏托盘图标可恢复（可在设置中关闭「关闭窗口时最小化到托盘」）'
    })
    saveWindowStateNow()
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide()
    }, 500)
    return
  }
  quitting = true
  store.flushNow()
  app.quit()
}

function emitEvent(event: AppEvent): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.webContents.send(IPC.eventPush, event)
}

/**
 * 执行下载保留策略（REQ-05-006）：
 * 每节目保留最近 N 集 + 总空间上限；正在播放的单集受保护。
 */
function applyRetention(): void {
  if (!store || !downloads) return
  const settings = store.getSettings()
  const { keepLatestPerPodcast, maxTotalBytes } = retentionFromSettings(settings)
  if (keepLatestPerPodcast === 0 && maxTotalBytes === 0) return
  const candidates = store
    .raw()
    .episodes.filter((episode) => episode.download.state === 'done')
    .map((episode) => ({
      episodeId: episode.id,
      podcastId: episode.podcastId,
      pubDate: episode.pubDate,
      downloadedBytes: episode.download.bytes,
      lastPlayedAt: episode.progress?.lastPlayedAt ?? 0
    }))
  if (candidates.length === 0) return
  const playingId = miniPlayer?.getLast()?.episodeId
  const evict = selectRetentionEvictions({
    candidates,
    protectedIds: playingId ? [playingId] : [],
    keepLatestPerPodcast,
    maxTotalBytes
  })
  if (evict.length === 0) return
  for (const episodeId of evict) downloads.remove(episodeId)
  console.log(`[retention] 按策略清理 ${evict.length} 个已下载单集`)
}

function notify(title: string, body: string): void {  if (!store.getSettings().notifications) return
  if (!Notification.isSupported()) return
  try {
    new Notification({
      title,
      body,
      icon: resourcePath('icon.png'),
      // 默认静音：订阅刷新/下载完成可能频繁触发系统通知音
      silent: !store.getSettings().notificationSound
    }).show()
  } catch (error) {
    console.error('[main] 通知失败', error)
  }
}

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */

/** 启动时校验已下载文件：缺失/明显非音频（HTML/JSON）时标记为 error，避免恢复播放时报错误码 3。 */
function validateDownloadedFiles(): void {
  let changed = false
  for (const episode of store.raw().episodes) {
    if (episode.download.state !== 'done' || !episode.download.filePath) continue
    let invalid: string | null = null
    try {
      if (!existsSync(episode.download.filePath)) {
        invalid = '本地文件不存在'
      } else {
        const fd = openSync(episode.download.filePath, 'r')
        const head = Buffer.alloc(16)
        const read = readSync(fd, head, 0, 16, 0)
        closeSync(fd)
        const text = head.subarray(0, read).toString('utf8').trimStart()
        if (text.startsWith('<') || text.startsWith('{')) invalid = '本地文件不是音频（可能为错误页面），请重新下载'
      }
    } catch {
      invalid = '本地文件无法读取，请重新下载'
    }
    if (invalid) {
      store.setDownload(episode.id, { state: 'error', error: invalid })
      console.warn('[download] 已下载文件校验失败', episode.id, invalid)
      changed = true
    }
  }
  if (changed) store.flushNow()
}

async function bootstrap(): Promise<void> {
  app.setAppUserModelId(APP_ID)
  Menu.setApplicationMenu(null)

  const userData = app.getPath('userData')
  const downloadDir = defaultDownloadDir()
  try {
    mkdirSync(downloadDir, { recursive: true })
  } catch (error) {
    console.error('[main] 创建下载目录失败', error)
  }

  store = new LibraryStore({
    dataDir: userData,
    downloadDir,
    appVersion: app.getVersion()
  })
  store.load()
  if (shouldSeed()) seedDemoLibrary(store)
  seedDemoTranscript(store)
  // 本地导入单集文件缺失检测（REQ-05-010）
  const missingLocal = store.findMissingLocalImports()
  if (missingLocal.length > 0) store.markLocalImportsMissing(missingLocal)
  applyUiOverrides(store)
  validateDownloadedFiles()
  transcripts = new TranscriptService(store, join(userData, 'data', 'transcripts'))
  localImport = new LocalImportService(store)
  coverCache = new CoverCache(join(userData, 'data', 'covers'))
  noteSync = new NoteSyncService()
  const asrUserData = userData
  const asrStatus = (): ReturnType<typeof getAsrStatus> => getAsrStatus({ userData: asrUserData })
  windowStateStore = new WindowStateStore(join(userData, 'window-state.json'))
  chapterService = new ChapterService({ transcripts, dir: join(userData, 'data', 'chapters') })
  searchService = new SearchService({ store, transcriptCacheDir: transcripts.cacheDir })
  const downloadSpeedLimiter = new SpeedLimiter({
    bytesPerSecond: store.getSettings().downloadSpeedLimitKbps * 1024
  })
  const asrModelDir = join(asrUserData, 'models', 'sensevoice')
  asrModelDownloader = new AsrModelDownloader({
    modelDir: asrModelDir,
    onProgress: (event) => {
      mainWindow?.webContents.send('shiyin:asr:model-progress', event)
    }
  })
  asrManager = new AsrManager({
    getEpisode: (episodeId) => store.getEpisode(episodeId) ?? null,
    status: asrStatus,
    createSession: () => {
      const status = asrStatus()
      if (!status.available) throw new Error(status.message ?? '本地转写不可用')
      const paths = resolveAsrModelPaths({ userData: asrUserData }).paths
      return new TranscriptionSession({
        vad: new SherpaStreamingVad(paths),
        recognizer: new SherpaStreamingRecognizer(paths)
      })
    },
    saveTranscript: (episodeId, cues) => {
      const count = transcripts.saveLocal(episodeId, cues)
      searchService.invalidate()
      return count
    }
  })
  manifest = new DownloadManifest(join(userData, 'data', 'download-manifest.json'))
  manifest.pruneMissing()
  traces = new TraceService({
    store,
    transcripts,
    manifest,
    downloadDir: store.getSettings().downloadDir,
    coverCache,
    getCacheSize: () => session.defaultSession.getCacheSize(),
    clearCache: () => session.defaultSession.clearCache()
  })

  catalog = new ItunesCatalog()
  const feedConditionalCache = new FeedConditionalCache(join(userData, 'data', 'feed-cache.json'))
  feeds = new FeedService({
    conditionalCache: feedConditionalCache,
    store,
    catalog,
    onNewEpisodes: (podcast: Podcast, episodeIds: string[]) => {
      if (podcast.autoDownload) {
        const limit = Math.max(1, podcast.autoDownloadLimit || 1)
        downloads.enqueue(episodeIds.slice(0, limit))
      }
      notify(
        store.getSettings().locale === 'en-US' ? 'New episodes' : '有新单集了',
        store.getSettings().locale === 'en-US'
          ? `${podcast.title}: ${episodeIds.length} new episode(s)`
          : `${podcast.title}：新增 ${episodeIds.length} 集`
      )
      broadcastSnapshot()
    },
    onFeedFailure: (podcast: Podcast) => {
      notify(
        store.getSettings().locale === 'en-US' ? 'Feed may be dead' : '订阅源可能已失效',
        store.getSettings().locale === 'en-US'
          ? `${podcast.title} failed to refresh repeatedly`
          : `${podcast.title} 连续刷新失败，请检查订阅源`
      )
    }
  })

  downloads = new DownloadManager({
    manifest,
    scheduleGuard: () => {
      const settings = store.getSettings()
      if (!settings.downloadScheduleEnabled) return null
      let onBatteryPower: boolean | null = null
      try {
        onBatteryPower = powerMonitor.isOnBatteryPower()
      } catch {
        onBatteryPower = null
      }
      const evaluation = evaluateDownloadSchedule(
        {
          enabled: true,
          startHour: settings.downloadScheduleStartHour,
          endHour: settings.downloadScheduleEndHour,
          requireCharging: settings.downloadScheduleRequireCharging
        },
        { now: new Date(), onBatteryPower }
      )
      return { allowed: evaluation.allowed, reason: evaluation.reason }
    },
    store,
    onChange: () => {
      broadcastSnapshot()
    },
    onProgress: (episodeId, received, total, state) => {
      emitEvent({ type: 'download-progress', episodeId, received, total, state })
    },
    onComplete: (episode, podcast) => {
      notify(
        store.getSettings().locale === 'en-US' ? 'Download complete' : '下载完成',
        `${podcast?.title ?? ''} · ${episode.title}`
      )
      broadcastSnapshot()
      applyRetention()
    },
    limiter: downloadSpeedLimiter,
    onFailed: (episode, podcast, message) => {
      notify(
        store.getSettings().locale === 'en-US' ? 'Download failed' : '下载失败',
        `${podcast?.title ?? ''} · ${episode.title}：${message}`
      )
      broadcastSnapshot()
    }
  })

  miniPlayer = new MiniPlayerWindow({
    preloadPath: join(__dirname, '../preload/index.js'),
    rendererHtmlPath: join(__dirname, '../renderer/index.html'),
    devUrl: process.env['ELECTRON_RENDERER_URL'],
    onCommand: (command, seekTo) => emitEvent({ type: 'command', command, seekTo }),
    onShowMain: () => showMainWindow()
  })

  registerIpcHandlers({
    store,
    catalog,
    feeds,
    downloads,
    getSnapshot,
    broadcastSnapshot,
    emit: emitEvent,
    getWindow: () => mainWindow,
    closeWindow: () => requestCloseWindow(),
    getManifest: () => manifest,
    appVersion: app.getVersion(),
    onSettingsChanged: () => {
      syncGlobalShortcuts()
      applyRetention()
      downloadSpeedLimiter.setLimit(store.getSettings().downloadSpeedLimitKbps * 1024)
      // 下载计划可能因设置变化而放开/收紧，立即重试排队任务
      setTimeout(() => downloads?.pumpNow(), 0)
    },
    miniWindow: miniPlayer,
    transcripts,
    localImport,
    traces: () => traces,
    covers: coverCache,
    noteSync,
    asr: { manager: asrManager, downloader: asrModelDownloader },
    search: searchService,
    chapters: chapterService
  })

  applyRetention()

  registerCustomProtocol()
  autoBackup = new AutoBackupService({
    dataDir: app.getPath('userData'),
    getSettings: () => store.getSettings()
  })
  autoBackup.start()
  configureSession()
  createWindow()
  createTray()
  startRefreshScheduler()
  // 下载计划：窗口边界/电源状态变化时重新尝试（REQ-05-009）。
  const scheduleTimer = setInterval(() => {
    if (downloads && downloads.status().pending > 0) downloads.pumpNow()
  }, 30_000)
  app.on('before-quit', () => clearInterval(scheduleTimer))
  try {
    powerMonitor.on('on-ac', () => downloads.pumpNow())
    powerMonitor.on('on-battery', () => downloads.pumpNow())
  } catch {
    /* 电源状态不可用时忽略 */
  }
  syncGlobalShortcuts()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
    else showMainWindow()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && !store.getSettings().closeToTray) app.quit()
  })
}

function configureSession(): void {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    // 本地优先客户端不需要摄像头/麦克风/通知等网页权限（通知由主进程发）
    const allowed = permission === 'clipboard-read'
    callback(allowed)
  })
  // E2E 离线场景（G7 M-08）：拦截所有外部 http(s)，仅放行 localhost 测试服务器。
  // 生产环境不设置该变量，因此不会改变真实网络行为。
  if (process.env.SHIYIN_E2E_OFFLINE === '1') {
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      const url = details.url
      const localAllowed = /^https?:\/\/(127\.0\.0\.1|localhost)([:/])/i.test(url)
      if (/^https?:/i.test(url) && !localAllowed) {
        callback({ cancel: true })
        return
      }
      callback({})
    })
  }
}

/* ------------------------------------------------------------------ */
/* 自定义协议：只允许读取下载目录内的文件（本地音频播放）               */
/* ------------------------------------------------------------------ */

function registerCustomProtocol(): void {
  protocol.handle(CUSTOM_SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      // 远程音频代理：shiyin-media://remote/<encodeURIComponent(http(s) URL)>
      // 目的：带浏览器 UA/Referer 转发，兼容喜马拉雅等对来源做校验的源站；支持 Range/seek。
      if (url.hostname === 'remote') {
        const target = decodeURIComponent(url.pathname.replace(/^\//, ''))
        let targetUrl: URL
        try {
          targetUrl = new URL(target)
        } catch {
          return new Response('invalid url', { status: 400 })
        }
        if (targetUrl.protocol !== 'http:' && targetUrl.protocol !== 'https:') {
          return new Response('forbidden protocol', { status: 403 })
        }
        const proxiedUrl = normalizeXimalayaAudioUrl(targetUrl.toString())
        const range = request.headers.get('range')
        try {
          let upstream: Response | null = null
          for (const profile of mediaHeaderProfiles(targetUrl)) {
            const headers = new Headers(profile.headers)
            if (range) headers.set('range', range)
            const response = await net.fetch(proxiedUrl, { headers, redirect: 'follow' })
            if (response.ok || response.status === 206) {
              upstream = response
              break
            }
            try {
              await response.body?.cancel()
            } catch {
              /* ignore */
            }
            upstream = response
          }
          if (!upstream) throw new Error('no header profile succeeded')
          const responseHeaders = new Headers()
          for (const name of ['content-type', 'content-length', 'accept-ranges', 'content-range', 'last-modified', 'etag']) {
            const value = upstream.headers.get(name)
            if (value) responseHeaders.set(name, value)
          }
          // 自定义协议跨源供 <audio>/Web Audio 使用
          responseHeaders.set('access-control-allow-origin', '*')
          responseHeaders.set('cache-control', 'no-store')
          return new Response(upstream.body, { status: upstream.status, headers: responseHeaders })
        } catch (error) {
          console.error('[media-proxy] fetch failed', targetUrl.hostname, error)
          return new Response('upstream fetch failed', { status: 502 })
        }
      }
      // 封面缓存：shiyin-media://cover/<文件名>（REQ-05-011）
      if (url.hostname === 'cover') {
        const encoded = url.pathname.replace(/^\//, '')
        const fileName = decodeURIComponent(encoded)
        if (!fileName || fileName !== require('node:path').basename(fileName)) {
          return new Response('forbidden', { status: 403 })
        }
        const coverPath = join(coverCache.dir, fileName)
        if (!existsSync(coverPath)) return new Response('not found', { status: 404 })
        return await net.fetch(pathToFileURL(coverPath).toString())
      }
      const encodedPath = url.pathname.replace(/^\//, '')
      const filePath = decodeURIComponent(encodedPath)
      if (!filePath) return new Response('missing path', { status: 400 })
      // 下载目录内 + 库中记录过的历史下载文件（下载目录变更后仍可播放）
      if (!isAllowedLocalFile(store, filePath, [app.getPath('userData')])) {
        return new Response('forbidden', { status: 403 })
      }
      const resolved = resolve(filePath)
      if (!existsSync(resolved)) return new Response('not found', { status: 404 })
      // 本地音频：显式返回大小/类型/CORS（Web Audio 与 seek 需要，见 docs/19）
      const stats = statSync(resolved)
      const ext = resolved.toLowerCase().split('.').pop() ?? ''
      const mime =
        ext === 'mp3'
          ? 'audio/mpeg'
          : ext === 'm4a' || ext === 'mp4' || ext === 'm4b'
            ? 'audio/mp4'
            : ext === 'flac'
              ? 'audio/flac'
              : ext === 'ogg' || ext === 'opus'
                ? 'audio/ogg'
                : ext === 'wav'
                  ? 'audio/wav'
                  : 'application/octet-stream'
      // 用文件头修正 MIME（扩展名/内容不一致时避免解码错误）
      let sniffedMime = mime
      try {
        const fd = openSync(resolved, 'r')
        const head = Buffer.alloc(16)
        const read = readSync(fd, head, 0, 16, 0)
        closeSync(fd)
        sniffedMime = sniffAudioMime(head.subarray(0, read), mime)
      } catch {
        /* ignore */
      }
      const response = await net.fetch(pathToFileURL(resolved).toString())
      const headers = new Headers(response.headers)
      headers.set('Content-Type', sniffedMime)
      headers.set('Content-Length', String(stats.size))
      headers.set('Accept-Ranges', 'bytes')
      headers.set('Access-Control-Allow-Origin', '*')
      return new Response(response.body, { status: response.status, headers })
    } catch (error) {
      console.error('[protocol] shiyin-media 失败', error)
      return new Response('bad request', { status: 400 })
    }
  })
}

/* ------------------------------------------------------------------ */
/* 窗口                                                                */
/* ------------------------------------------------------------------ */

function saveWindowStateNow(): void {
  const window = mainWindow
  if (!window || window.isDestroyed()) return
  try {
    windowStateStore.saveMain(window.getNormalBounds(), window.isMaximized())
  } catch (error) {
    console.error('[window-state] save failed', error)
  }
}

function createWindow(): void {
  // 窗口位置/大小记忆（REQ-11-007）：多显示器下校验可见性，否则回退主屏居中
  const savedMain = windowStateStore.read().main
  const workAreas = (screen?.getAllDisplays?.() ?? []).map((display) => display.workArea)
  const restored = resolveRestoredBounds(savedMain, workAreas)
  mainWindow = new BrowserWindow({
    x: restored.x,
    y: restored.y,
    width: restored.width,
    height: restored.height,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    frame: false,
    backgroundColor: '#0b0e14',
    title: APP_NAME,
    icon: appIcon(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: false,
      spellcheck: false
    }
  })

  const saveWindowState = (): void => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized()) return
    if (windowSaveTimer) clearTimeout(windowSaveTimer)
    windowSaveTimer = null
    windowStateStore.saveMain(mainWindow.getNormalBounds(), mainWindow.isMaximized())
  }
  const scheduleWindowStateSave = (): void => {
    if (windowSaveTimer) clearTimeout(windowSaveTimer)
    windowSaveTimer = setTimeout(saveWindowState, 400)
  }

  mainWindow.on('ready-to-show', () => {
    if (!mainWindow) return
    if (savedMain?.maximized) mainWindow.maximize()
    mainWindow.show()
    const elapsed = Date.now() - processStartedAt
    console.log(`[perf] window-ready ${elapsed}ms`)
  })

  // 关闭按钮探针（自动化回归；仅 SHIYIN_CLOSE_PROBE=1）
  if (process.env.SHIYIN_CLOSE_PROBE === '1') {
    mainWindow.once('ready-to-show', () => {
      setTimeout(() => {
        void (async () => {
          const win = mainWindow
          if (!win) return
          const rect = (await win.webContents.executeJavaScript(
            "(() => { const el = document.querySelector('.window-close'); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()",
            true
          )) as { x: number; y: number } | null
          if (!rect) {
            console.log('[close-probe] no-button')
            app.exit(2)
            return
          }
          await win.webContents.executeJavaScript("window.__probeClicked = false; document.querySelector('.window-close').addEventListener('click', () => { window.__probeClicked = true })", true)
          win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(rect.x), y: Math.round(rect.y), button: 'left', clickCount: 1 })
          win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(rect.x), y: Math.round(rect.y), button: 'left', clickCount: 1 })
          setTimeout(async () => {
            const clicked = (await win.webContents.executeJavaScript('window.__probeClicked === true', true)) as boolean
            if (!clicked) await win.webContents.executeJavaScript('window.api.window.close()', true)
            setTimeout(() => {
              const visible = mainWindow?.isVisible() ?? false
              const destroyed = mainWindow?.isDestroyed() ?? true
              console.log(`[close-probe] clicked=${clicked} visible=${visible} destroyed=${destroyed} logs=${mainLogs().length}`)
              app.exit(0)
            }, 1200)
          }, 300)
        })()
      }, 800)
    })
  }
  mainWindow.on('resize', scheduleWindowStateSave)
  mainWindow.on('move', scheduleWindowStateSave)
  mainWindow.on('maximize', scheduleWindowStateSave)
  mainWindow.on('unmaximize', scheduleWindowStateSave)
  mainWindow.on('close', saveWindowState)

  mainWindow.on('close', (event) => {
    if (quitting) return
    if (store.getSettings().closeToTray && tray) {
      event.preventDefault()
      requestCloseWindow()
    }
  })

  // 备份恢复探针（仅 SHIYIN_BACKUP_PROBE=1；自动化验证 list/restore）
  if (process.env.SHIYIN_BACKUP_PROBE === '1') {
    mainWindow.once('ready-to-show', () => {
      setTimeout(() => {
        void (async () => {
          const win = mainWindow
          if (!win) return
          const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
          let ready = false
          for (let index = 0; index < 40; index += 1) {
            ready = (await win.webContents.executeJavaScript('Boolean(window.__shiyinTest && window.__shiyinTest.backupList)', true)) as boolean
            if (ready) break
            await sleep(250)
          }
          if (!ready) {
            console.log('[backup-probe] FAIL hook')
            app.exit(2)
            return
          }
          const list = (await win.webContents.executeJavaScript('window.__shiyinTest.backupList()', true)) as Array<{ fileName: string; kind: string; schemaVersion: number | null }>
          const target = list.find((entry) => entry.kind === 'auto' && entry.schemaVersion === 5)
          if (!target) {
            console.log('[backup-probe] FAIL no-auto-backup ' + JSON.stringify(list))
            app.exit(1)
            return
          }
          const result = (await win.webContents.executeJavaScript(
            `window.__shiyinTest.backupRestore(${JSON.stringify(target.fileName)})`,
            true
          )) as { ok: boolean; safetyBackup: string }
          const library = JSON.parse(readFileSync(join(app.getPath('userData'), 'library.json'), 'utf8')) as { schemaVersion?: number }
          const ok = result.ok && library.schemaVersion === 5
          const summary = (await win.webContents.executeJavaScript('window.__shiyinTest.diagnosticsSummary()', true)) as string
          const summaryOk = typeof summary === 'string' && summary.includes('拾音诊断摘要')
          console.log('[backup-probe] ' + JSON.stringify({ ok: ok && summaryOk, target: target.fileName, result, schemaVersion: library.schemaVersion, summaryFirstLine: summary.split('\\n')[0] }))
          app.exit(ok ? 0 : 1)
        })()
      }, 800)
    })
  }

  // 高 DPI / 多显示器探针（G7 M-06 自动化辅助；仅设置 SHIYIN_WINDOW_PROBE 时启用）
  const probePath = process.env.SHIYIN_WINDOW_PROBE
  if (probePath) {
    mainWindow.once('ready-to-show', () => {
      setTimeout(() => {
        void (async () => {
          const win = mainWindow
          if (!win || win.isDestroyed()) return
          let devicePixelRatio: number | null = null
          try {
            devicePixelRatio = (await win.webContents.executeJavaScript('window.devicePixelRatio', true)) as number
          } catch {
            devicePixelRatio = null
          }
          const payload = {
            version: app.getVersion(),
            generatedAt: new Date().toISOString(),
            platform: process.platform,
            devicePixelRatio,
            bounds: win.getBounds(),
            normalBounds: win.getNormalBounds(),
            maximized: win.isMaximized(),
            displays: screen.getAllDisplays().map((display) => ({
              id: display.id,
              bounds: display.bounds,
              workArea: display.workArea,
              scaleFactor: display.scaleFactor,
              primary: display.id === screen.getPrimaryDisplay().id
            })),
            saved: windowStateStore.read().main
          }
          try {
            writeFileSync(probePath, JSON.stringify(payload, null, 2), 'utf8')
          } finally {
            app.quit()
          }
        })()
      }, 600)
    })
  }

  mainWindow.on('closed', () => {
    mainWindow = null
    if (windowSaveTimer) clearTimeout(windowSaveTimer)
    windowSaveTimer = null
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  // 显示器拔插/分辨率变化：窗口若已不可见，移回主屏居中（REQ-11-007）
  screen?.on?.('display-removed', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    const areas = (screen.getAllDisplays?.() ?? []).map((display) => display.workArea)
    const current = mainWindow.getBounds()
    const restoredNow = resolveRestoredBounds(current, areas)
    if (restoredNow.x !== current.x || restoredNow.y !== current.y || restoredNow.width !== current.width || restoredNow.height !== current.height) {
      mainWindow.setBounds(restoredNow)
    }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  const initialView = process.env.SHIYIN_SCREENSHOT_VIEW || process.env.SHIYIN_INITIAL_VIEW
  const initialPodcastId = process.env.SHIYIN_SCREENSHOT_PODCAST
  const initialEpisodeId = process.env.SHIYIN_SCREENSHOT_EPISODE
  const initialPlaylistId = process.env.SHIYIN_SCREENSHOT_PLAYLIST
  const query: Record<string, string> = {}
  if (initialView) query.view = initialView
  if (initialPodcastId) query.podcastId = initialPodcastId
  if (initialEpisodeId) query.episodeId = initialEpisodeId
  if (initialPlaylistId) query.playlistId = initialPlaylistId
  if (process.env.SHIYIN_E2E === '1' || process.env.SHIYIN_A11Y === '1' || process.env.SHIYIN_TEST_HOOK === '1') query.test = '1'
  if (process.env.SHIYIN_SCREENSHOT_TRANSCRIPT) query.transcript = process.env.SHIYIN_SCREENSHOT_TRANSCRIPT
  if (process.env.SHIYIN_SCREENSHOT_QUOTE === '1') query.quote = '1'
  if (process.env.SHIYIN_SCREENSHOT_CARD === '1') query.card = '1'
  if (process.env.SHIYIN_SCREENSHOT_CUE) query.cue = process.env.SHIYIN_SCREENSHOT_CUE
  if (process.env.SHIYIN_SCREENSHOT_PICKS) query.picks = process.env.SHIYIN_SCREENSHOT_PICKS
  if (process.env.SHIYIN_SCREENSHOT_SCROLL) query.scroll = process.env.SHIYIN_SCREENSHOT_SCROLL
  if (process.env.SHIYIN_SCREENSHOT_REGION) query.region = process.env.SHIYIN_SCREENSHOT_REGION
  if (process.env.SHIYIN_SCREENSHOT_SEARCH_RUN === '1') query.run = '1'
  if (process.env.SHIYIN_SCREENSHOT_TRACES === '1') query.traces = '1'
  if (process.env.SHIYIN_SCREENSHOT_SEARCH) query.search = process.env.SHIYIN_SCREENSHOT_SEARCH
  if (process.env.SHIYIN_SCREENSHOT_SECTION) query.section = process.env.SHIYIN_SCREENSHOT_SECTION
  if (process.env.SHIYIN_SCREENSHOT_CAPABILITY) query.capability = process.env.SHIYIN_SCREENSHOT_CAPABILITY
  if (!app.isPackaged && devUrl) {
    const search = new URLSearchParams(query).toString()
    void mainWindow.loadURL(search ? `${devUrl}?${search}` : devUrl)
  } else if (Object.keys(query).length > 0) {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'), { query })
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  if (SCREENSHOT_PATH) {
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        void captureScreenshot(SCREENSHOT_PATH)
      }, SCREENSHOT_DELAY)
    })
  }

  // 渲染进程崩溃恢复（REQ-15-006）：自动重载窗口，最多 3 次
  installCrashRecovery(mainWindow)

  if (process.env.SHIYIN_E2E === '1') {
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        void runE2E()
      }, 1200)
    })
  }

  // 可访问性审计（G6）：SHIYIN_A11Y=1 时逐视图运行 axe-core 后退出
  if (process.env.SHIYIN_A11Y === '1') {
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        void (async () => {
          if (!mainWindow) {
            app.exit(1)
            return
          }
          const ok = await runA11yAudit({ window: mainWindow })
          setTimeout(() => app.exit(ok ? 0 : 1), 300)
        })()
      }, 1500)
    })
  }
}

let crashReloads = 0

/** 渲染进程崩溃 → 自动重载窗口（REQ-15-006）。 */
function installCrashRecovery(window: BrowserWindow): void {
  window.webContents.on('render-process-gone', (_event, details) => {
    console.error(`[main] 渲染进程退出 reason=${details.reason} exitCode=${details.exitCode}`)
    if (quitting || details.reason === 'clean-exit') return
    crashReloads += 1
    if (crashReloads > 3) {
      console.error('[main] 渲染进程连续崩溃，停止自动恢复')
      return
    }
    setTimeout(() => {
      if (!window.isDestroyed()) {
        console.log(`[main] 自动重载渲染窗口（第 ${crashReloads} 次）`)
        window.reload()
      }
    }, 300)
  })
}

/** E2E 冒烟：驱动真实渲染进程（播放 / 崩溃恢复）。 */
async function runE2E(): Promise<void> {
  if (!mainWindow) {
    console.error('[e2e] FAIL 缺少主窗口')
    quitting = true
    app.exit(1)
    return
  }
  let passed = false
  try {
    if (process.env.SHIYIN_CRASH_TEST === '1') {
      passed = await runCrashRecoverySelfTest({ window: mainWindow, store })
    } else {
      const audioUrl = process.env.SHIYIN_TEST_AUDIO_URL
      if (!audioUrl) {
        console.error('[e2e] FAIL 缺少 SHIYIN_TEST_AUDIO_URL')
      } else {
        passed = await runPlaybackSelfTest({ window: mainWindow, store, audioUrl })
      }
    }
  } catch (error) {
    console.error('[e2e] FAIL 异常', error)
  } finally {
    store.flushNow()
    quitting = true
    app.exit(passed ? 0 : 1)
  }
}

async function captureScreenshot(target: string): Promise<void> {
  try {
    // 迷你播放器专用截图：只截迷你窗口，注入演示播放状态
    if (process.env.SHIYIN_SCREENSHOT_MINI === '1' && miniPlayer) {
      miniPlayer.push(demoBroadcast())
      miniPlayer.open()
      await new Promise((resolveSleep) => setTimeout(resolveSleep, 2000))
      const miniWindow = miniPlayer.getWindow()
      if (miniWindow) {
        const miniImage = await miniWindow.webContents.capturePage()
        writeFileSync(target, miniImage.toPNG())
        console.log(`[screenshot] 已保存 ${target}`)
      }
      return
    }

    if (!mainWindow) return
    const image = await mainWindow.webContents.capturePage()
    writeFileSync(target, image.toPNG())
    console.log(`[screenshot] 已保存 ${target}`)
  } catch (error) {
    console.error('[screenshot] 失败', error)
  } finally {
    quitting = true
    app.quit()
  }
}

/** 截图脚本用的演示播放状态（不产生真实播放，仅用于渲染迷你窗口）。 */
function demoBroadcast(): PlayerBroadcast {
  const settings = store.getSettings()
  const podcast = store.getPodcasts()[0]
  const episode = podcast ? store.getEpisodesOf(podcast.id)[0] : undefined
  return {
    hasEpisode: Boolean(episode),
    episodeId: episode?.id ?? null,
    title: episode?.title ?? '还没有正在播放的单集',
    podcastTitle: podcast?.title ?? '',
    imageUrl: episode?.imageUrl ?? podcast?.imageUrl ?? '',
    playing: Boolean(episode),
    buffering: false,
    position: 1234,
    duration: episode?.durationSec ?? 2880,
    rate: settings.playbackRate,
    muted: settings.muted,
    error: null,
    theme: settings.theme,
    locale: settings.locale,
    accent: settings.accent
  }
}

function showMainWindow(): void {
  if (!mainWindow) {
    createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

/* ------------------------------------------------------------------ */
/* 托盘                                                                */
/* ------------------------------------------------------------------ */

function createTray(): void {
  const trayIconPath = resourcePath('tray.png')
  const image = existsSync(trayIconPath) ? nativeImage.createFromPath(trayIconPath) : appIcon().resize({ width: 16, height: 16 })
  try {
    tray = new Tray(image)
  } catch (error) {
    console.error('[main] 托盘创建失败', error)
    return
  }
  tray.setToolTip(APP_NAME)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `打开 ${APP_NAME}`, click: () => showMainWindow() },
      { type: 'separator' },
      { label: '播放 / 暂停', click: () => emitEvent({ type: 'command', command: 'play-pause' }) },
      { label: '上一集', click: () => emitEvent({ type: 'command', command: 'prev' }) },
      { label: '下一集', click: () => emitEvent({ type: 'command', command: 'next' }) },
      { type: 'separator' },
      { label: '迷你播放器', click: () => miniPlayer?.toggle() },
      { type: 'separator' },
      {
        label: '退出',
        click: () => {
          quitting = true
          app.quit()
        }
      }
    ])
  )
  tray.on('click', () => showMainWindow())
}

/* ------------------------------------------------------------------ */
/* 全局媒体键（REQ-11-002）                                            */
/* ------------------------------------------------------------------ */

/**
 * 注册系统级媒体键，转发为与播放器相同的 command 事件。
 * 默认关闭（避免抢占其他播放器）；可在设置中开启。注册失败时记录日志，
 * 不阻断启动（例如被 Spotify 等占用）。
 */
function syncGlobalShortcuts(): void {
  try {
    globalShortcut.unregisterAll()
  } catch (error) {
    console.error('[shortcut] 注销失败', error)
  }
  if (!store.getSettings().globalShortcuts) return
  const bindings: Array<[string, AppEvent & { type: 'command' }]> = [
    ['MediaPlayPause', { type: 'command', command: 'play-pause' }],
    ['MediaNextTrack', { type: 'command', command: 'next' }],
    ['MediaPreviousTrack', { type: 'command', command: 'prev' }],
    ['MediaStop', { type: 'command', command: 'play-pause' }]
  ]
  let registered = 0
  for (const [accelerator, event] of bindings) {
    try {
      const ok = globalShortcut.register(accelerator, () => emitEvent(event))
      if (ok) registered += 1
      else console.warn(`[shortcut] 注册失败（可能被占用）：${accelerator}`)
    } catch (error) {
      console.error(`[shortcut] 注册异常：${accelerator}`, error)
    }
  }
  console.log(`[shortcut] 已注册 ${registered}/${bindings.length} 个全局媒体键`)
}

/* ------------------------------------------------------------------ */
/* 定时刷新（REQ-02-007 基础版：全局间隔，不做 WiFi 限制——桌面端无意义）*/
/* ------------------------------------------------------------------ */

function startRefreshScheduler(): void {
  if (refreshTimer) clearInterval(refreshTimer)
  refreshTimer = setInterval(() => {
    const settings = store.getSettings()
    const interval = settings.refreshIntervalMin
    if (!interval || interval <= 0) return
    if (quitting) return
    void feeds
      .refreshStale(interval)
      .then((result) => {
        if (result.updated > 0) broadcastSnapshot()
      })
      .catch((error) => {
        console.error('[main] 定时刷新失败', error)
      })
  }, 60_000)
  if (typeof refreshTimer === 'object' && refreshTimer && 'unref' in refreshTimer) refreshTimer.unref()
}

/* ------------------------------------------------------------------ */
/* 退出清理                                                            */
/* ------------------------------------------------------------------ */

app.on('before-quit', () => {
  quitting = true
  if (refreshTimer) {
    clearInterval(refreshTimer)
    refreshTimer = null
  }
  try {
    globalShortcut.unregisterAll()
  } catch (error) {
    console.error('[main] 注销全局快捷键失败', error)
  }
  try {
    miniPlayer?.destroy()
  } catch (error) {
    console.error('[main] 销毁迷你播放器失败', error)
  }
  try {
    downloads?.dispose()
  } catch (error) {
    console.error('[main] 关闭下载管理器失败', error)
  }
  try {
    store?.flushNow()
  } catch (error) {
    console.error('[main] 退出前写盘失败', error)
  }
})

app.on('will-quit', () => {
  autoBackup?.stop()
  tray?.destroy()
  tray = null
})

process.on('uncaughtException', (error) => {
  console.error('[main] 未捕获异常', error)
})

process.on('unhandledRejection', (reason) => {
  console.error('[main] 未处理的 Promise 拒绝', reason)
})
