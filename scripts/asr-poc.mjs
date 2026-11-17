/**
 * 本地语音转写 POC（REQ-06-001 / Q-005）
 *
 * 技术选型参考 DSH `@deepseek-ai/dsh-experimental-voice-input-bundle`：
 * sherpa-onnx（离线 ONNX 推理）+ SenseVoice 多语种模型 + Silero VAD。
 * 本脚本只验证「模型可加载、WAV 可识别、结果非空、耗时可控」，
 * 不修改应用数据、不联网、不下载模型。
 *
 * 前置：
 * - `pnpm add -D sherpa-onnx-node@2.0.1`
 * - 模型目录（默认指向本机已存在的 DSH 语音模型，可用 SHIYIN_ASR_MODEL_DIR 覆盖）：
 *   model.int8.onnx + tokens.txt
 * - 16kHz 单声道 WAV 输入（可用 Windows SAPI 生成，见 docs/18）
 *
 * 用法：node scripts/asr-poc.mjs <input.wav> [--json]
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const sherpa = require('sherpa-onnx-node')

const wavPath = process.argv[2]
if (!wavPath || !existsSync(wavPath)) {
  console.error('[asr] 用法：node scripts/asr-poc.mjs <input.wav> [--json]')
  process.exit(1)
}

const modelDir =
  process.env.SHIYIN_ASR_MODEL_DIR ||
  join(homedir(), '.dsh', 'speech-to-text', 'sensevoice', 'models', 'sensevoice-onnx')
const modelPath = join(modelDir, 'model.int8.onnx')
const tokensPath = join(modelDir, 'tokens.txt')
if (!existsSync(modelPath) || !existsSync(tokensPath)) {
  console.error(`[asr] 缺少模型文件：${modelPath} / ${tokensPath}`)
  console.error('[asr] 可用 SHIYIN_ASR_MODEL_DIR 指向包含 model.int8.onnx 与 tokens.txt 的目录')
  process.exit(1)
}

const config = {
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
}

console.log('[asr] 加载 SenseVoice 模型…')
const loadStartedAt = Date.now()
const recognizer = new sherpa.OfflineRecognizer(config)
const loadMs = Date.now() - loadStartedAt
console.log(`[asr] 模型加载完成 ${loadMs}ms`)

const wave = sherpa.readWave(wavPath)
console.log(`[asr] 音频：${wavPath} sampleRate=${wave.sampleRate} samples=${wave.samples.length}`)

const startedAt = Date.now()
const stream = recognizer.createStream()
stream.acceptWaveform({ samples: wave.samples, sampleRate: wave.sampleRate })
recognizer.decode(stream)
const result = recognizer.getResult(stream)
const elapsedMs = Date.now() - startedAt

const payload = {
  text: (result.text ?? '').trim(),
  loadMs,
  decodeMs: elapsedMs,
  audioSeconds: wave.samples.length / (wave.sampleRate || 16000),
  sampleRate: wave.sampleRate,
  tokens: (result.tokens ?? []).length,
  timestamps: (result.timestamps ?? []).length
}
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(payload, null, 2))
} else {
  console.log(`[asr] 转写结果（${elapsedMs}ms，音频 ${payload.audioSeconds.toFixed(1)}s）：`)
  console.log(payload.text)
}
if (!payload.text) {
  console.error('[asr] FAIL 转写结果为空')
  process.exit(1)
}
console.log('[asr] PASS')
