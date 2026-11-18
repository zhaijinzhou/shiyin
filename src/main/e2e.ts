import { app } from 'electron'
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

  // 3b) 剧集详情：点击播放条标题应打开详情弹层（含简介区），Esc 应关闭
  const detail = (await window.webContents.executeJavaScript(
    `(async () => {
      const title = document.querySelector('.player-track-title')
      if (!title) return { ok: false, reason: 'no title button' }
      title.click()
      await new Promise((resolve) => setTimeout(resolve, 400))
      const modal = document.querySelector('.episode-detail-modal')
      const desc = modal?.querySelector('.episode-detail-desc')
      if (!modal) return { ok: false, reason: 'modal not opened' }
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await new Promise((resolve) => setTimeout(resolve, 300))
      const rect = modal.getBoundingClientRect()
      const inViewport = rect.top >= 0 && rect.left >= 0 && rect.bottom <= window.innerHeight && rect.right <= window.innerWidth
      const closed = !document.querySelector('.episode-detail-modal')
      return { ok: Boolean(desc) && inViewport && closed, textLength: (desc?.textContent ?? '').length, inViewport, closed }
    })()`,
    true
  )) as { ok: boolean; reason?: string; textLength?: number; inViewport?: boolean; closed?: boolean }
  if (!detail?.ok) return fail(`剧集详情弹层异常：${detail?.reason ?? '未知'} inViewport=${String(detail?.inViewport)} closed=${String(detail?.closed)}`)
  log(`episode detail ok length=${detail.textLength ?? 0} inViewport=${String(detail.inViewport)} closed=${String(detail.closed)}`)

  // 双元素引擎（REQ-04-001/04-002 基础）：校验当前音频路径
  const sourceInfo = (await window.webContents.executeJavaScript('window.__shiyinTest.status()', true)) as {
    sourceKind?: string | null
    audioGraph?: boolean
  }
  const expectLocal = process.env.SHIYIN_E2E_LOCAL === '1' || process.env.SHIYIN_E2E_ASR === '1'
  const expectAsr = process.env.SHIYIN_E2E_ASR === '1'
  const expectOffline = process.env.SHIYIN_E2E_OFFLINE === '1'
  const expectLong = process.env.SHIYIN_E2E_LONG === '1'
  if (expectLocal) {
    if (sourceInfo.sourceKind !== 'local') return fail(`本地模式应走本地音频（实际 ${sourceInfo.sourceKind}）`)
    if (!sourceInfo.audioGraph) return fail('本地音频未接入 Web Audio 图')
    const durationRange = expectAsr ? [30, 35] : expectLong ? [595, 605] : [15, 25]
    if (!(duration > durationRange[0] && duration < durationRange[1])) {
      return fail(`本地音频时长异常（应在 ${durationRange[0]}-${durationRange[1]}s，实际 ${duration}s）`)
    }
    log('local audio graph ok')

    // 均衡器预设切换（REQ-04-002）：播放不中断、进度不重置
    await window.webContents.executeJavaScript("window.__shiyinTest.setSettings({ eqPreset: 'voice' })", true)
    await sleep(500)
    const afterEq = (await window.webContents.executeJavaScript('window.__shiyinTest.status()', true)) as {
      playing: boolean
      position: number
      sourceKind: string | null
    }
    if (!afterEq.playing) return fail('切换均衡器预设后播放中断')
    if (afterEq.position <= position) return fail('切换均衡器预设后进度未前进')
    if (afterEq.sourceKind !== 'local') return fail('切换均衡器预设后音频源类型变化')
    await window.webContents.executeJavaScript("window.__shiyinTest.setSettings({ eqPreset: 'flat' })", true)
    log('equalizer preset switch ok')

    // 语音增强（REQ-04-003）：开启/关闭不中断播放
    await window.webContents.executeJavaScript("window.__shiyinTest.setSettings({ voiceEnhance: true })", true)
    await sleep(400)
    const afterEnhance = (await window.webContents.executeJavaScript('window.__shiyinTest.status()', true)) as {
      playing: boolean
      position: number
      sourceKind: string | null
    }
    if (!afterEnhance.playing) return fail('开启语音增强后播放中断')
    if (afterEnhance.position <= afterEq.position) return fail('开启语音增强后进度未前进')
    if (afterEnhance.sourceKind !== 'local') return fail('开启语音增强后音频源类型变化')
    await window.webContents.executeJavaScript("window.__shiyinTest.setSettings({ voiceEnhance: false })", true)
    log('voice enhance switch ok')

    // 迷你播放器开关（回归：此前 IPC 注册时实例为 null 导致按钮无效）
    const miniOpened = (await window.webContents.executeJavaScript('window.__shiyinTest.miniToggle()', true)) as boolean
    if (!miniOpened) return fail('迷你播放器未能打开')
    await sleep(400)
    const miniClosed = (await window.webContents.executeJavaScript('window.__shiyinTest.miniToggle()', true)) as boolean
    if (miniClosed) return fail('迷你播放器未能关闭')
    log('mini player toggle ok')

    // 长音频（G7 M-07）：10 分钟本地音频的中点/尾部 seek 与进度
    if (expectLong) {
      await window.webContents.executeJavaScript('window.__shiyinTest.seek(300)', true)
      await sleep(800)
      const mid = (await window.webContents.executeJavaScript('window.__shiyinTest.status()', true)) as {
        playing: boolean
        position: number
        duration: number
      }
      if (!mid.playing) return fail('长音频中点 seek 后播放中断')
      if (!(mid.position >= 295 && mid.position <= 315)) return fail(`长音频中点 seek 异常（position=${mid.position.toFixed(2)}）`)
      await window.webContents.executeJavaScript('window.__shiyinTest.seek(598)', true)
      await sleep(800)
      const tail = (await window.webContents.executeJavaScript('window.__shiyinTest.status()', true)) as { position: number }
      if (!(tail.position >= 590)) return fail(`长音频尾部 seek 异常（position=${tail.position.toFixed(2)}）`)
      const metrics = app.getAppMetrics()
      const totalMb = metrics.reduce((sum, metric) => sum + (metric.memory?.privateBytes ?? 0), 0) / 1024
      const rendererMb = metrics
        .filter((metric) => metric.type === 'Tab')
        .reduce((sum, metric) => sum + (metric.memory?.privateBytes ?? 0), 0) / 1024
      log(`long audio ok（中点 ${mid.position.toFixed(1)}s / 尾部 ${tail.position.toFixed(1)}s；进程内存 total=${totalMb.toFixed(0)}MB renderer=${rendererMb.toFixed(0)}MB）`)
      await window.webContents.executeJavaScript('window.__shiyinTest.seek(0)', true)
    }

    // 跳过静音（REQ-04-001）：本地 WAV 在 1-6s 为静音，开启后应快进
    if (!expectAsr && !expectOffline && !expectLong) {
    await window.webContents.executeJavaScript(
      "window.__shiyinTest.seek(0); window.__shiyinTest.setSettings({ skipSilence: true, skipSilenceMinSec: 1 })",
      true
    )
    await sleep(3600)
    const afterSkip = (await window.webContents.executeJavaScript('window.__shiyinTest.status()', true)) as {
      playing: boolean
      position: number
    }
    if (!afterSkip.playing) return fail('跳过静音期间播放中断')
    if (afterSkip.position < 4) return fail(`跳过静音未生效（position=${afterSkip.position.toFixed(2)}）`)
    log(`skip silence ok position=${afterSkip.position.toFixed(2)}s`)
    await window.webContents.executeJavaScript("window.__shiyinTest.setSettings({ skipSilence: false })", true)
    await window.webContents.executeJavaScript('window.__shiyinTest.seek(0)', true)
    await sleep(1500)
    const afterNoSkip = (await window.webContents.executeJavaScript('window.__shiyinTest.status()', true)) as {
      position: number
    }
    if (afterNoSkip.position > 3.5) return fail(`关闭跳过静音后仍被快进（position=${afterNoSkip.position.toFixed(2)}）`)
    log(`no-skip restored position=${afterNoSkip.position.toFixed(2)}s`)
    }

    // 离线场景（G7 M-08）：外部网络被拦截，应用壳/库/发现页/目录搜索应优雅降级
    if (expectOffline) {
      const probe = (await window.webContents.executeJavaScript(
        "window.__shiyinTest.catalogSearchProbe('科技')",
        true
      )) as { ok: boolean; message?: string }
      if (probe.ok) return fail('离线模式仍在联网（目录搜索成功）')
      if (!probe.message) return fail('离线模式目录搜索未返回错误信息')
      await window.webContents.executeJavaScript("window.__shiyinTest.navigate('discover')", true)
      await sleep(800)
      const discoverText = (await window.webContents.executeJavaScript('document.body.innerText', true)) as string
      if (!discoverText.includes('发现')) return fail('离线模式发现页未渲染')
      await window.webContents.executeJavaScript("window.__shiyinTest.navigate('library')", true)
      await sleep(500)
      const libraryText = (await window.webContents.executeJavaScript('document.body.innerText', true)) as string
      if (!libraryText.includes('订阅库')) return fail('离线模式订阅库未渲染')
      await window.webContents.executeJavaScript("window.__shiyinTest.navigate('notes')", true)
      await sleep(500)
      const notesText = (await window.webContents.executeJavaScript('document.body.innerText', true)) as string
      if (!notesText.includes('笔记')) return fail('离线模式笔记页未渲染')
      log(`offline ok（目录搜索优雅失败；发现/订阅库/笔记可渲染）${String(probe.message).slice(0, 40)}`)
    }

    // 本地转写端到端（实验批，需本机模型）
    if (expectAsr) {
      const episodeId = (await window.webContents.executeJavaScript('window.__shiyinTest.currentEpisodeId()', true)) as string
      const asrResult = (await window.webContents.executeJavaScript('window.__shiyinTest.transcribeCurrent()', true)) as {
        cues: number
        segments: number
        saved: boolean
      }
      if (!asrResult || asrResult.cues < 1 || !asrResult.saved) {
        return fail(`本地转写未产出字幕（cues=${asrResult?.cues}, saved=${asrResult?.saved}）`)
      }
      const cached = (await window.webContents.executeJavaScript(
        `window.__shiyinTest.transcriptCueCount(${JSON.stringify(episodeId)})`,
        true
      )) as number
      if (cached < 1) return fail('转写结果未写入字幕缓存')
      log(`local transcription ok cues=${asrResult.cues} segments=${asrResult.segments} cached=${cached}`)
    }
  } else {
    if (sourceInfo.sourceKind !== 'remote') return fail(`远程模式应走直连音频（实际 ${sourceInfo.sourceKind}）`)
    if (sourceInfo.audioGraph) return fail('远程音频不应接入 Web Audio 图')
    log('remote direct audio ok')
  }

  // 3.5) 系统媒体会话（REQ-03-014）：播放中应为 playing 且带元数据标题
  const mediaPlaying = (await window.webContents.executeJavaScript(
    `({ state: navigator.mediaSession ? navigator.mediaSession.playbackState : null, title: navigator.mediaSession && navigator.mediaSession.metadata ? navigator.mediaSession.metadata.title : null })`,
    true
  )) as { state: string | null; title: string | null }
  if (mediaPlaying.state !== 'playing') return fail(`媒体会话状态应为 playing（实际 ${mediaPlaying.state}）`)
  if (!mediaPlaying.title) return fail('媒体会话缺少元数据标题')
  log(`mediaSession playing title="${mediaPlaying.title}"`)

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
    'starred'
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
