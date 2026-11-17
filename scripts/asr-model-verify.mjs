/**
 * 模型文件校验：对比官方清单的 SHA256/大小。
 * 用法：node scripts/asr-model-verify.mjs [模型目录]
 *   默认：SHIYIN_ASR_MODEL_DIR 或 ~/.dsh/speech-to-text/sensevoice/models/sensevoice-onnx
 * 退出码：0=全部通过，1=有缺失/不一致。
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { ASR_MODEL_FILES, inspectModel, modelInstallPaths, verifyModelFiles } from '../src/main/transcribe/model-download.ts'

const modelDir =
  process.argv[2] ||
  process.env.SHIYIN_ASR_MODEL_DIR ||
  join(homedir(), '.dsh', 'speech-to-text', 'sensevoice', 'models', 'sensevoice-onnx')

console.log(`[model] 校验目录：${modelDir}`)
const status = inspectModel(modelDir)
console.log(`[model] 状态：${status.state}（${(status.presentBytes / 1024 / 1024).toFixed(1)}MB / ${(status.totalBytes / 1024 / 1024).toFixed(1)}MB）`)
const paths = modelInstallPaths(modelDir)
for (const file of ASR_MODEL_FILES) console.log(`  ${file.name} → ${paths[file.name]}`)

const results = verifyModelFiles(modelDir)
let failed = 0
for (const item of results) {
  if (item.ok) {
    console.log(`  ✓ ${item.name}`)
  } else {
    failed += 1
    console.log(`  ✗ ${item.name}：${item.reason}`)
  }
}
if (failed > 0) {
  console.error(`[model] FAIL（${failed} 个文件不通过）`)
  process.exit(1)
}
console.log('[model] PASS（3 个文件 SHA256/大小一致）')
