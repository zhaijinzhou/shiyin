import { BrowserWindow, Menu, Tray, app, globalShortcut, nativeImage, powerMonitor, protocol, screen, session, shell } from 'electron'
import { closeSync, existsSync, mkdirSync, openSync, readSync } from 'node:fs'
import { join } from 'node:path'
import { APP_ID, APP_NAME, IPC, type AppEvent, type LibrarySnapshot, type Podcast } from '@shared/contracts'
import { AutoBackupService } from './backup/auto-backup'
import { ItunesCatalog } from './catalog/itunes'
import { ChapterService } from './chapter-service'
import { CoverCache } from './cover-cache'
import { DownloadManager } from './download/downloader'
import { DownloadManifest } from './download/manifest'
import { retentionFromSettings, selectRetentionEvictions } from './download/retention'
import { evaluateDownloadSchedule } from './download/schedule'
import { SpeedLimiter } from './download/speed-limit'
import { FeedConditionalCache } from './feed/conditional-cache'
import { FeedService } from './feed/service'
import { registerIpcHandlers } from './ipc'
import { LocalImportService } from './local-import'
import { installLogCapture } from './logging'
import { MiniPlayerWindow } from './mini-window'
import { NoteSyncService } from './notes/sync'
import { applyUiOverrides, buildInitialWindowQuery, installAutomationProbes } from './probes'
import { CUSTOM_SCHEME, registerCustomProtocol } from './protocol'
import { SearchService } from './search-service'
import { seedDemoLibrary, seedDemoTranscript, shouldSeed } from './seed'
import { LibraryStore } from './store/library-store'
import { TraceService } from './traces'
import { AsrManager } from './transcribe/manager'
import { AsrModelDownloader } from './transcribe/model-download'
import { SherpaStreamingRecognizer, SherpaStreamingVad, getAsrStatus, resolveAsrModelPaths } from './transcribe/sherpa'
import { TranscriptionSession } from './transcribe/streaming'
import { TranscriptService } from './transcript-service'
import { createAppTray, showDesktopNotification, syncGlobalShortcuts } from './tray'
import { WindowStateStore, resolveRestoredBounds } from './window-state'

/**
 * 主进程入口（ADR-001 / ADR-004）。
 *
 * 启动顺序：单实例锁 → 自定义协议注册 → ready 后初始化数据仓 → 服务 → IPC → 窗口 → 托盘 → 定时刷新。
 * 退出顺序：before-quit 标记 → 数据 flush → 下载中断（保留 .part）。
 */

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
let crashReloads = 0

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

function getSnapshot(): LibrarySnapshot {
  return store.snapshot()
}

function broadcastSnapshot(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.webContents.send(IPC.snapshotPush, getSnapshot())
}

function emitEvent(event: AppEvent): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.webContents.send(IPC.eventPush, event)
}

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

function notify(title: string, body: string): void {
  showDesktopNotification(store, resourcePath('icon.png'), title, body)
}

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

  store = new LibraryStore({ dataDir: userData, downloadDir, appVersion: app.getVersion() })
  store.load()
  if (shouldSeed()) seedDemoLibrary(store)
  seedDemoTranscript(store)
  const missingLocal = store.findMissingLocalImports()
  if (missingLocal.length > 0) store.markLocalImportsMissing(missingLocal)
  applyUiOverrides(store)
  validateDownloadedFiles()

  transcripts = new TranscriptService(store, join(userData, 'data', 'transcripts'))
  localImport = new LocalImportService(store)
  coverCache = new CoverCache(join(userData, 'data', 'covers'))
  noteSync = new NoteSyncService()
  windowStateStore = new WindowStateStore(join(userData, 'window-state.json'))
  chapterService = new ChapterService({ transcripts, dir: join(userData, 'data', 'chapters') })
  searchService = new SearchService({ store, transcriptCacheDir: transcripts.cacheDir })

  const downloadSpeedLimiter = new SpeedLimiter({
    bytesPerSecond: store.getSettings().downloadSpeedLimitKbps * 1024
  })
  const asrStatus = (): ReturnType<typeof getAsrStatus> => getAsrStatus({ userData })
  asrModelDownloader = new AsrModelDownloader({
    modelDir: join(userData, 'models', 'sensevoice'),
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
      const paths = resolveAsrModelPaths({ userData }).paths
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
  feeds = new FeedService({
    conditionalCache: new FeedConditionalCache(join(userData, 'data', 'feed-cache.json')),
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
    onChange: () => broadcastSnapshot(),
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
      syncGlobalShortcuts(store, emitEvent)
      applyRetention()
      downloadSpeedLimiter.setLimit(store.getSettings().downloadSpeedLimitKbps * 1024)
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
  registerCustomProtocol({ store, coverCache })
  autoBackup = new AutoBackupService({
    dataDir: app.getPath('userData'),
    getSettings: () => store.getSettings()
  })
  autoBackup.start()
  configureSession()
  createWindow()
  tray = createAppTray({
    trayIconPath: resourcePath('tray.png'),
    fallbackIcon: appIcon,
    onShowMain: () => showMainWindow(),
    onCommand: (command) => emitEvent({ type: 'command', command }),
    onToggleMini: () => miniPlayer?.toggle(),
    onQuit: () => {
      quitting = true
      app.quit()
    }
  })
  startRefreshScheduler()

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
  syncGlobalShortcuts(store, emitEvent)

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
    callback(permission === 'clipboard-read')
  })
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
      sandbox: true,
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
    console.log(`[perf] window-ready ${Date.now() - processStartedAt}ms`)
  })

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
  mainWindow.on('closed', () => {
    mainWindow = null
    if (windowSaveTimer) clearTimeout(windowSaveTimer)
    windowSaveTimer = null
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  screen?.on?.('display-removed', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    const areas = (screen.getAllDisplays?.() ?? []).map((display) => display.workArea)
    const current = mainWindow.getBounds()
    const restoredNow = resolveRestoredBounds(current, areas)
    if (
      restoredNow.x !== current.x ||
      restoredNow.y !== current.y ||
      restoredNow.width !== current.width ||
      restoredNow.height !== current.height
    ) {
      mainWindow.setBounds(restoredNow)
    }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  const query = buildInitialWindowQuery()
  if (!app.isPackaged && devUrl) {
    const search = new URLSearchParams(query).toString()
    void mainWindow.loadURL(search ? `${devUrl}?${search}` : devUrl)
  } else if (Object.keys(query).length > 0) {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'), { query })
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  installCrashRecovery(mainWindow)
  installAutomationProbes({
    window: mainWindow,
    store,
    miniPlayer,
    windowStateStore,
    markQuitting: () => {
      quitting = true
    }
  })
}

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

function showMainWindow(): void {
  if (!mainWindow) {
    createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function startRefreshScheduler(): void {
  if (refreshTimer) clearInterval(refreshTimer)
  refreshTimer = setInterval(() => {
    const settings = store.getSettings()
    const interval = settings.refreshIntervalMin
    if (!interval || interval <= 0 || quitting) return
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
