import type { AsrStatus, Episode } from '@shared/contracts'
import type { TranscriptCue } from '@shared/transcript'
import type { TranscriptionSession, StreamingTranscriptionResult } from './streaming'

/**
 * 转写会话管理器（REQ-06-001/06-002，实验批）。
 *
 * 渲染进程解码本地音频后分块推送：
 *   start → 若干 push（每块约 30s PCM）→ finish（写字幕缓存）/ cancel
 *
 * 会话保存在内存，同一时刻允许多个单集排队（各自独立 VAD/识别器）；
 * 应用退出/超时未 finish 的会话由 cancel 清理；结果写 `TranscriptService` 缓存，
 * 复用逐字稿面板/高亮/导出，不写 library.json。
 *
 * 依赖注入（status/createSession/saveTranscript）便于用 fake 做确定性单测；
 * 生产实现见 index.ts（真实 sherpa 适配器）。
 */
export interface AsrManagerDeps {
  getEpisode: (episodeId: string) => Episode | null
  status: () => AsrStatus
  createSession: (episodeId: string) => TranscriptionSession
  /** 写入字幕缓存，返回写入的 cue 数（空字幕返回 0）。 */
  saveTranscript: (episodeId: string, cues: TranscriptCue[]) => number
  now?: () => number
  /** 未 finish 的闲置会话超时清理（毫秒），默认 10 分钟。 */
  idleTimeoutMs?: number
}

export interface AsrSessionStart {
  sessionId: string
  modelDir: string
}

export interface AsrPushResult {
  segments: number
  durationSec: number
}

export interface AsrFinishResult {
  cues: number
  segments: number
  durationSec: number
  saved: boolean
}

interface SessionEntry {
  session: TranscriptionSession
  episodeId: string
  startedAt: number
  lastActiveAt: number
  chunks: number
  samples: number
}

let sessionSeq = 0

export class AsrManager {
  private readonly deps: AsrManagerDeps
  private readonly sessions = new Map<string, SessionEntry>()
  private readonly now: () => number
  private readonly idleTimeoutMs: number

  constructor(deps: AsrManagerDeps) {
    this.deps = deps
    this.now = deps.now ?? (() => Date.now())
    this.idleTimeoutMs = deps.idleTimeoutMs ?? 10 * 60 * 1000
  }

  status(): AsrStatus {
    return this.deps.status()
  }

  start(input: { episodeId: string }): AsrSessionStart {
    const episode = this.deps.getEpisode(input.episodeId)
    if (!episode) throw new Error('单集不存在')
    if (episode.download.state !== 'done' || !episode.download.filePath) {
      throw new Error('仅支持已下载/本地音频转写（远程流不会下载上传）')
    }
    const status = this.deps.status()
    if (!status.available) throw new Error(status.message ?? '本地转写不可用')
    this.pruneIdle()
    sessionSeq += 1
    const sessionId = `asr-${sessionSeq}-${this.now()}`
    const session = this.deps.createSession(input.episodeId)
    this.sessions.set(sessionId, {
      session,
      episodeId: input.episodeId,
      startedAt: this.now(),
      lastActiveAt: this.now(),
      chunks: 0,
      samples: 0
    })
    return { sessionId, modelDir: status.modelDir }
  }

  push(input: { sessionId: string; samples: Float32Array }): AsrPushResult {
    const entry = this.requireSession(input.sessionId)
    const samples =
      input.samples instanceof Float32Array ? input.samples : new Float32Array(input.samples as unknown as ArrayLike<number>)
    if (samples.length === 0) return { segments: 0, durationSec: entry.session.durationSec }
    entry.session.push(samples)
    entry.chunks += 1
    entry.samples += samples.length
    entry.lastActiveAt = this.now()
    return { segments: entry.session.segmentsDone, durationSec: entry.session.durationSec }
  }

  finish(input: { sessionId: string }): AsrFinishResult {
    const entry = this.requireSession(input.sessionId)
    this.sessions.delete(input.sessionId)
    const result: StreamingTranscriptionResult = entry.session.finish()
    const saved = result.cues.length > 0 ? this.deps.saveTranscript(entry.episodeId, result.cues) : 0
    return { cues: result.cues.length, segments: result.segments, durationSec: result.durationSec, saved: saved > 0 }
  }

  cancel(input: { sessionId: string }): void {
    const entry = this.sessions.get(input.sessionId)
    if (!entry) return
    this.sessions.delete(input.sessionId)
    entry.session.abort()
  }

  /** 测试/诊断：当前活动会话数。 */
  get size(): number {
    return this.sessions.size
  }

  private requireSession(sessionId: string): SessionEntry {
    this.pruneIdle()
    const entry = this.sessions.get(sessionId)
    if (!entry) throw new Error('转写会话不存在或已结束')
    return entry
  }

  private pruneIdle(): void {
    const now = this.now()
    for (const [sessionId, entry] of this.sessions) {
      if (now - entry.lastActiveAt > this.idleTimeoutMs) {
        entry.session.abort()
        this.sessions.delete(sessionId)
      }
    }
  }
}
