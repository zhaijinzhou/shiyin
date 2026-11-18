/**
 * G10 维护检查清单（脚本化）：核心文件/标签/制品/文档/维护手册是否齐全。
 * 用法：pnpm maintain:check
 * 退出码：0=基础项齐全（警告项需人工确认），1=核心项缺失。
 */
import { execSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const ciMode = process.argv.includes('--ci')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const version = pkg.version
const failures = []
const warnings = []
const checks = []

function check(name, ok, detail = '') {
  checks.push({ name, ok, detail })
  if (!ok) failures.push(name + (detail ? `（${detail}）` : ''))
}

function warn(name, detail = '') {
  warnings.push({ name, detail })
}

function git(command) {
  try {
    return execSync(command, { cwd: root, encoding: 'utf8' }).trim()
  } catch {
    return ''
  }
}

check('packageManager 锁定', typeof pkg.scripts === 'object' && Boolean(pkg.packageManager), String(pkg.packageManager ?? '缺失'))
check('pnpm-lock.yaml 存在', existsSync(join(root, 'pnpm-lock.yaml')))
check('发布说明存在', existsSync(join(root, 'docs', `14-发布说明-v${version}.md`)), `docs/14-发布说明-v${version}.md`)
check('交付清单存在', existsSync(join(root, 'docs', `20-交付清单与第三方许可-v${version}.md`)))
if (ciMode) {
  if (!existsSync(join(root, 'docs', `26-发布报告-v${version}.md`))) warn('发布报告缺失', '发布前生成')
} else {
  check('发布报告存在', existsSync(join(root, 'docs', `26-发布报告-v${version}.md`)))
}
check('接管执行包存在', existsSync(join(root, 'docs', '27-独立接管执行包.md')))
check('维护手册存在', existsSync(join(root, 'docs', '28-维护运行手册.md')))
check('故障排查手册存在', existsSync(join(root, 'docs', '24-故障排查与运维手册.md')))
check('自动备份脚本存在', existsSync(join(root, 'scripts', 'userdata-backup.mjs')))
check('安装器验收脚本存在', existsSync(join(root, 'scripts', 'installer-check.mjs')))
check('发布报告脚本存在', existsSync(join(root, 'scripts', 'release-report.mjs')))

const tags = git('git tag -l "REL-*"').split('\n').filter(Boolean)
check('REL 标签存在', tags.length > 0, `${tags.length} 个`)
const headTags = git('git tag --points-at HEAD').split('\n').filter(Boolean)
if (!headTags.includes(`REL-${version}`)) {
  if (ciMode) console.log('  ⬜ 当前 HEAD 未打 REL 版本标签（CI 检出允许）')
  else warn('当前 HEAD 未打 REL 版本标签', headTags.join(',') || '无')
}
else checks.push({ name: '当前 HEAD 标签', ok: true, detail: `REL-${version}` })

for (const kind of ['setup', 'portable']) {
  const artifact = join(root, 'release', `ShiYin-${version}-${kind}.exe`)
  if (!existsSync(artifact)) {
    if (ciMode) warn(`缺少本版本制品 ShiYin-${version}-${kind}.exe`, 'CI 不打包，允许')
    else warn(`缺少本版本制品 ShiYin-${version}-${kind}.exe`, '如刚升版本需先 pnpm dist')
  }
  else checks.push({ name: `制品 ${kind}`, ok: true, detail: '' })
}

warn('代码签名未启用（D-066）')
warn('干净机 / Windows 10 / macOS / Linux 未验证（G8 缺口）')
warn('HLS 暂不支持（KI-043）；第三方同步仅接口（D-069）')
warn('维护前建议手动触发一次自动备份并验证恢复')

console.log('维护检查：')
for (const item of checks) {
  console.log(`  ${item.ok ? '✅' : '❌'} ${item.name}${item.detail ? `（${item.detail}）` : ''}`)
}
for (const item of warnings) {
  console.log(`  ⬜ ${item.name}${item.detail ? `：${item.detail}` : ''}`)
}
const summary = { ok: failures.length === 0, version, failures, warnings }
console.log(`[maintain] ${summary.ok ? 'PASS（基础项齐全；⬜ 需人工确认）' : 'FAIL'} ${JSON.stringify(summary, null, 2)}`)
process.exit(summary.ok ? 0 : 1)
