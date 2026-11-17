import { mergeChunkCues, tokensToCues } from '@shared/asr'
import type { TranscriptCue } from '@shared/transcript'
import type { RecognizedChunk, VadSegment } from './service'

/**
 * 流式转写（REQ-06-001/06-002）——内存有界版本。
 *
 * POC3 教训：一次性保留全部 VAD 段样本会让 RSS 随音频时长增长。
 * 本会话在收到每个已闭合语音段时立即识别、合并 cue，然后丢弃音频样本；
 * 渲染进程按约 30–60s 分块推送 PCM，内存上界≈单段 + 运行时。
 *
 * 同样通过注入接口与 fake 实现做确定性单测；真实 sherpa 适配器在 sherpa.ts。
 */
export interface StreamingVad {
  /** 喂入一块 16kHz 单声道 PCM；返回本次新闭合的语音段（绝对起点）。 */
  accept(samples: Float32Array): VadSegment[]
  /** 输入结束，返回剩余语音段。 */
  flush(): VadSegment[]
}

export interface StreamingRecognizer {
  recognize(input: { samples: Float32Array; sampleRate: number }): RecognizedChunk
}

export interface StreamingSessionDeps {
  vad: StreamingVad
  recognizer: StreamingRecognizer
  onProgress?: (event: { segments: number; cues: number; durationSec: number }) => void
}

export interface StreamingTranscriptionResult {
  cues: TranscriptCue[]
  segments: number
  text: string
  durationSec: number
}

export class TranscriptionSession {
  private readonly deps: StreamingSessionDeps
  private readonly chunkCues: Array<{ offsetSec: number; cues: TranscriptCue[] }> = []
  private samplesSeen = 0
  private segmentsDoneCount = 0
  private aborted = false

  constructor(deps: StreamingSessionDeps) {
    this.deps = deps
  }

  get durationSec(): number {
    return this.samplesSeen / 16000
  }

  /** 已识别完成的语音段数。 */
  get segmentsDone(): number {
    return this.segmentsDoneCount
  }

  /** 推入一块 PCM（16kHz 单声道），立即识别新闭合的语音段。 */
  push(samples: Float32Array): void {
    if (this.aborted) throw new Error('转写会话已取消')
    if (!(samples instanceof Float32Array)) throw new Error('无效的音频分块')
    this.samplesSeen += samples.length
    this.consume(this.deps.vad.accept(samples))
  }

  /** 输入结束：flush 残余段并返回合并后的字幕。 */
  finish(): StreamingTranscriptionResult {
    if (this.aborted) throw new Error('转写会话已取消')
    this.consume(this.deps.vad.flush())
    const cues = mergeChunkCues(this.chunkCues)
    this.deps.onProgress?.({ segments: this.segmentsDoneCount, cues: cues.length, durationSec: this.durationSec })
    return {
      cues,
      segments: this.segmentsDoneCount,
      text: cues.map((cue) => cue.text).join('\n'),
      durationSec: this.durationSec
    }
  }

  abort(): void {
    this.aborted = true
    this.chunkCues.length = 0
  }

  private consume(segments: VadSegment[]): void {
    for (const segment of segments) {
      const recognized = this.deps.recognizer.recognize({ samples: segment.samples, sampleRate: 16000 })
      this.chunkCues.push({ offsetSec: segment.startSec, cues: tokensToCues(recognized.tokens, recognized.timestamps) })
      this.segmentsDoneCount += 1
      this.deps.onProgress?.({ segments: this.segmentsDoneCount, cues: 0, durationSec: this.durationSec })
    }
  }
}
