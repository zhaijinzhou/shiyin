import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import type { AsrStatus } from '@shared/contracts'
import type { RecognizedChunk, TranscriptionRecognizer, TranscriptionVad, VadSegment } from './service'
import type { StreamingRecognizer, StreamingVad } from './streaming'

/**
 * sherpa-onnx 适配层（实验批；模型不随安装包分发）。
 *
 * - 原生模块与模型均**惰性加载**：缺失时返回明确状态，不阻塞应用启动；
 * - 模型目录：`SHIYIN_ASR_MODEL_DIR` 或 `<userData>/models/sensevoice`；
 * - 目录内需要 `model.int8.onnx`、`tokens.txt`，以及同级 `../silero/silero_vad.onnx`；
 * - 打包前需把 `sherpa-onnx-node` 移入 dependencies 并配置 asarUnpack（见 ADR-045）。
 */
export interface AsrModelPaths {
  modelDir: string
  modelPath: string
  tokensPath: string
  vadPath: string
}

interface SherpaVadInstance {
  acceptWaveform(samples: Float32Array): void
  isEmpty(): boolean
  front(enableExternalBuffer?: boolean): { start: number; samples: Float32Array }
  pop(): void
  flush(): void
}

interface SherpaRecognizerInstance {
  createStream(): { acceptWaveform(input: { samples: Float32Array; sampleRate: number }): void }
  decode(stream: unknown): void
  getResult(stream: unknown): { tokens?: string[]; timestamps?: number[]; text?: string }
}

interface SherpaStatic {
  readWave(path: string): { sampleRate: number; samples: Float32Array }
  Vad: new (config: unknown, bufferSizeInSeconds: number) => SherpaVadInstance
  OfflineRecognizer: new (config: unknown) => SherpaRecognizerInstance
}

export function resolveAsrModelPaths(input: { modelDir?: string; userData: string; env?: NodeJS.ProcessEnv }): {
  paths: AsrModelPaths
  missing: string[]
} {
  const env = input.env ?? process.env
  const modelDir =
    input.modelDir?.trim() ||
    env.SHIYIN_ASR_MODEL_DIR?.trim() ||
    join(input.userData, 'models', 'sensevoice')
  const modelPath = join(modelDir, 'model.int8.onnx')
  const tokensPath = join(modelDir, 'tokens.txt')
  const vadPath = env.SHIYIN_ASR_VAD_MODEL?.trim() || join(modelDir, '..', 'silero', 'silero_vad.onnx')
  const missing = [modelPath, tokensPath, vadPath].filter((path) => !existsSync(path))
  return { paths: { modelDir, modelPath, tokensPath, vadPath }, missing }
}

let sherpaModule: SherpaStatic | null | undefined

/** 惰性加载原生模块；缺失/加载失败返回 null（不抛异常）。 */
export function loadSherpa(): SherpaStatic | null {
  if (sherpaModule !== undefined) return sherpaModule
  const require = createRequire(import.meta.url)
  try {
    sherpaModule = require('sherpa-onnx-node') as SherpaStatic
    return sherpaModule
  } catch {
    // 打包版：原生模块以 extraResources 放在 <resources>/sherpa（见 ADR-047）
    try {
      const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
      if (resourcesPath) {
        const bundled = join(resourcesPath, 'sherpa', 'sherpa-onnx-node', 'sherpa-onnx.js')
        sherpaModule = require(bundled) as SherpaStatic
        return sherpaModule
      }
    } catch {
      /* fallthrough */
    }
    sherpaModule = null
    return sherpaModule
  }
}

export function getAsrStatus(input: { userData: string; modelDir?: string; env?: NodeJS.ProcessEnv }): AsrStatus {
  const native = loadSherpa() !== null
  const { paths, missing } = resolveAsrModelPaths(input)
  const modelDir = paths.modelDir
  if (!native) {
    return {
      available: false,
      reason: 'native-missing',
      modelDir,
      native: false,
      message: '缺少本地转写原生模块（开发环境需安装 sherpa-onnx-node）'
    }
  }
  if (missing.length > 0) {
    return {
      available: false,
      reason: 'model-missing',
      modelDir,
      native: true,
      message: `未找到语音模型文件：${missing.map((path) => path.split(/[\\/]/).pop()).join('、')}`
    }
  }
  return { available: true, modelDir, native: true }
}

function vadConfig(paths: AsrModelPaths, sampleRate: number): unknown {
  return {
    sileroVad: {
      model: paths.vadPath,
      threshold: 0.5,
      minSilenceDuration: 0.6,
      minSpeechDuration: 0.2,
      maxSpeechDuration: 20,
      windowSize: 512
    },
    sampleRate,
    numThreads: 1,
    provider: 'cpu',
    debug: 0
  }
}

function recognizerConfig(paths: AsrModelPaths): unknown {
  return {
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      senseVoice: { model: paths.modelPath, language: 'auto', useInverseTextNormalization: 1 },
      tokens: paths.tokensPath,
      numThreads: 2,
      provider: 'cpu',
      debug: 0
    },
    decodingMethod: 'greedy_search'
  }
}

/** 批式 VAD（整段输入；长音频优先用流式）。 */
export class SherpaVad implements TranscriptionVad {
  constructor(private readonly paths: AsrModelPaths, private readonly sampleRate = 16000) {}

