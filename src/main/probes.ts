import { BrowserWindow, app, screen } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PlayerBroadcast } from '@shared/contracts'
import { runA11yAudit, runCrashRecoverySelfTest, runPlaybackSelfTest } from './e2e'
import { mainLogs } from './logging'
import type { MiniPlayerWindow } from './mini-window'
import type { LibraryStore } from './store/library-store'
import type { WindowStateStore } from './window-state'

const SCREENSHOT_PATH = process.env.SHIYIN_SCREENSHOT
const SCREENSHOT_DELAY = Number(process.env.SHIYIN_SCREENSHOT_DELAY ?? '3200')

/** 从环境变量拼装初始视图/自动化查询参数；生产无环境变量时返回空对象。 */
export function buildInitialWindowQuery(): Record<string, string> {
  const query: Record<string, string> = {}
  const initialView = process.env.SHIYIN_SCREENSHOT_VIEW || process.env.SHIYIN_INITIAL_VIEW
  if (initialView) query.view = initialView
  if (process.env.SHIYIN_SCREENSHOT_PODCAST) query.podcastId = process.env.SHIYIN_SCREENSHOT_PODCAST
  if (process.env.SHIYIN_SCREENSHOT_EPISODE) query.episodeId = process.env.SHIYIN_SCREENSHOT_EPISODE
  if (process.env.SHIYIN_SCREENSHOT_PLAYLIST) query.playlistId = process.env.SHIYIN_SCREENSHOT_PLAYLIST
  if (process.env.SHIYIN_E2E === '1' || process.env.SHIYIN_A11Y === '1' || process.env.SHIYIN_TEST_HOOK === '1') {
    query.test = '1'
  }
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
  return query
}

