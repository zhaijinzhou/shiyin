/**
 * 发布制品校验（G8）：列出 release/ 下的安装包并输出大小 + SHA256，
 * 供发布说明与交付清单引用。版本号从 package.json 读取。
 *
 * 用法：pnpm verify:dist
 * 前置：pnpm dist
 */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const releaseDir = join(root, 'release')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const version = pkg.version
const expected = [`ShiYin-${version}-setup.exe`, `ShiYin-${version}-portable.exe`]
const warn = []

if (!existsSync(releaseDir)) {
  console.error('[verify] 缺少 release/，请先运行 pnpm dist')
  process.exit(1)
}

const files = readdirSync(releaseDir).filter((name) => /\.(exe|blockmap)$/i.test(name))
if (files.length === 0) {
  console.error('[verify] release/ 中没有安装包')
  process.exit(1)
}

const lines = ['| 制品 | 大小 | SHA256 |', '|---|---:|---|']
for (const name of files.sort()) {
  const path = join(releaseDir, name)
  const size = statSync(path).size
  const hash = createHash('sha256').update(readFileSync(path)).digest('hex').toUpperCase()
  lines.push(`| ${name} | ${(size / 1024 / 1024).toFixed(1)} MB | \`${hash.slice(0, 16)}…\` |`)
  if (name.endsWith('.exe')) process.stdout.write(`${name}  ${(size / 1024 / 1024).toFixed(1)} MB  sha256=${hash}\n`)
}

for (const name of expected) {
  if (!existsSync(join(releaseDir, name))) warn.push(`缺少预期制品：${name}`)
}
const unpacked = join(releaseDir, 'win-unpacked', 'ShiYin.exe')
if (!existsSync(unpacked)) warn.push('缺少 win-unpacked/ShiYin.exe（--dir 构建产物）')

// 原生转写运行时（ADR-047）：必须随包分发，但语音模型不得内置（D-076）
const resourcesDir = join(releaseDir, 'win-unpacked', 'resources')
const sherpaDir = join(resourcesDir, 'sherpa', 'sherpa-onnx-node')
const nativeFiles = [
  join(sherpaDir, 'sherpa-onnx.js'),
  join(sherpaDir, 'node_modules', 'sherpa-onnx-win-x64', 'sherpa-onnx.node'),
  join(sherpaDir, 'node_modules', 'sherpa-onnx-win-x64', 'onnxruntime.dll')
]
for (const file of nativeFiles) {
  if (!existsSync(file)) warn.push('缺少原生转写运行时文件：' + file.replace(releaseDir + '\\', ''))
}
if (existsSync(join(sherpaDir, 'model.int8.onnx'))) {
  warn.push('检测到语音模型被误打包（model.int8.onnx 不应随安装包分发，见 D-076）')
}
if (existsSync(join(resourcesDir, 'sherpa')) && !existsSync(join(resourcesDir, 'sherpa', 'THIRD-PARTY-NOTICES.md'))) {
  warn.push('缺少第三方许可通知：resources/sherpa/THIRD-PARTY-NOTICES.md（sherpa-onnx/ONNX Runtime）')
}
if (existsSync(join(resourcesDir, 'sherpa'))) {
  const nativeBytes = nativeFiles.reduce((sum, file) => sum + (existsSync(file) ? statSync(file).size : 0), 0)
  process.stdout.write('[verify] 原生转写运行时资源存在（关键文件 ' + (nativeBytes / 1024 / 1024).toFixed(1) + 'MB）；未内置语音模型\\n')
}

if (warn.length > 0) {
  for (const message of warn) console.error(`[verify] WARN ${message}`)
  process.exit(1)
}
process.stdout.write(`[verify] OK：v${version} 安装包、便携版与解包产物齐全\n`)
