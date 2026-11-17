import { mergeChunkCues, tokensToCues } from '@shared/asr'
import type { TranscriptCue } from '@shared/transcript'

/**
 * 本地转写编排（REQ-06-001/06-002，实验批）。
 *
 * 分层：
 * - `TranscriptionVad`：语音活动检测（真实实现用 sherpa-onnx Silero VAD）；
 * - `TranscriptionRecognizer`：分段识别（真实实现用 sherpa-onnx SenseVoice）；
 * - `TranscriptionService`：编排切段 → 逐段识别 → 句子 cue 合并 → 进度/取消。
 *
 * 本层不直接依赖原生模块，便于用 fake 实现做确定性单测；
 * 真实 VAD/识别器在后续集成时注入。输入范围（已下载/本地音频）与
 * 解码链路（渲染进程 Web Audio decodeAudioData）见 ADR-045。
 */
export interface VadSegment {
  /** 段在原始音频中的起始秒。 */
  startSec: number
  samples: Float32Array
}

export interface TranscriptionVad {
  split(input: { samples: Float32Array; sampleRate: number }): VadSegment[]
}

export interface RecognizedChunk {
  tokens: string[]
  timestamps: number[]
  text: string
}

export interface TranscriptionRecognizer {
  recognize(input: { samples: Float32Array; sampleRate: number }): RecognizedChunk
}

export type TranscriptionPhase = 'vad' | 'recognize' | 'merge' | 'done'

export interface TranscriptionProgress {
  phase: TranscriptionPhase
  /** 0..1，单调递增。 */
  progress: number
  segments?: number
  cues?: number
}

export interface TranscriptionResult {
  cues: TranscriptCue[]
  segments: number
  durationSec: number
  /** 纯文本（按 cue 换行），供全文搜索/导出复用。 */
  text: string
  totalMs: number
}

export class TranscriptionAbortError extends Error {
  constructor() {
    super('转写已取消')
    this.name = 'AbortError'
  }
}

export interface TranscriptionDeps {
  vad: TranscriptionVad
  recognizer: TranscriptionRecognizer
  onProgress?: (event: TranscriptionProgress) => void
  now?: () => number
}

export class TranscriptionService {
  private readonly deps: TranscriptionDeps
  private readonly now: () => number

  constructor(deps: TranscriptionDeps) {
    this.deps = deps
    this.now = deps.now ?? (() => Date.now())
  }

  async transcribe(input: {
    samples: Float32Array
    sampleRate: number
    signal?: AbortSignal
  }): Promise<TranscriptionResult> {
    const startedAt = this.now()
    const samples = input.samples
    const sampleRate = input.sampleRate
    if (!(sampleRate > 0) || !(samples instanceof Float32Array)) {
      throw new Error('无效的音频输入')
    }
    const abort = (): void => {
      if (input.signal?.aborted) throw new TranscriptionAbortError()
    }
    const report = (event: TranscriptionProgress): void => this.deps.onProgress?.(event)
    abort()

    const durationSec = samples.length / sampleRate
    const segments = this.deps.vad.split({ samples, sampleRate })
    report({ phase: 'vad', progress: 0.1, segments: segments.length })
    abort()

    const chunkCues: Array<{ offsetSec: number; cues: TranscriptCue[] }> = []
    for (let index = 0; index < segments.length; index += 1) {
      abort()
      const segment = segments[index]
      const recognized = this.deps.recognizer.recognize({ samples: segment.samples, sampleRate })
      chunkCues.push({ offsetSec: segment.startSec, cues: tokensToCues(recognized.tokens, recognized.timestamps) })
      const progress = 0.1 + (0.75 * (index + 1)) / Math.max(1, segments.length)
      report({ phase: 'recognize', progress, segments: segments.length })
    }

    abort()
    report({ phase: 'merge', progress: 0.95, segments: segments.length })
    const cues = mergeChunkCues(chunkCues)
    report({ phase: 'done', progress: 1, segments: segments.length, cues: cues.length })
    return {
      cues,
      segments: segments.length,
      durationSec,
      text: cues.map((cue) => cue.text).join('\n'),
      totalMs: this.now() - startedAt
    }
  }
}
