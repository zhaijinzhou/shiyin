import type { BrowserWindow } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { LibraryStore } from './store/library-store'

/**
 * E2E 播放冒烟（G7 GAP-001 的自动化补充）。
 *
 * 由 `scripts/e2e-playback.mjs` 通过环境变量触发：
 * - 启动前脚本起本地 HTTP 服务提供真实 WAV 音频；
 * - 主进程在窗口就绪后用 executeJavaScript 驱动渲染进程：
 *   播放 → 等待进度前进 → seek → 停止等待 5s 节流写回 → 暂停 → 校验 library.json 中的进度已落盘。
 *
 * 这是真实 Electron + 真实 Chromium 音频解码 + 真实文件系统的端到端验证，
 * 不是 mock；失败时以非零码退出，便于后续接 CI。
 */

export interface E2EDeps {
  window: BrowserWindow
  store: LibraryStore
  audioUrl: string
  timeoutMs?: number
}

const log = (message: string): void => console.log(`[e2e] ${message}`)

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

export async function runPlaybackSelfTest(deps: E2EDeps): Promise<boolean> {
  const { window, store, audioUrl } = deps
  const timeoutMs = deps.timeoutMs ?? 30_000
  const startedAt = Date.now()
  const fail = (message: string): false => {
    log(`FAIL ${message}`)
    return false
  }

  // 1) 等待测试钩子挂载
  let hookReady = false
  while (Date.now() - startedAt < timeoutMs) {
    try {
      hookReady = await window.webContents.executeJavaScript('Boolean(window.__shiyinTest)', true)
    } catch {
      hookReady = false
    }
    if (hookReady) break
    await sleep(250)
  }
  if (!hookReady) return fail('测试钩子未挂载（window.__shiyinTest 不存在）')
  const probeAudio = (await window.webContents.executeJavaScript(
    'window.__shiyinTest.mediaProbe(' + JSON.stringify(audioUrl) + ')',
    true
  )) as { ok: boolean; status: number | null; contentType: string | null; error: string | null; attempts?: unknown[] }
  if (!probeAudio?.ok) return fail('媒体地址探测失败：status=' + String(probeAudio?.status) + ' ' + String(probeAudio?.error ?? ''))
  log('media probe ok status=' + probeAudio.status + ' type=' + probeAudio.contentType + ' attempts=' + String(probeAudio.attempts?.length ?? 0))
  log(`test hook ready in ${Date.now() - startedAt}ms`)

  // 2) 播放测试音频
  const episodeId = await window.webContents.executeJavaScript(
    `window.__shiyinTest.playFirstWithAudio(${JSON.stringify('e2e-audio')})`,
    true
  )
  if (typeof episodeId !== 'string' || !episodeId) return fail('没有找到带测试音频的单集（请检查 SHIYIN_TEST_AUDIO_URL）')

  // 归零进度并关闭自动切集：种子/历史进度可能接近结尾，播放器页测试耗时会导致自动切集
  await window.webContents.executeJavaScript(
    `Promise.all([
      window.__shiyinTest.seek(0),
      window.__shiyinTest.setSettings({ autoContinueNext: false })
    ])`,
    true
  )
  await sleep(250)

  // 3) 等待播放开始并前进
  let position = 0
  let playing = false
  let duration = 0
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await sleep(250)
    const status = (await window.webContents.executeJavaScript('window.__shiyinTest.status()', true)) as {
      playing: boolean
      position: number
      duration: number
      error: string | null
    }
    playing = status.playing
    position = status.position
    duration = status.duration
    if (status.error) return fail(`播放器报错：${status.error}`)
    if (playing && position > 0.3) break
  }
  if (!playing || position <= 0.3) return fail(`播放未开始或进度未前进（playing=${playing} position=${position}）`)
  if (!(duration > 0)) return fail(`未拿到音频时长（duration=${duration}）`)
  log(`playing position=${position.toFixed(2)}s duration=${duration.toFixed(2)}s`)

  // 3b) 独立播放器页面：点击播放条标题应进入播放器页，且逐字稿区域可见
  // 仅在本地模式执行：远程 HTTP 播放用于测媒体链路，不适合再做 UI 导航耗时断言
  if (process.env.SHIYIN_E2E_LOCAL === '1' || process.env.SHIYIN_E2E_ASR === '1' || process.env.SHIYIN_E2E_OFFLINE === '1' || process.env.SHIYIN_E2E_LONG === '1') {
    // 3b) 独立播放器页面：点击播放条标题应进入播放器页，且逐字稿区域可见
    const playerPage = (await window.webContents.executeJavaScript(
      `(async () => {
        const title = document.querySelector('.player-track-title')
        if (!title) return { ok: false, reason: 'no title button' }
        title.click()
        await new Promise((resolve) => setTimeout(resolve, 500))
        const page = document.querySelector('.now-playing')
        const back = document.querySelector('.now-playing-back')
        const transcriptTab = document.querySelector('.now-playing-tab')
        const rect = page?.getBoundingClientRect()
        // 播放器页是内容区内的纵向滚动容器：小屏/CI runner 上整页高度可以超过视口，
        // 不能要求 rect.bottom <= innerHeight。这里要求页面起点与横向范围都在视口内，
        // 且至少有 160px 的实际可见高度（页面高度为 0、被顶出或横向溢出仍判失败）。
        const visibleHeight = rect ? Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0)) : 0
        const inViewport = Boolean(
          rect &&
            rect.width > 0 &&
            rect.height > 0 &&
            rect.top >= 0 &&
            rect.left >= 0 &&
            rect.right <= window.innerWidth &&
            visibleHeight >= 160
        )
        // 页面内“记笔记”应弹出可见弹层（不能被页面/播放条压到背面）
        const noteButtons = document.querySelectorAll('.now-playing-controls .ghost-button')
        if (noteButtons[0]) noteButtons[0].click()
        await new Promise((resolve) => setTimeout(resolve, 400))
        const noteModal = document.querySelector('.modal.note-modal')
        const noteRect = noteModal?.getBoundingClientRect()
        const noteOverlay = Boolean(noteRect && noteRect.top >= 0 && noteRect.bottom <= window.innerHeight)
        const cancel = noteModal?.querySelector('.modal-actions .ghost-button')
        if (cancel) cancel.click()
        await new Promise((resolve) => setTimeout(resolve, 250))
        const noteClosed = !document.querySelector('.modal.note-modal')
        if (back) back.click()
        await new Promise((resolve) => setTimeout(resolve, 250))
        const closed = !document.querySelector('.now-playing')
        return { ok: Boolean(page && back && transcriptTab) && inViewport && noteOverlay && noteClosed && closed, inViewport, visibleHeight: Math.round(visibleHeight), innerHeight: window.innerHeight, noteOverlay, noteClosed, closed }
      })()`,
      true
    )) as { ok: boolean; reason?: string; inViewport?: boolean; visibleHeight?: number; innerHeight?: number; noteOverlay?: boolean; noteClosed?: boolean; closed?: boolean }
    if (!playerPage?.ok) return fail(`播放器页面异常：${playerPage?.reason ?? '未知'} inViewport=${String(playerPage?.inViewport)} visibleH=${String(playerPage?.visibleHeight)}/${String(playerPage?.innerHeight)} noteOverlay=${String(playerPage?.noteOverlay)} noteClosed=${String(playerPage?.noteClosed)} closed=${String(playerPage?.closed)}`)
    log(`player page ok inViewport=${String(playerPage.inViewport)} visibleH=${String(playerPage.visibleHeight)}/${String(playerPage.innerHeight)} noteOverlay=${String(playerPage.noteOverlay)} noteClosed=${String(playerPage.noteClosed)} back=${String(playerPage.closed)}`)
  }

  // 4) seek 到 1.0 秒并在短间隔内校验（测试音频 3s，避免播完触发自动下一集）
  await window.webContents.executeJavaScript('window.__shiyinTest.seek(1.0)', true)
  await sleep(400)
  const seeked = (await window.webContents.executeJavaScript('window.__shiyinTest.status()', true)) as {
    position: number
    episodeId: string | null
  }
  if (seeked.episodeId !== episodeId) return fail(`seek 后单集发生变化（${seeked.episodeId}），可能已自动切集`)
  if (seeked.position < 0.8 || seeked.position > 2.2) return fail(`seek 未生效（position=${seeked.position}）`)
  log(`seek ok position=${seeked.position.toFixed(2)}s`)

  // 5) 暂停并等待进度写回（播放器暂停时立即 flush）
  await window.webContents.executeJavaScript('window.__shiyinTest.pause()', true)
  await sleep(800)
  store.flushNow()
  const persisted = store.getEpisode(episodeId)
  const persistedPosition = persisted?.progress?.positionSec ?? 0
  if (persistedPosition < 0.8) return fail(`进度未落盘（persisted=${persistedPosition}）`)
  log(`progress persisted position=${persistedPosition.toFixed(2)}s`)

  // 5.5) 暂停后媒体会话应变为 paused
  const mediaPaused = (await window.webContents.executeJavaScript(
    `navigator.mediaSession ? navigator.mediaSession.playbackState : null`,
    true
  )) as string | null
  if (mediaPaused !== 'paused') return fail(`暂停后媒体会话状态应为 paused（实际 ${mediaPaused}）`)
  log('mediaSession paused ok')

  // 6) 二次启动恢复由单测/集成测试覆盖；这里校验库文件真实写入
  const raw = JSON.parse(readFileSync(store.libraryFile, 'utf8')) as {
    episodes: Array<{ id: string; progress: { positionSec: number } | null }>
  }
  const fromDisk = raw.episodes.find((episode) => episode.id === episodeId)?.progress?.positionSec ?? 0
  if (fromDisk < 0.8) return fail(`library.json 中的进度不正确（disk=${fromDisk}）`)
  log(`library.json ok position=${fromDisk.toFixed(2)}s`)

  log(`PASS total=${Date.now() - startedAt}ms audio=${audioUrl}`)
  return true
}

