/**
 * 发布一致性检查（G8）：版本 ↔ 发布说明 ↔ 制品 SHA256 ↔ 标签 ↔ 文档/制品门禁。
 *
 * 前置：`pnpm dist`（release/ 有当前版本安装包与解包目录）。
 * 用法：pnpm release:check
 * 退出码：0=PASS，1=FAIL。
 *
 * 说明：CI 不构建安装包，故该检查在发布时手动执行（已写入 docs/16/17 发布清单）。
 */
import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const version = pkg.version
const failures = []
const evidence = []
const warnings = []
const fail = (message) => {
  failures.push(message)
  console.error(`[release] FAIL ${message}`)
}
const ok = (message) => {
  evidence.push(message)
  console.log(`[release] OK ${message}`)
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex').toUpperCase()
}

function run(command) {
  try {
    execSync(command, { cwd: root, stdio: 'pipe', encoding: 'utf8' })
    return { ok: true }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
}

// 1) 发布说明存在
const notePath = join(root, 'docs', `14-发布说明-v${version}.md`)
if (!existsSync(notePath)) fail(`缺少发布说明 docs/14-发布说明-v${version}.md`)
else {
  ok(`发布说明存在：docs/14-发布说明-v${version}.md`)
  const note = readFileSync(notePath, 'utf8')
  if (!note.includes(`v${version}`)) fail('发布说明未包含当前版本号')
}

// 2) 制品存在 + SHA256 与发布说明一致
const artifacts = [
  { name: `ShiYin-${version}-setup.exe`, label: '安装包' },
  { name: `ShiYin-${version}-portable.exe`, label: '便携版' }
]
const noteText = existsSync(notePath) ? readFileSync(notePath, 'utf8') : ''
for (const artifact of artifacts) {
  const path = join(root, 'release', artifact.name)
  if (!existsSync(path)) {
    fail(`缺少制品 release/${artifact.name}`)
    continue
  }
  const sizeMb = statSync(path).size / 1024 / 1024
  const hash = sha256(path)
  ok(`${artifact.label} ${artifact.name} ${sizeMb.toFixed(1)}MB sha256=${hash.slice(0, 16)}…`)
  const hashFound = noteText.toUpperCase().includes(hash)
  const sizePattern = new RegExp(artifact.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[^\\n]*?([0-9.]+) MB', 'i')
  const sizeMatch = sizePattern.exec(noteText)
  if (!hashFound) fail(`${artifact.name} 的 SHA256 未在发布说明中声明（实际 ${hash}）`)
  else ok(`${artifact.name} SHA256 与发布说明一致`)
  if (sizeMatch && Math.abs(Number(sizeMatch[1]) - sizeMb) > 0.2) {
    fail(`${artifact.name} 大小 ${sizeMb.toFixed(1)}MB 与发布说明 ${sizeMatch[1]}MB 不一致`)
  }
}

// 3) Git 标签与当前提交
let tags = ''
try {
  tags = execSync('git tag --points-at HEAD', { cwd: root, encoding: 'utf8' }).trim()
} catch {
  tags = ''
}
if (!tags.split('\n').map((tag) => tag.trim()).includes(`REL-${version}`)) {
  fail(`当前 HEAD 未打 REL-${version} 标签（实际标签：${tags || '无'}）`)
} else {
  ok(`标签 REL-${version} 指向当前提交`)
}

// 4) 文档一致性与制品校验
const docsCheck = run('node scripts/check-docs.mjs')
if (!docsCheck.ok) fail(`docs 一致性检查失败：${docsCheck.message?.slice(0, 300)}`)
else ok('文档一致性检查通过（ADR/D/KI/REL/计数/需求/截图）')

const distCheck = run('node scripts/verify-dist.mjs')
if (!distCheck.ok) fail(`制品校验失败：${distCheck.message?.slice(0, 300)}`)
else ok('制品校验通过（安装包/便携版/解包 + 原生运行时 + 模型未内置）')

// 5) 发布就绪提示：这些项无法自动完成，但必须让发布者看到
const g7Checklist = existsSync(join(root, 'docs', '15-手工验收清单.md'))
  ? readFileSync(join(root, 'docs', '15-手工验收清单.md'), 'utf8')
  : ''
if (!g7Checklist.includes('G7 最终结论') || !g7Checklist.includes('通过')) {
  warnings.push('G7 人工验收结论未在 docs/15 记录')
} else {
  ok('G7 人工验收结论已记录（docs/15）')
}
const deliveryDoc = join(root, 'docs', `20-交付清单与第三方许可-v${version}.md`)
if (!existsSync(deliveryDoc)) warnings.push(`缺少交付/许可清单 docs/20-交付清单与第三方许可-v${version}.md`)
else ok('交付/许可清单存在（docs/20）')
warnings.push('代码签名未启用（D-066，内测包）')
warnings.push('干净机 / Windows 10 / macOS / Linux 未验证（G8 已知缺口）')
warnings.push('HLS 暂不支持（KI-043）；第三方同步仅接口预留（D-069）')
for (const warning of warnings) console.warn(`[release] WARN ${warning}`)

const summary = { ok: failures.length === 0, version, failures, warnings, evidence }
console.log(`[release] ${failures.length === 0 ? 'PASS' : 'FAIL'} ${JSON.stringify(summary, null, 2)}`)
process.exit(failures.length === 0 ? 0 : 1)
