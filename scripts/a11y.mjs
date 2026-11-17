/**
 * 可访问性审计（G6）：构建产物 + 真实 Electron 页面，逐视图运行 axe-core WCAG2 A/AA 扫描。
 * 用法：pnpm a11y（需先 pnpm build）
 * 结果：控制台摘要 + .tmp/a11y-report.json；存在违规时退出码 1（便于纳入 CI 前先清零）。
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mainEntry = join(root, 'out', 'main', 'index.js')
const userDataDir = join(root, '.tmp', 'a11y-userdata')
const reportPath = join(root, '.tmp', 'a11y-report.json')

if (!existsSync(mainEntry)) {
  console.error('[a11y] 缺少 out/main/index.js，请先运行 pnpm build')
  process.exit(1)
}
if (!existsSync(join(root, 'node_modules', 'axe-core', 'axe.min.js'))) {
  console.error('[a11y] 缺少 axe-core，请先 pnpm add -D axe-core')
  process.exit(1)
}
rmSync(userDataDir, { recursive: true, force: true })
mkdirSync(userDataDir, { recursive: true })
rmSync(reportPath, { force: true })

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
delete env.NODE_OPTIONS
delete env.SHIYIN_SCREENSHOT
env.SHIYIN_USER_DATA = userDataDir
env.SHIYIN_SEED = '1'
env.SHIYIN_A11Y = '1'

const child = spawn(electronPath, [root], { env, stdio: ['ignore', 'pipe', 'pipe'] })
let output = ''
const onData = (chunk) => {
  const text = chunk.toString('utf8')
  output += text
  process.stdout.write(text)
}
child.stdout.on('data', onData)
child.stderr.on('data', onData)

const exitCode = await new Promise((resolve) => {
  const timer = setTimeout(() => {
    console.error('[a11y] 超时（120s），强制结束')
    child.kill()
    resolve(124)
  }, 120_000)
  child.on('exit', (code) => {
    clearTimeout(timer)
    resolve(code ?? 1)
  })
})

if (!existsSync(reportPath)) {
  console.error(`[a11y] 未生成报告（exit=${exitCode}）`)
  process.exit(1)
}
const report = JSON.parse(readFileSync(reportPath, 'utf8'))
const counts = new Map()
for (const view of report.views) {
  for (const violation of view.violations) {
    const entry = counts.get(violation.id) ?? { impact: violation.impact, views: new Set(), nodes: 0 }
    entry.views.add(view.view)
    entry.nodes += violation.nodes
    counts.set(violation.id, entry)
  }
}
console.log(`\n[a11y] 违规类别 ${counts.size}，累计节点 ${report.totalNodes}`)
for (const [id, entry] of [...counts.entries()].sort((a, b) => b[1].nodes - a[1].nodes)) {
  console.log(`  - ${id}（${entry.impact ?? 'n/a'}）：${entry.nodes} 节点 @ ${[...entry.views].join(', ')}`)
}
const failed = report.totalNodes > 0
if (failed) console.error('[a11y] 结果：存在违规（报告见 .tmp/a11y-report.json）')
else console.log('[a11y] 结果：PASS（无 WCAG A/AA 违规）')
process.exit(failed ? 1 : 0)
