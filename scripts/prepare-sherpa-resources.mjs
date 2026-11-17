/**
 * 打包前准备 sherpa-onnx 原生资源（Windows x64）。
 *
 * 原因：`sherpa-onnx-node` 是原生模块（.node + DLL），走 pnpm 符号链接结构时
 * 直接作为 production dependency 打包不可靠；改为把 JS 包与平台二进制复制到
 * `resources/sherpa/`，由 electron-builder 作为 extraResources 放进安装包。
 * 运行时 `loadSherpa()` 在 require 失败后回退到 `<resources>/sherpa/sherpa-onnx-node/sherpa-onnx.js`。
 *
 * 同时生成 THIRD-PARTY-NOTICES.md（sherpa-onnx / ONNX Runtime 许可说明）。
 * 注意：不复制 240MB 语音模型（模型由应用内首次使用下载，Q-018/D-076）。
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const sourceDir = join(root, 'node_modules', 'sherpa-onnx-node')
const targetDir = join(root, 'resources', 'sherpa')
const platformName = 'sherpa-onnx-win-x64'

if (!existsSync(sourceDir)) {
  console.error('[sherpa] 缺少 node_modules/sherpa-onnx-node，请先 pnpm install')
  process.exit(1)
}

const require = createRequire(import.meta.url)
let platformDir
try {
  platformDir = dirname(require.resolve(`${platformName}/package.json`))
} catch {
  platformDir = join(root, 'node_modules', '.pnpm', `${platformName}@2.0.1`, 'node_modules', platformName)
}
if (!existsSync(join(platformDir, 'sherpa-onnx.node'))) {
  console.error(`[sherpa] 缺少平台原生包（${platformDir}），Windows x64 构建需要 ${platformName}`)
  process.exit(1)
}

rmSync(targetDir, { recursive: true, force: true })
const packageTarget = join(targetDir, 'sherpa-onnx-node')
const addonTarget = join(packageTarget, 'node_modules', platformName)
mkdirSync(addonTarget, { recursive: true })

let bytes = 0
for (const name of readdirSync(sourceDir)) {
  if (!name.endsWith('.js') && name !== 'package.json' && name !== 'README.md' && !/^LICENSE/i.test(name)) continue
  copyFileSync(join(sourceDir, name), join(packageTarget, name))
  bytes += statSync(join(sourceDir, name)).size
}
for (const name of readdirSync(platformDir)) {
  if (!/\.(node|dll|js|json|md)$/i.test(name) && !/^LICENSE/i.test(name)) continue
  copyFileSync(join(platformDir, name), join(addonTarget, name))
  bytes += statSync(join(platformDir, name)).size
}
// 兼容 addon.js 的 `../sherpa-onnx-win-x64/...` 探测路径
const sibling = join(targetDir, platformName)
mkdirSync(sibling, { recursive: true })
for (const name of readdirSync(addonTarget)) copyFileSync(join(addonTarget, name), join(sibling, name))

const notices = `# Third-party notices — sherpa-onnx runtime

This directory contains the native runtime for local speech transcription.

- **sherpa-onnx / sherpa-onnx-node / sherpa-onnx-win-x64** (v2.0.1): Apache License 2.0.
  Upstream: https://github.com/k2-fsa/sherpa-onnx
- **ONNX Runtime** (bundled as \`onnxruntime.dll\` / \`onnxruntime_providers_shared.dll\`):
  MIT License. Upstream: https://github.com/microsoft/onnxruntime
- The speech model weights (SenseVoice / Silero VAD) are **not bundled**. They are downloaded
  by the user at first use and are governed by their upstream model licenses.

Full license texts are available at the upstream project URLs above. The Electron/Chromium
license files are distributed at the installation root (\`LICENSE.electron.txt\`,
\`LICENSES.chromium.html\`).
`
writeFileSync(join(targetDir, 'THIRD-PARTY-NOTICES.md'), notices, 'utf8')

console.log(`[sherpa] 已准备 ${targetDir}（${(bytes / 1024 / 1024).toFixed(1)}MB，含原生 .node/DLL + THIRD-PARTY-NOTICES；不含语音模型）`)