  split(input: { samples: Float32Array; sampleRate: number }): VadSegment[] {
    const sherpa = loadSherpa()
    if (!sherpa) throw new Error('sherpa-onnx-node 不可用')
    const rate = input.sampleRate || this.sampleRate
    const vad = new sherpa.Vad(vadConfig(this.paths, rate), 60)
    const segments: VadSegment[] = []
    const chunk = Math.round(rate * 0.5)
    const collect = (): void => {
      while (!vad.isEmpty()) {
        const segment = vad.front(false)
        segments.push({ startSec: segment.start / rate, samples: Float32Array.from(segment.samples) })
        vad.pop()
      }
    }
    for (let offset = 0; offset < input.samples.length; offset += chunk) {
      vad.acceptWaveform(input.samples.subarray(offset, Math.min(offset + chunk, input.samples.length)))
      collect()
    }
    vad.flush()
    collect()
    return segments
  }
}

/** 批式识别器（SenseVoice）。 */
export class SherpaRecognizer implements TranscriptionRecognizer {
  constructor(private readonly paths: AsrModelPaths) {}

  recognize(input: { samples: Float32Array; sampleRate: number }): RecognizedChunk {
    const sherpa = loadSherpa()
    if (!sherpa) throw new Error('sherpa-onnx-node 不可用')
    const recognizer = new sherpa.OfflineRecognizer(recognizerConfig(this.paths))
    const stream = recognizer.createStream()
    stream.acceptWaveform({ samples: input.samples, sampleRate: input.sampleRate })
    recognizer.decode(stream)
    const result = recognizer.getResult(stream)
    return { tokens: result.tokens ?? [], timestamps: result.timestamps ?? [], text: (result.text ?? '').trim() }
  }
}

/** 流式 VAD 适配器：保留少量历史样本用于段首 padding，避免长音频累积。 */
export class SherpaStreamingVad implements StreamingVad {
  private readonly vad: SherpaVadInstance
  private history = new Float32Array(0)
  private totalFed = 0
  private readonly padSamples: number
  private readonly historyLimit: number

  constructor(paths: AsrModelPaths, sampleRate = 16000) {
    const sherpa = loadSherpa()
    if (!sherpa) throw new Error('sherpa-onnx-node 不可用')
    this.vad = new sherpa.Vad(vadConfig(paths, sampleRate), 60)
    this.padSamples = Math.round(sampleRate * 0.3)
    this.historyLimit = Math.max(this.padSamples, Math.round(sampleRate))
    this.sampleRate = sampleRate
  }

  private readonly sampleRate: number

  accept(samples: Float32Array): VadSegment[] {
    if (samples.length === 0) return []
    // 以 0.5s 子块喂入并及时取段：这样每次取段时 history 一定覆盖段起点前 0.3s，
    // 既能做段首 padding，也不会把所有段的时间偏移挤压到同一位置。
    const out: VadSegment[] = []
    const sub = Math.round(this.sampleRate * 0.5)
    for (let offset = 0; offset < samples.length; offset += sub) {
      const piece = samples.subarray(offset, Math.min(offset + sub, samples.length))
      this.vad.acceptWaveform(piece)
      const combined = new Float32Array(this.history.length + piece.length)
      combined.set(this.history)
      combined.set(piece, this.history.length)
      this.history = combined.slice(Math.max(0, combined.length - this.historyLimit))
      this.totalFed += piece.length
      out.push(...this.collect())
    }
    return out
  }

  flush(): VadSegment[] {
    this.vad.flush()
    const segments = this.collect()
    this.history = new Float32Array(0)
    return segments
  }

  private collect(): VadSegment[] {
    const out: VadSegment[] = []
    while (!this.vad.isEmpty()) {
      const segment = this.vad.front(false)
      const start = segment.start
      const historyStart = this.totalFed - this.history.length
      const headFrom = Math.max(start - this.padSamples, historyStart)
      const head = start > historyStart ? this.history.subarray(headFrom - historyStart, start - historyStart) : new Float32Array(0)
      const samples = new Float32Array(head.length + segment.samples.length)
      samples.set(head)
      samples.set(segment.samples, head.length)
      // 段起点以 VAD 给出的绝对位置为准；若 history 不足以覆盖段首 padding，则不加 padding
      out.push({ startSec: (start > historyStart ? headFrom : start) / this.sampleRate, samples })
      this.vad.pop()
    }
    return out
  }
}

/** 流式识别器：复用同一 OfflineRecognizer 实例（POC 验证加载约 1s）。 */
export class SherpaStreamingRecognizer implements StreamingRecognizer {
  private recognizer: SherpaRecognizerInstance | null = null

  constructor(private readonly paths: AsrModelPaths) {}

  recognize(input: { samples: Float32Array; sampleRate: number }): RecognizedChunk {
    const sherpa = loadSherpa()
    if (!sherpa) throw new Error('sherpa-onnx-node 不可用')
    if (!this.recognizer) this.recognizer = new sherpa.OfflineRecognizer(recognizerConfig(this.paths))
    const stream = this.recognizer.createStream()
    stream.acceptWaveform({ samples: input.samples, sampleRate: input.sampleRate })
    this.recognizer.decode(stream)
    const result = this.recognizer.getResult(stream)
    return { tokens: result.tokens ?? [], timestamps: result.timestamps ?? [], text: (result.text ?? '').trim() }
  }

  get loaded(): boolean {
    return this.recognizer !== null
  }
}
