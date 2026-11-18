import { createWriteStream, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { dirname, extname, join, resolve, sep } from 'node:path'
import type { DownloadState, Episode, Podcast } from '@shared/contracts'
import { AppError } from '../lib/errors'
import { assertHttpUrl } from '../lib/http'
import { normalizeXimalayaAudioUrl } from '@shared/media'
import { mediaHeaderProfiles } from '../lib/media-headers'
import type { DownloadManifest } from './manifest'
import type { LibraryStore } from '../store/library-store'

/**
 * 下载管理（REQ-05-001 / 05-005 / 05-007 / 05-008）。
 *
 * 设计要点：
 * - 单任务用 `<file>.part` 落盘，完成后 rename，保证不出现半截「已完成」文件；
 * - 续传使用 HTTP Range；服务端不支持 Range 时从头覆盖；
 * - 所有路径都必须落在设置里的下载目录内（防路径穿越，见 main/lib/errors pathOutside）；
 * - 进度事件节流 400ms，避免 IPC 洪水。
 */

export interface DownloaderDeps {
  store: LibraryStore
  now?: () => number
  onProgress?: (episodeId: string, received: number, total: number, state: DownloadState) => void
  onComplete?: (episode: Episode, podcast: Podcast | undefined) => void
  onFailed?: (episode: Episode, podcast: Podcast | undefined, message: string) => void
  onChange?: () => void
  /** 下载文件清单（REQ-12-004）。 */
  manifest?: DownloadManifest
  /** 全局限速器（REQ-05-004）：所有并发任务共享；未提供或 0 表示不限速。 */
  limiter?: { consume(bytes: number): Promise<void> }
  /** 下载计划守卫（REQ-05-009）：返回 null 表示未启用计划。 */
  scheduleGuard?: () => { allowed: boolean; reason: string } | null
}

interface ActiveTask {
  episodeId: string
  controller: AbortController
  lastEmit: number
}

const PROGRESS_EMIT_INTERVAL_MS = 400
const MAX_RETRIES = 2

export class DownloadManager {
  private readonly store: LibraryStore
  private readonly now: () => number
  private readonly deps: DownloaderDeps
  private pending: string[] = []
  private active = new Map<string, ActiveTask>()
  private disposed = false
  private paused = false
  /** 被暂停的任务（保留 .part，恢复时重新排队）。 */
  private pausedQueue: string[] = []

  constructor(deps: DownloaderDeps) {
    this.deps = deps
    this.store = deps.store
    this.now = deps.now ?? (() => Date.now())
  }

  enqueue(episodeIds: string[]): void {
    if (this.disposed) return
    const queued: string[] = []
    for (const episodeId of episodeIds) {
      const episode = this.store.getEpisode(episodeId)
      if (!episode || !episode.audioUrl) continue
      if (episode.download.state === 'done' || episode.download.state === 'downloading') continue
      if (this.pausedQueue.includes(episodeId)) continue
      if (this.pending.includes(episodeId) || this.active.has(episodeId)) continue
      this.store.setDownload(episodeId, { state: 'queued', error: null })
      this.pending.push(episodeId)
      queued.push(episodeId)
    }
    if (queued.length > 0) {
      this.deps.onChange?.()
      this.pump()
    }
  }

  cancel(episodeId: string): void {
    const task = this.active.get(episodeId)
    if (task) {
      task.controller.abort()
      return
    }
    if (this.pausedQueue.includes(episodeId)) {
      this.pausedQueue = this.pausedQueue.filter((id) => id !== episodeId)
      this.store.setDownload(episodeId, { state: 'none', error: null })
      this.deps.onChange?.()
      return
    }
    this.pending = this.pending.filter((id) => id !== episodeId)
    const episode = this.store.getEpisode(episodeId)
    if (episode && episode.download.state !== 'done') {
      this.store.setDownload(episodeId, { state: 'none', error: null })
      this.deps.onChange?.()
    }
  }

  /** 删除已下载文件（REQ-05-007）。历史下载文件（换目录前）同样允许删除。 */
  remove(episodeId: string): void {
    this.cancel(episodeId)
    const episode = this.store.getEpisode(episodeId)
    if (!episode) return
    const files: string[] = []
    if (episode.download.filePath) files.push(episode.download.filePath)
    if (this.isInsideDownloadDir(this.partPathFor(episode))) files.push(this.partPathFor(episode))
    for (const file of files) {
      try {
        if (existsSync(file)) unlinkSync(file)
      } catch (error) {
        console.error('[download] 删除文件失败', file, error)
      }
    }
    this.store.setDownload(episodeId, { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null })
    this.deps.manifest?.removeByEpisode(episodeId)
    this.deps.onChange?.()
  }

  /** 应用退出时调用：中断任务，保留 .part 供下次续传。 */
  dispose(): void {
    this.disposed = true
    for (const task of this.active.values()) task.controller.abort()
    this.active.clear()
    this.pending = []
  }

  isActive(episodeId: string): boolean {
    return this.active.has(episodeId)
  }

  /** 暂停全部下载（REQ-05-004）：中止进行中的任务但保留 .part。 */
  pauseAll(): void {
    if (this.paused) return
    this.paused = true
    for (const task of this.active.values()) task.controller.abort()
    this.deps.onChange?.()
  }

  /** 恢复全部下载：从已有字节继续（HTTP Range）。 */
  resumeAll(): void {
    if (!this.paused) return
    this.paused = false
    const queued = this.pausedQueue
    this.pausedQueue = []
    for (const episodeId of queued.reverse()) {
      this.store.setDownload(episodeId, { state: 'queued', error: null })
      this.pending.unshift(episodeId)
    }
    this.deps.onChange?.()
    this.pump()
  }

  isPaused(): boolean {
    return this.paused
  }

  status(): {
    paused: boolean
    active: number
    pending: number
    schedule: { enabled: boolean; allowed: boolean; reason: string }
  } {
    const guard = this.deps.scheduleGuard?.() ?? null
    return {
      paused: this.paused,
      active: this.active.size,
      pending: this.pending.length + this.pausedQueue.length,
      schedule: guard
        ? { enabled: true, allowed: guard.allowed, reason: guard.reason }
        : { enabled: false, allowed: true, reason: 'disabled' }
    }
  }

  /** 计划窗口/电源状态变化时由主进程调用，重新尝试启动排队任务。 */
  pumpNow(): void {
    this.pump()
  }

  private pump(): void {
    if (this.disposed || this.paused) return
    const guard = this.deps.scheduleGuard?.()
    if (guard && !guard.allowed) return
    const limit = Math.max(1, this.store.getSettings().maxConcurrentDownloads)
    while (this.active.size < limit && this.pending.length > 0) {
      const episodeId = this.pending.shift()
      if (!episodeId) break
      const episode = this.store.getEpisode(episodeId)
      if (!episode) continue
      void this.run(episode)
    }
  }

  private async run(episode: Episode): Promise<void> {
    const controller = new AbortController()
    this.active.set(episode.id, { episodeId: episode.id, controller, lastEmit: 0 })
    this.store.setDownload(episode.id, { state: 'downloading', error: null })
    this.deps.onChange?.()

    let attempt = 0
    for (;;) {
      try {
        await this.downloadOnce(episode.id, controller.signal)
        const finished = this.store.getEpisode(episode.id)
        if (finished) {
          this.deps.onComplete?.(finished, this.store.getPodcast(finished.podcastId))
        }
        break
      } catch (error) {
        if (controller.signal.aborted || this.disposed) {
          if (this.paused) {
            // 暂停：保留 .part，恢复时继续（不覆盖状态为 none）
            this.pausedQueue.push(episode.id)
            this.store.setDownload(episode.id, { state: 'paused', error: null })
          } else {
            this.store.setDownload(episode.id, { state: 'none', error: null })
          }
          break
        }
        const message = error instanceof Error ? error.message : String(error)
        attempt += 1
        if (attempt > MAX_RETRIES) {
          this.store.setDownload(episode.id, { state: 'error', error: message })
          const failed = this.store.getEpisode(episode.id)
          if (failed) this.deps.onFailed?.(failed, this.store.getPodcast(failed.podcastId), message)
          break
        }
        await new Promise((resolveSleep) => setTimeout(resolveSleep, 800 * attempt))
      }
    }

    this.active.delete(episode.id)
    this.deps.onChange?.()
    this.pump()
  }

  private async downloadOnce(episodeId: string, signal: AbortSignal): Promise<void> {
    const episode = this.store.getEpisode(episodeId)
    if (!episode) throw new AppError('unknown', 'episode missing')
    const url = assertHttpUrl(episode.audioUrl)
    const filePath = this.filePathFor(episode)
    const partPath = `${filePath}.part`
    mkdirSync(dirname(filePath), { recursive: true })

    const existingBytes = existsSync(partPath) ? Math.max(0, statSync(partPath).size) : 0
    const headers: Record<string, string> = {
      // 与媒体代理保持一致：部分源站（如喜马拉雅）校验 UA/Referer，默认 UA 会 403
      'user-agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
      accept: '*/*',
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8'
    }
    try {
      const host = new URL(url).hostname
      headers.referer = /(^|\.)(ximalaya|xmcdn)\.com$/i.test(host) ? 'https://www.ximalaya.com/' : `https://${host}/`
    } catch {
      /* ignore */
    }
    if (existingBytes > 0) headers.range = `bytes=${existingBytes}-`

    const requestUrl = normalizeXimalayaAudioUrl(url.toString())
    let response: globalThis.Response | null = null
    const targetUrl = new URL(requestUrl)
    for (const profile of mediaHeaderProfiles(targetUrl)) {
      const attemptHeaders: Record<string, string> = { ...profile.headers }
      if (existingBytes > 0) attemptHeaders.range = `bytes=${existingBytes}-`
      const attempt = await fetch(requestUrl, { signal, headers: attemptHeaders, redirect: 'follow' })
      if (attempt.ok || attempt.status === 206) {
        response = attempt
        break
      }
      try {
        await attempt.body?.cancel()
      } catch {
        /* ignore */
      }
      response = attempt
    }
    if (!response) throw new AppError('network', 'no header profile succeeded')
    // 续传位置无效（416）：丢弃 .part，下一次重试从零下载
    if (response.status === 416 && existingBytes > 0) {
      try {
        unlinkSync(partPath)
      } catch {
        /* ignore */
      }
      throw new AppError('network', '续传位置无效（HTTP 416），已重置，将从零重试')
    }
    if (!response.ok && response.status !== 206) {
      throw new AppError('http', `HTTP ${response.status}`)
    }
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase()
    if (/^(text\/(html|xml|plain)|application\/(json|xml|xhtml))/.test(contentType)) {
      throw new AppError('http', `源返回的不是音频（Content-Type: ${contentType}）`)
    }
    const resumed = response.status === 206 && existingBytes > 0 && response.body !== null
    const declaredLength = Number(response.headers.get('content-length') ?? '0')
    const total = resumed ? existingBytes + (Number.isFinite(declaredLength) ? declaredLength : 0) : declaredLength
    let received = resumed ? existingBytes : 0

    if (!resumed) {
      // 服务端不支持续传或之前没有分片：从零开始
      if (existsSync(partPath)) unlinkSync(partPath)
    }

    const stream = createWriteStream(partPath, { flags: resumed ? 'a' : 'w' })
    const reader = response.body?.getReader()
    if (!reader) {
      stream.end()
      throw new AppError('network', 'empty response body')
    }
    const write = (chunk: Uint8Array): Promise<void> =>
      new Promise((resolveWrite, rejectWrite) => {
        stream.write(chunk, (error) => (error ? rejectWrite(error) : resolveWrite()))
      })

    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        received += value.byteLength
        // 全局限速（REQ-05-004）：在写入磁盘前消耗发送额度，并发任务共享总带宽
        await this.deps.limiter?.consume(value.byteLength)
        await write(value)
        this.emitProgress(episodeId, received, total)
      }
      await new Promise<void>((resolveEnd, rejectEnd) => {
        stream.end((error?: Error | null) => (error ? rejectEnd(error) : resolveEnd()))
      })
    } catch (error) {
      stream.destroy()
      throw error
    }

    const finalSize = existsSync(partPath) ? statSync(partPath).size : 0
    if (finalSize === 0) throw new AppError('network', 'downloaded file is empty')
    // 完整性校验：服务端声明了长度时，落盘字节必须一致（防止半截文件被标记为已完成）
    const contentRange = response.headers.get('content-range') ?? ''
    const rangeTotal = /\/(\d+)$/.exec(contentRange)
    const expectedSize = rangeTotal ? Number(rangeTotal[1]) : resumed ? existingBytes + (Number.isFinite(declaredLength) ? declaredLength : 0) : declaredLength
    if (Number.isFinite(expectedSize) && expectedSize > 0 && finalSize !== expectedSize) {
      throw new AppError('network', `下载不完整（${finalSize}/${expectedSize} 字节）`)
    }
    renameSync(partPath, filePath)
    this.store.setDownload(episodeId, {
      state: 'done',
      filePath,
      bytes: finalSize,
      totalBytes: finalSize,
      error: null
    })
    // 登记到下载清单（REQ-12-004：清理孤儿文件时只删除本应用创建过的文件）
    this.deps.manifest?.record({
      filePath,
      episodeId,
      bytes: finalSize,
      downloadedAt: this.now()
    })
    this.emitProgress(episodeId, finalSize, finalSize, 'done')
  }

  private emitProgress(episodeId: string, received: number, total: number, state: DownloadState = 'downloading'): void {
    const task = this.active.get(episodeId)
    const now = this.now()
    if (task && now - task.lastEmit < PROGRESS_EMIT_INTERVAL_MS && state === 'downloading') return
    if (task) task.lastEmit = now
    this.store.setDownload(episodeId, { state, bytes: received, totalBytes: total })
    this.deps.onProgress?.(episodeId, received, total, state)
  }

  private partPathFor(episode: Episode): string {
    return `${this.filePathFor(episode)}.part`
  }

  private filePathFor(episode: Episode): string {
    const settings = this.store.getSettings()
    const root = resolve(settings.downloadDir)
    const podcast = this.store.getPodcast(episode.podcastId)
    const ext = this.extensionFor(episode)
    const folder = sanitizeSegment(podcast?.title ?? episode.podcastId).slice(0, 60) || 'podcast'
    const base = sanitizeSegment(episode.title).slice(0, 80) || episode.id
    const suffix = episode.id.slice(3, 11)
    const filePath = join(root, folder, `${base} [${suffix}]${ext}`)
    const resolved = resolve(filePath)
    if (resolved !== root && !resolved.startsWith(root + sep)) {
      throw new AppError('pathOutside', resolved)
    }
    return resolved
  }

  private isInsideDownloadDir(filePath: string): boolean {
    const root = resolve(this.store.getSettings().downloadDir)
    const resolved = resolve(filePath)
    return resolved === root || resolved.startsWith(root + sep)
  }

  private extensionFor(episode: Episode): string {
    try {
      const ext = extname(new URL(episode.audioUrl).pathname).toLowerCase()
      if (/^\.(mp3|m4a|m4b|aac|ogg|oga|opus|wav|flac|mp4)$/.test(ext)) return ext
    } catch {
      /* ignore */
    }
    return '.mp3'
  }
}

/** 文件名安全化：去掉 Windows 非法字符与控制字符。 */
export function sanitizeSegment(input: string): string {
  return input
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim()
}
