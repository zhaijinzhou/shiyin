/**
 * 本地转写 POC2（REQ-06-001/06-002）：长音频 VAD 切块 + 分块识别 + 句子级时间戳合并。
 *
 * 流程：WAV（16kHz 单声道）→ Silero VAD 切出语音段 → 每段 SenseVoice 识别
 * → token 转句子 cue（相对时间）→ 加段偏移 → 合并/去重 → 输出字幕 cues。
 *
 * 前置：同 asr-poc.mjs（sherpa-onnx-node + SenseVoice + Silero VAD 模型）。
 * 用法：node scripts/asr-poc2.mjs <input.wav> [--json]
 */
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { mergeChunkCues, tokensToCues } from '../src/shared/asr.ts'

const require = createRequire(import.meta.url)
const sherpa = require('sherpa-onnx-node')

const wavPath = process.argv[2]
if (!wavPath || !existsSync(wavPath)) {
  console.error('[asr2] 用法：node scripts/asr-poc2.mjs <input.wav> [--json]')
  process.exit(1)
}
const jsonMode = process.argv.includes('--json')

const modelDir =
  process.env.SHIYIN_ASR_MODEL_DIR ||
  join(homedir(), '.dsh', 'speech-to-text', 'sensevoice', 'models', 'sensevoice-onnx')
const modelPath = join(modelDir, 'model.int8.onnx')
const tokensPath = join(modelDir, 'tokens.txt')
const vadPath = process.env.SHIYIN_ASR_VAD_MODEL || join(modelDir, '..', 'silero', 'silero_vad.onnx')
for (const [label, path] of [
  ['SenseVoice 模型', modelPath],
  ['tokens', tokensPath],
  ['Silero VAD 模型', vadPath]
]) {
  if (!existsSync(path)) {
    console.error(`[asr2] 缺少${label}：${path}`)
    process.exit(1)
  }
}

const wave = sherpa.readWave(wavPath)
const sampleRate = wave.sampleRate || 16000
const totalSec = wave.samples.length / sampleRate
console.log(`[asr2] 音频 ${wavPath}：${totalSec.toFixed(1)}s @ ${sampleRate}Hz`)

// 1) VAD 切块
const vadStartedAt = Date.now()
const vad = new sherpa.Vad(
  {
    sileroVad: {
      model: vadPath,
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
  },
  60
)
const segments = []
// VAD 的起始点常在语音起始之后，前后补 0.2s 避免丢掉首尾音素
const padSec = Math.max(0, Number(process.env.SHIYIN_ASR_PAD_SEC ?? 0.3))
const padSamples = Math.round(sampleRate * padSec)
const chunkSamples = Math.round(sampleRate * 0.5)

function collectSegment(segment) {
  const startSample = Math.max(0, segment.start - padSamples)
  const endSample = Math.min(wave.samples.length, segment.start + segment.samples.length + padSamples)
  segments.push({
    startSec: startSample / sampleRate,
    samples: Float32Array.from(wave.samples.subarray(startSample, endSample))
  })
}
for (let offset = 0; offset < wave.samples.length; offset += chunkSamples) {
  vad.acceptWaveform(wave.samples.subarray(offset, Math.min(offset + chunkSamples, wave.samples.length)))
  while (!vad.isEmpty()) {
    collectSegment(vad.front())
    vad.pop()
  }
}
vad.flush()
while (!vad.isEmpty()) {
  collectSegment(vad.front())
  vad.pop()
}
const vadMs = Date.now() - vadStartedAt
console.log(`[asr2] VAD 切出 ${segments.length} 段（${vadMs}ms）`)

// 2) 分块识别
const recognizer = new sherpa.OfflineRecognizer({
  featConfig: { sampleRate: 16000, featureDim: 80 },
  modelConfig: {
    senseVoice: {
      model: modelPath,
      language: 'auto',
      useInverseTextNormalization: 1
    },
    tokens: tokensPath,
    numThreads: 2,
    provider: 'cpu',
    debug: 0
  },
  decodingMethod: 'greedy_search'
})

const transcribeStartedAt = Date.now()
const chunkCues = []
const segmentStats = []
for (const segment of segments) {
  const stream = recognizer.createStream()
  stream.acceptWaveform({ samples: segment.samples, sampleRate })
  recognizer.decode(stream)
  const result = recognizer.getResult(stream)
  const cues = tokensToCues(result.tokens ?? [], result.timestamps ?? [])
  chunkCues.push({ offsetSec: segment.startSec, cues })
  segmentStats.push({
    startSec: Number(segment.startSec.toFixed(2)),
    durationSec: Number((segment.samples.length / sampleRate).toFixed(2)),
    text: (result.text ?? '').trim(),
    cues: cues.length
  })
}
const transcribeMs = Date.now() - transcribeStartedAt

// 3) 合并为全局字幕
const cues = mergeChunkCues(chunkCues)
const ordered = cues.every((cue, index) => {
  if (cue.end <= cue.start) return false
  if (index === 0) return true
  return cue.start >= cues[index - 1].start - 0.001
})
const withinDuration = cues.every((cue) => cue.start >= 0 && cue.end <= totalSec + 0.5)

const payload = {
  file: wavPath,
  audioSeconds: Number(totalSec.toFixed(2)),
  segments: segments.length,
  cues: cues.length,
  vadMs,
  transcribeMs,
  realTimeFactor: transcribeMs / Math.max(1, totalSec * 1000),
  ordered,
  withinDuration,
  segmentStats,
  preview: cues.slice(0, 8).map((cue) => ({
    start: Number(cue.start.toFixed(2)),
    end: Number(cue.end.toFixed(2)),
    text: cue.text
  }))
}
if (jsonMode) {
  console.log(JSON.stringify(payload, null, 2))
} else {
  console.log(`[asr2] VAD ${segments.length} 段 / 合并后 ${cues.length} 句 / 识别 ${transcribeMs}ms（RTF ${payload.realTimeFactor.toFixed(2)}）`)
  for (const cue of payload.preview) console.log(`  [${cue.start.toFixed(2)}-${cue.end.toFixed(2)}] ${cue.text}`)
}

if (segments.length < 3) {
  console.error('[asr2] FAIL VAD 段数过少，音频可能不含足够语音')
  process.exit(1)
}
if (cues.length < 4) {
  console.error('[asr2] FAIL 字幕句数过少')
  process.exit(1)
}
if (!ordered || !withinDuration) {
  console.error('[asr2] FAIL 时间轴顺序/范围异常')
  process.exit(1)
}
console.log('[asr2] PASS')