/** 界面维度的确定性覆盖（仅用于自动化截图/验收脚本，通过环境变量显式开启）。 */
export function applyUiOverrides(target: LibraryStore): void {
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

/**
 * 挂载所有自动化探针（截图 / E2E / a11y / 关窗 / 备份 / 多屏探针）。
 * 均严格受对应环境变量门控，正常用户会话下无任何副作用。
 */
export function installAutomationProbes(deps: {
  window: BrowserWindow
  store: LibraryStore
  miniPlayer: MiniPlayerWindow | null
  windowStateStore: WindowStateStore
  markQuitting: () => void
}): void {
  const { window, store, miniPlayer, windowStateStore, markQuitting } = deps

  if (process.env.SHIYIN_CLOSE_PROBE === '1') {
    window.once('ready-to-show', () => {
      setTimeout(() => {
        void (async () => {
          if (window.isDestroyed()) return
          const rect = (await window.webContents.executeJavaScript(
            "(() => { const el = document.querySelector('.window-close'); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()",
            true
          )) as { x: number; y: number } | null
          if (!rect) {
            console.log('[close-probe] no-button')
            app.exit(2)
            return
          }
          await window.webContents.executeJavaScript(
            "window.__probeClicked = false; document.querySelector('.window-close').addEventListener('click', () => { window.__probeClicked = true })",
            true
          )
          window.webContents.sendInputEvent({
            type: 'mouseDown',
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            button: 'left',
            clickCount: 1
          })
          window.webContents.sendInputEvent({
            type: 'mouseUp',
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            button: 'left',
            clickCount: 1
          })
          setTimeout(async () => {
            const clicked = (await window.webContents.executeJavaScript('window.__probeClicked === true', true)) as boolean
            if (!clicked) await window.webContents.executeJavaScript('window.api.window.close()', true)
            setTimeout(() => {
              const visible = !window.isDestroyed() && window.isVisible()
              const destroyed = window.isDestroyed()
              console.log(`[close-probe] clicked=${clicked} visible=${visible} destroyed=${destroyed} logs=${mainLogs().length}`)
              app.exit(0)
            }, 1200)
          }, 300)
        })()
      }, 800)
    })
  }

  if (process.env.SHIYIN_BACKUP_PROBE === '1') {
    window.once('ready-to-show', () => {
      setTimeout(() => {
        void (async () => {
          if (window.isDestroyed()) return
          const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
          let ready = false
          for (let index = 0; index < 40; index += 1) {
            ready = (await window.webContents.executeJavaScript(
              'Boolean(window.__shiyinTest && window.__shiyinTest.backupList)',
              true
            )) as boolean
            if (ready) break
            await sleep(250)
          }
          if (!ready) {
            console.log('[backup-probe] FAIL hook')
            app.exit(2)
            return
          }
          const list = (await window.webContents.executeJavaScript('window.__shiyinTest.backupList()', true)) as Array<{
            fileName: string
            kind: string
            schemaVersion: number | null
          }>
          const target = list.find((entry) => entry.kind === 'auto' && entry.schemaVersion === 5)
          if (!target) {
            console.log(`[backup-probe] FAIL no-auto-backup ${JSON.stringify(list)}`)
            app.exit(1)
            return
          }
          const result = (await window.webContents.executeJavaScript(
            `window.__shiyinTest.backupRestore(${JSON.stringify(target.fileName)})`,
            true
          )) as { ok: boolean; safetyBackup: string }
          const library = JSON.parse(readFileSync(join(app.getPath('userData'), 'library.json'), 'utf8')) as {
            schemaVersion?: number
          }
          const ok = result.ok && library.schemaVersion === 5
          const summary = (await window.webContents.executeJavaScript(
            'window.__shiyinTest.diagnosticsSummary()',
            true
          )) as string
          const summaryOk = typeof summary === 'string' && summary.includes('拾音诊断摘要')
          console.log(
            `[backup-probe] ${JSON.stringify({
              ok: ok && summaryOk,
              target: target.fileName,
              result,
              schemaVersion: library.schemaVersion,
              summaryFirstLine: summary.split('\n')[0]
            })}`
          )
          app.exit(ok ? 0 : 1)
        })()
      }, 800)
    })
  }

  const probePath = process.env.SHIYIN_WINDOW_PROBE
  if (probePath) {
    window.once('ready-to-show', () => {
      setTimeout(() => {
        void (async () => {
          if (window.isDestroyed()) return
          let devicePixelRatio: number | null = null
          try {
            devicePixelRatio = (await window.webContents.executeJavaScript('window.devicePixelRatio', true)) as number
          } catch {
            devicePixelRatio = null
          }
          const payload = {
            version: app.getVersion(),
            generatedAt: new Date().toISOString(),
            platform: process.platform,
            devicePixelRatio,
            bounds: window.getBounds(),
            normalBounds: window.getNormalBounds(),
            maximized: window.isMaximized(),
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

  if (SCREENSHOT_PATH) {
    window.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        void captureScreenshot({ window, store, miniPlayer, target: SCREENSHOT_PATH, markQuitting })
      }, SCREENSHOT_DELAY)
    })
  }

  if (process.env.SHIYIN_E2E === '1') {
    window.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        void runE2E({ window, store, markQuitting })
      }, 1200)
    })
  }

  if (process.env.SHIYIN_A11Y === '1') {
    window.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        void (async () => {
          if (window.isDestroyed()) {
            app.exit(1)
            return
          }
          const ok = await runA11yAudit({ window })
          setTimeout(() => app.exit(ok ? 0 : 1), 300)
        })()
      }, 1500)
    })
  }
}

async function runE2E(deps: {
  window: BrowserWindow
  store: LibraryStore
  markQuitting: () => void
}): Promise<void> {
  const { window, store, markQuitting } = deps
  let passed = false
  try {
    if (process.env.SHIYIN_CRASH_TEST === '1') {
      passed = await runCrashRecoverySelfTest({ window, store })
    } else {
      const audioUrl = process.env.SHIYIN_TEST_AUDIO_URL
      if (!audioUrl) {
        console.error('[e2e] FAIL 缺少 SHIYIN_TEST_AUDIO_URL')
      } else {
        passed = await runPlaybackSelfTest({ window, store, audioUrl })
      }
    }
  } catch (error) {
    console.error('[e2e] FAIL 异常', error)
  } finally {
    store.flushNow()
    markQuitting()
    app.exit(passed ? 0 : 1)
  }
}

async function captureScreenshot(deps: {
  window: BrowserWindow
  store: LibraryStore
  miniPlayer: MiniPlayerWindow | null
  target: string
  markQuitting: () => void
}): Promise<void> {
  const { window, store, miniPlayer, target, markQuitting } = deps
  try {
    if (process.env.SHIYIN_SCREENSHOT_MINI === '1' && miniPlayer) {
      miniPlayer.push(demoBroadcast(store))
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
    const image = await window.webContents.capturePage()
    writeFileSync(target, image.toPNG())
    console.log(`[screenshot] 已保存 ${target}`)
  } catch (error) {
    console.error('[screenshot] 失败', error)
  } finally {
    markQuitting()
    app.quit()
  }
}

function demoBroadcast(store: LibraryStore): PlayerBroadcast {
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