/**
 * 渲染进程崩溃恢复冒烟（REQ-15-006 / AC-3）。
 *
 * 强制结束渲染进程 → 主进程自动 reload → 页面恢复渲染且本地数据完整。
 * 真实 Electron 行为验证，不依赖 mock。
 */
export async function runCrashRecoverySelfTest(deps: { window: BrowserWindow; store: LibraryStore; timeoutMs?: number }): Promise<boolean> {
  const { window, store } = deps
  const timeoutMs = deps.timeoutMs ?? 30_000
  const startedAt = Date.now()
  const fail = (message: string): false => {
    log(`FAIL ${message}`)
    return false
  }
  const pageOk = async (): Promise<boolean> => {
    try {
      return await window.webContents.executeJavaScript('Boolean(document.querySelector(".sidebar, .app-shell, #root"))', true)
    } catch {
      return false
    }
  }

  // 1) 初始渲染正常
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (await pageOk()) break
    await sleep(250)
  }
  if (!(await pageOk())) return fail('初始页面未完成渲染')
  const episodesBefore = store.raw().episodes.length
  log(`initial render ok, episodes=${episodesBefore}`)

  // 2) 等待一次完整的 did-finish-load（reload 后触发）
  const reloadDone = new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs)
    window.webContents.once('did-finish-load', () => {
      clearTimeout(timer)
      resolve(true)
    })
  })

  // 3) 强制崩溃渲染进程
  window.webContents.forcefullyCrashRenderer()
  log('renderer crashed, waiting for auto reload…')
  const reloaded = await reloadDone
  if (!reloaded) return fail('崩溃后未触发页面重载（REQ-15-006 未生效）')
  log(`auto reload finished in ${Date.now() - startedAt}ms`)

  // 4) 等待页面重新渲染
  let rendered = false
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await sleep(250)
    if (await pageOk()) {
      rendered = true
      break
    }
  }
  if (!rendered) return fail('重载后页面仍空白')
  log('page rendered after crash recovery')

  // 5) 数据完整（内存 + library.json）
  const episodesAfter = store.raw().episodes.length
  if (episodesAfter !== episodesBefore) return fail(`崩溃恢复后单集数量变化（${episodesBefore} → ${episodesAfter}）`)
  store.flushNow()
  const raw = JSON.parse(readFileSync(store.libraryFile, 'utf8')) as { episodes: unknown[] }
  if (!Array.isArray(raw.episodes) || raw.episodes.length !== episodesBefore) {
    return fail(`library.json 数据不完整（${raw.episodes?.length ?? 'null'}）`)
  }
  log(`data intact episodes=${episodesAfter}`)

  log(`PASS crash-recovery total=${Date.now() - startedAt}ms`)
  return true
}

