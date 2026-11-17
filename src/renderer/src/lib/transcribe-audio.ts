import { api } from './api'

/**
 * 本地转写前端链路（REQ-06-001/06-002，实验批）。
 *
 * 渲染进程解码「已下载/本地音频」→ 16kHz 单声道 → 约 30s 一块推送主进程；
 * 主进程流式 VAD+识别，finish 时写入字幕缓存。远程流不会抓取/上传。
 */
export type TranscribePhase = 'decode' | 'upload' | 'recognize' | 'done'

export interface TranscribeProgress {
  phase: TranscribePhase
  value: number
}

export interface TranscribeEpisodeResult {
  cues: number
  segments: number
  durationSec: number
  saved: boolean
}

/** AudioBuffer（任意采样率/声道）→ 16kHz 单声道 Float32。 */
export async function decodeAudioToMono16k(data: ArrayBuffer): Promise<Float32Array> {
  const AudioContextCtor = window.AudioContext
  const context = new AudioContextCtor()
  try {
    const buffer = await context.decodeAudioData(data.slice(0))
    let mono: Float32Array
    if (buffer.numberOfChannels === 1) {
      mono = buffer.getChannelData(0)
    } else {
      mono = new Float32Array(buffer.length)
      for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
        const data = buffer.getChannelData(channel)
        for (let index = 0; index < buffer.length; index += 1) mono[index] += data[index] / buffer.numberOfChannels
      }
    }
    if (buffer.sampleRate === 16000) return mono
    const targetLength = Math.max(1, Math.ceil(buffer.duration * 16000))
    const offline = new OfflineAudioContext(1, targetLength, 16000)
    const source = offline.createBufferSource()
    source.buffer = buffer
    source.connect(offline.destination)
    source.start(0)
    const rendered = await offline.startRendering()
    return rendered.getChannelData(0)
  } finally {
    void context.close().catch(() => {})
  }
}

/**
 * 完整转写流程：fetch 本地音频 → 解码 → start/push…/finish。
 * 调用方负责在 UI 中展示进度；取消通过 AbortSignal（会调用 cancel 清理主进程会话）。
 */
export async function transcribeEpisode(input: {
  episodeId: string
  url: string
  onProgress?: (progress: TranscribeProgress) => void
  signal?: AbortSignal
}): Promise<TranscribeEpisodeResult> {
  const report = (phase: TranscribePhase, value: number): void => input.onProgress?.({ phase, value })
  report('decode', 0.02)
  const response = await fetch(input.url)
  if (!response.ok) throw new Error(`音频读取失败（${response.status}）`)
  const buffer = await response.arrayBuffer()
  const samples = await decodeAudioToMono16k(buffer)
  report('upload', 0.2)

  const { sessionId } = await api.asr.start({ episodeId: input.episodeId })
  let finished = false
  try {
    const chunkSize = 16000 * 30
    for (let offset = 0; offset < samples.length; offset += chunkSize) {
      if (input.signal?.aborted) throw new DOMException('转写已取消', 'AbortError')
      await api.asr.push({ sessionId, samples: samples.subarray(offset, Math.min(offset + chunkSize, samples.length)) })
      report('recognize', 0.2 + 0.75 * Math.min(1, (offset + chunkSize) / Math.max(1, samples.length)))
    }
    const result = await api.asr.finish({ sessionId })
    finished = true
    report('done', 1)
    return result
  } finally {
    if (!finished) await api.asr.cancel({ sessionId }).catch(() => {})
  }
}
