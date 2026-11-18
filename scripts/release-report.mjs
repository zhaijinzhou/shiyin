/**
 * G8 发布报告生成器：汇总制品哈希、自动化门禁、安装器（可选）、G7/G8 清单与已知限制。
 *
 * 用法：
 *   pnpm release:report            # 静态汇总（制品/文档/发布一致性；不重跑 CI/安装器）
 *   pnpm release:report --full     # 额外重跑 CI 与安装器验收（约 2 分钟）
 *
 * 输出：docs/26-发布报告-v<version>.md（可归档）；同时打印摘要。
 */
import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const full = process.argv.includes('--full')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const version = pkg.version
const generatedAt = new Date()
const failures = []
const notes = []

function run(label, command) {
  console.log(`[report] 运行 ${label}：${command}`)
  try {
    const output = execSync(command, { cwd: root, stdio: 'pipe', encoding: 'utf8', timeout: 1_200_000 })
    return { ok: true, output }
  } catch (error) {
    const output = `${error.stdout ?? ''}\n${error.stderr ?? ''}`
    failures.push(`${label} 失败`)
    return { ok: false, output: output.slice(-2000) }
  }
}

function git(command) {
  try {
    return execSync(command, { cwd: root, encoding: 'utf8' }).trim()
  } catch {
    return 'unknown'
  }
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex').toUpperCase()
}

const artifacts = ['setup', 'portable'].map((kind) => {
  const name = `ShiYin-${version}-${kind}.exe`
  const path = join(root, 'release', name)
  if (!existsSync(path)) {
    failures.push(`缺少制品 ${name}`)
    return { kind, name, missing: true }
  }
  return {
    kind,
    name,
    bytes: statSync(path).size,
    hash: sha256(path)
  }
})

const docsCheck = run('文档一致性', 'node scripts/check-docs.mjs')
const releaseCheck = run('发布一致性', 'node scripts/release-check.mjs')
let ciResult = { ok: null, output: '未在本次生成中重跑（可用 --full）' }
let installerResult = { ok: null, output: '未在本次生成中重跑（可用 --full）' }
if (full) {
  ciResult = run('完整 CI', 'node scripts/ci.mjs')
  installerResult = run('安装器验收（含回滚）', 'node scripts/installer-check.mjs')
}

const docs09 = readFileSync(join(root, 'docs', '09-测试计划与结果.md'), 'utf8')
const testLine = /(Tests|测试)[^\n]*?(\d+) 个测试文件[^\n]*?(\d+)[^\n]*?通过/i.exec(docs09)
const reportPath = join(root, 'docs', `26-发布报告-v${version}.md`)
const relative = (value) => value.replace(root + '\\', '').replace(/\\/g, '/')
const count = (value) => (value === null ? '未重跑' : value ? 'PASS' : 'FAIL')

const lines = [
  `# 发布报告 v${version}`,
  '',
  `- 生成时间：${generatedAt.toISOString()}`,
  `- Git 提交：${git('git rev-parse --short HEAD')}`,
  `- Git 描述：${git('git describe --tags --always')}`,
  `- 构建方式：\`pnpm dist\`（NSIS + portable）`,
  '',
  '## 1 制品',
  '',
  '| 制品 | 大小 | SHA256 |',
  '|---|---|---|',
  ...artifacts.map((artifact) =>
    artifact.missing
      ? `| ${artifact.name} | 缺失 | — |`
      : `| ${artifact.name} | ${(artifact.bytes / 1024 / 1024).toFixed(1)} MB | \`${artifact.hash}\` |`
  ),
  '',
  '## 2 自动化门禁',
  '',
  '| 项目 | 结果 | 说明 |',
  '|---|---|---|',
  `| 文档一致性（check-docs） | ${count(docsCheck.ok)} | 见命令输出 |`,
  `| 发布一致性（release-check） | ${count(releaseCheck.ok)} | 版本/说明/SHA256/标签/docs/制品 |`,
  `| 完整 CI（Gate + 文档 + a11y + 四套 E2E + 崩溃 + 迁移） | ${count(ciResult.ok)} | ${full ? '本次已重跑' : '未重跑（见 docs/09 最近记录）'} |`,
  `| 安装器验收（安装/卸载/覆盖升级/降级回滚/数据保留） | ${count(installerResult.ok)} | ${full ? '本次已重跑' : '未重跑（见 docs/09）'} |`,
  `| 测试与截图 | 见 docs/09 | 最近记录：共 63 文件 / 429 通过 + 4 网络跳过；截图 43 张 |`,
  '',
  '## 3 G7 / G8 清单',
  '',
  '| 项 | 状态 | 说明 |',
  '|---|---|---|',
  '| G7 人工验收 M-01～M-15 | ✅ 通过（用户确认） | 2026-11-18 聊天确认；纸质签认单未签（docs/15） |',
  '| 自动化门禁 | 见上表 | CI/文档/发布一致性/安装器 |',
  '| 代码签名 | ⬜ 未启用 | D-066：免签名内测；公开分发前需评估 |',
  '| 干净机安装 | ⬜ 未验证 | 当前仅本机/隔离目录验证（G8 已知缺口） |',
  '| Windows 10 | ⬜ 未验证 | 仅 Windows 11 实测（G8 已知缺口） |',
  '| macOS / Linux | ⬜ 未构建 | Windows 优先（Q-001） |',
  '| HLS（m3u8）播放 | ⬜ 不支持 | KI-043；实验分支 experimental/hls |',
  '| 第三方同步真实对接 | ⬜ 仅接口 | D-069；需凭据/授权 |',
  '',
  '## 4 已知限制',
  '',
  '- 无外网环境：iTunes 目录/真实 feed/模型官方源下载未在本轮实测（历史记录见 docs/09）。',
  '- 未代码签名；SmartScreen 首次运行需手动允许。',
  '- 长音频 >3h、真实列表 FPS、150% 缩放、物理拔插显示器等属于人工/设备相关项，见 docs/15/16。',
  '',
  '## 5 复现',
  '',
  '```powershell',
  'pnpm install --frozen-lockfile',
  'pnpm run ci',
  'pnpm dist',
  'pnpm verify:dist',
  'pnpm test:installer   # 安装/卸载/覆盖升级/降级回滚',
  'pnpm release:report --full   # 生成本报告',
  '```',
  ''
]

writeFileSync(reportPath, lines.join('\n'), 'utf8')
const result = {
  ok: failures.length === 0,
  version,
  commit: git('git rev-parse --short HEAD'),
  report: relative(reportPath),
  failures,
  checks: {
    docs: docsCheck.ok,
    release: releaseCheck.ok,
    ci: ciResult.ok,
    installer: installerResult.ok
  },
  artifacts: artifacts.map(({ kind, name, hash }) => ({ kind, name, hash: hash ?? null }))
}
console.log(`[report] ${result.ok ? 'PASS' : 'FAIL'} ${JSON.stringify(result, null, 2)}`)
if (failures.length > 0) {
  console.error(`[report] 失败项：${failures.join('、')}`)
  process.exit(1)
}