/**
 * 可访问性审计（G6）：向真实页面注入 axe-core，逐视图执行 WCAG 2 A/AA 扫描，
 * 结果写入 `.tmp/a11y-report.json`。仅用于质量审计，不作为产品运行时依赖。
 */
export async function runA11yAudit(deps: {
  window: BrowserWindow
  views?: string[]
  timeoutMs?: number
}): Promise<boolean> {
  const { window } = deps
  const views = deps.views ?? [
    'library',
    'discover',
    'podcast',
    'settings',
    'downloads',
    'queue',
    'history',
    'stats',
    'notes',
    'playlists',
    'starred',
    'player'
  ]
  const startedAt = Date.now()
  const axePath = join(process.cwd(), 'node_modules', 'axe-core', 'axe.min.js')
  let axeSource = ''
  try {
    axeSource = readFileSync(axePath, 'utf8')
  } catch {
    log('FAIL 未找到 axe-core（请先 pnpm add -D axe-core）')
    return false
  }
  try {
    await window.webContents.executeJavaScript(axeSource, true)
  } catch (error) {
    log(`FAIL 注入 axe-core 失败：${error instanceof Error ? error.message : String(error)}`)
    return false
  }

  const results: Array<{
    view: string
    violations: Array<{ id: string; impact: string | null; help: string; nodes: number; targets: unknown[] }>
  }> = []
  let total = 0
  for (const view of views) {
    const navigated = await window.webContents.executeJavaScript(
      `window.__shiyinTest && window.__shiyinTest.navigate ? window.__shiyinTest.navigate(${JSON.stringify(view)}) : false`,
      true
    )
    if (!navigated) {
      log(`WARN 跳过视图 ${view}（无法导航）`)
      continue
    }
    await sleep(700)
    const outcome = (await window.webContents.executeJavaScript(
      `(async () => {
        try {
          const result = await window.axe.run(document, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] },
            resultTypes: ['violations']
          })
          return result.violations.map((violation) => ({
            id: violation.id,
            impact: violation.impact,
            help: violation.help,
            nodes: violation.nodes.length,
            targets: violation.nodes.slice(0, 3).map((node) => node.target)
          }))
        } catch (error) {
          return { error: String(error) }
        }
      })()`,
      true
    )) as
      | Array<{ id: string; impact: string | null; help: string; nodes: number; targets: unknown[] }>
      | { error: string }
    if (Array.isArray(outcome)) {
      total += outcome.reduce((sum, violation) => sum + violation.nodes, 0)
      results.push({ view, violations: outcome })
      log(`${view}: ${outcome.length} 类 / ${outcome.reduce((sum, violation) => sum + violation.nodes, 0)} 个违规节点`)
    } else {
      log(`${view}: 扫描失败 ${outcome.error}`)
    }
  }
  try {
    writeFileSync(
      join(process.cwd(), '.tmp', 'a11y-report.json'),
      JSON.stringify({ generatedAt: new Date().toISOString(), views: results, totalNodes: total }, null, 2),
      'utf8'
    )
  } catch (error) {
    log(`WARN 报告写入失败：${error instanceof Error ? error.message : String(error)}`)
  }
  log(`PASS 审计完成 total=${Date.now() - startedAt}ms nodes=${total}`)
  return true
}
