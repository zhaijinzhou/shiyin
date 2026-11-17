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

if (warn.length > 0) {
  for (const message of warn) console.error(`[verify] WARN ${message}`)
  process.exit(1)
}
process.stdout.write(`[verify] OK：v${version} 安装包、便携版与解包产物齐全\n`)
