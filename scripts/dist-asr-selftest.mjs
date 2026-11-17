/**
 * 打包产物原生模块自检：从 release 的 resources/sherpa 加载 sherpa-onnx-node，
 * 用本机模型识别一段语音，验证 .node/DLL 在打包布局下可加载、可推理。
 *
 * 用法：powershell 设置 SHIYIN_ASR_MODEL_DIR 后：
 *   node scripts/dist-asr-selftest.mjs [resources/sherpa 目录] [wav 路径]
 * 退出码：0=PASS，1=FAIL。
 */
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const sherpaDir = process.argv[2] || join(root, 'release', 'win-unpacked', 'resources', 'sherpa')
const wavPath = process.argv[3] || join(root, '.tmp', 'asr-long-zh.wav')
const modelDir = process.env.SHIYIN_ASR_MODEL_DIR
const sherpaFile = join(sherpaDir, 'sherpa-onnx-node', 'sherpa-onnx.js')
if (!existsSync(sherpaFile)) {
  console.error(`[dist-asr] 缺少打包资源：${sherpaFile}（先运行 pnpm dist:dir）`)
  process.exit(1)
}
if (!existsSync(wavPath)) {
  console.error(`[dist-asr] 缺少语音样本：${wavPath}`)
  process.exit(1)
}
if (!modelDir) {
  console.error('[dist-asr] 请设置 SHIYIN_ASR_MODEL_DIR 指向 SenseVoice 模型目录')
  process.exit(1)
}

const require = createRequire(import.meta.url)
const startedAt = Date.now()
const sherpa = require(sherpaFile)
const wave = sherpa.readWave(wavPath)
const sampleRate = wave.sampleRate || 16000
const recognizer = new sherpa.OfflineRecognizer({
  featConfig: { sampleRate: 16000, featureDim: 80 },
  modelConfig: {
    senseVoice: { model: join(modelDir, 'model.int8.onnx'), language: 'auto', useInverseTextNormalization: 1 },
    tokens: join(modelDir, 'tokens.txt'),
    numThreads: 2,
    provider: 'cpu',
    debug: 0
  },
  decodingMethod: 'greedy_search'
})
const stream = recognizer.createStream()
stream.acceptWaveform({ samples: wave.samples.subarray(0, Math.min(wave.samples.length, sampleRate * 8)), sampleRate })
recognizer.decode(stream)
const result = recognizer.getResult(stream)
const text = (result.text ?? '').trim()
console.log(`[dist-asr] 打包资源加载 ✓（${Date.now() - startedAt}ms）`)
console.log(`[dist-asr] 识别文本：${text}`)
if (!text) {
  console.error('[dist-asr] FAIL 识别为空')
  process.exit(1)
}
console.log('[dist-asr] PASS')
