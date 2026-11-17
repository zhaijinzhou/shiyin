/**
 * 本地转写 POC3：长音频性能/内存实测（REQ-06-001 集成前验证）。
 *
 * 流程同 asr-poc2：Silero VAD 切段 → 分段 SenseVoice 识别 → 句子 cue 合并；
 * 额外统计：音频时长、段数、句数、VAD/识别耗时、RTF、进程 RSS 峰值。
 *
 * 用法：node scripts/asr-poc3.mjs <long.wav> [--json]
 * 判定：RTF < 0.5 且句数 ≥ 段数、时间轴有序；否则 FAIL。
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
  console.error('[asr3] 用法：node scripts/asr-poc3.mjs <long.wav> [--json]')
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
    console.error(`[asr3] 缺少${label}：${path}`)
    process.exit(1)
  }
}

const rssStart = process.memoryUsage().rss
const wave = sherpa.readWave(wavPath)
const sampleRate = wave.sampleRate || 16000
const totalSec = wave.samples.length / sampleRate
console.log(`[asr3] 音频 ${totalSec.toFixed(1)}s @ ${sampleRate}Hz（RSS ${(rssStart / 1024 / 1024).toFixed(0)}MB）`)

// VAD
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
const padSamples = Math.round(sampleRate * Math.max(0, Number(process.env.SHIYIN_ASR_PAD_SEC ?? 0.3)))
const collect = (segment) => ({
  startSec: Math.max(0, segment.start - padSamples) / sampleRate,
  samples: Float32Array.from(
    wave.samples.subarray(
      Math.max(0, segment.start - padSamples),
      Math.min(wave.samples.length, segment.start + segment.samples.length + padSamples)
    )
  )
})
const segments = []
const chunkSamples = Math.round(sampleRate * 0.5)
for (let offset = 0; offset < wave.samples.length; offset += chunkSamples) {
  vad.acceptWaveform(wave.samples.subarray(offset, Math.min(offset + chunkSamples, wave.samples.length)))
  while (!vad.isEmpty()) {
    segments.push(collect(vad.front()))
    vad.pop()
  }
}
vad.flush()
while (!vad.isEmpty()) {
  segments.push(collect(vad.front()))
  vad.pop()
}
const vadMs = Date.now() - vadStartedAt

// 识别
const recognizer = new sherpa.OfflineRecognizer({
  featConfig: { sampleRate: 16000, featureDim: 80 },
  modelConfig: {
    senseVoice: { model: modelPath, language: 'auto', useInverseTextNormalization: 1 },
    tokens: tokensPath,
    numThreads: 2,
    provider: 'cpu',
    debug: 0
  },
  decodingMethod: 'greedy_search'
})
const recognizeStartedAt = Date.now()
const chunkCues = []
for (const segment of segments) {
  const stream = recognizer.createStream()
  stream.acceptWaveform({ samples: segment.samples, sampleRate })
  recognizer.decode(stream)
  const result = recognizer.getResult(stream)
  chunkCues.push({ offsetSec: segment.startSec, cues: tokensToCues(result.tokens ?? [], result.timestamps ?? []) })
}
const recognizeMs = Date.now() - recognizeStartedAt
const cues = mergeChunkCues(chunkCues)
const rssEnd = process.memoryUsage().rss
const ordered = cues.every((cue, index) => cue.end > cue.start && (index === 0 || cue.start >= cues[index - 1].start - 0.001))
const totalMs = vadMs + recognizeMs

const payload = {
  file: wavPath,
  audioSeconds: Number(totalSec.toFixed(2)),
  segments: segments.length,
  cues: cues.length,
  vadMs,
  recognizeMs,
  totalMs,
  realTimeFactor: Number((totalMs / Math.max(1, totalSec * 1000)).toFixed(3)),
  rssStartMb: Number((rssStart / 1024 / 1024).toFixed(0)),
  rssEndMb: Number((rssEnd / 1024 / 1024).toFixed(0)),
  rssDeltaMb: Number(((rssEnd - rssStart) / 1024 / 1024).toFixed(0)),
  ordered,
  preview: cues.slice(0, 5).map((cue) => ({ start: Number(cue.start.toFixed(2)), end: Number(cue.end.toFixed(2)), text: cue.text }))
}
if (jsonMode) console.log(JSON.stringify(payload, null, 2))
else {
  console.log(`[asr3] 段=${segments.length} 句=${cues.length} VAD=${vadMs}ms 识别=${recognizeMs}ms RTF=${payload.realTimeFactor}`)
  console.log(`[asr3] RSS ${payload.rssStartMb}MB → ${payload.rssEndMb}MB（Δ${payload.rssDeltaMb}MB）`)
  for (const cue of payload.preview) console.log(`  [${cue.start}-${cue.end}] ${cue.text}`)
}

if (!ordered) {
  console.error('[asr3] FAIL 时间轴异常')
  process.exit(1)
}
if (payload.realTimeFactor >= 0.5) {
  console.error(`[asr3] FAIL RTF 过高（${payload.realTimeFactor} ≥ 0.5）`)
  process.exit(1)
}
if (segments.length === 0 || cues.length < segments.length) {
  console.error('[asr3] FAIL 段/句数量异常')
  process.exit(1)
}
console.log('[asr3] PASS')
