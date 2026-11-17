import type { BrowserWindow } from 'electron'
import { readFileSync } from 'node:fs'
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
