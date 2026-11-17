/**
 * 接管演练自动化（G9）：干净 git worktree → 安装依赖 → 完整 CI →（--full）重打包 + 迁移验证。
 *
 * 用法：
 *   pnpm test:handover          # 安装 + 完整 CI（约 1 分钟）
 *   pnpm test:handover --full   # 额外 pnpm dist（NSIS/portable）+ verify:dist + test:migration（约 4-5 分钟）
 *
 * 说明：不依赖 release/ 与本机 node_modules；worktree 结束后自动清理（--keep 保留）。
 * 产物哈希可能与已发布版本不同（electron-builder 构建时间戳），因此不在此脚本内跑 release:check；
 * 发布一致性由 `pnpm release:check` 在真实发布流程中校验。
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const worktreeDir = join(root, '.tmp', 'handover-check')
const full = process.argv.includes('--full')
const keep = process.argv.includes('--keep')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const results = []
const failures = []

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
delete env.NODE_OPTIONS
delete env.SHIYIN_SCREENSHOT
delete env.SHIYIN_E2E
delete env.SHIYIN_A11Y

/** Windows 下 pnpm 是 .cmd 包装脚本，需通过 shell 执行。 */
function run(label, commandLine, timeoutMs = 600_000) {
  const startedAt = Date.now()
  const result = spawnSync(commandLine, {
    cwd: worktreeDir,
    env,
    stdio: 'pipe',
    encoding: 'utf8',
    timeout: timeoutMs,
    windowsHide: true,
    shell: true
  })
  const ms = Date.now() - startedAt
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
  if (result.error || result.status !== 0) {
    failures.push({ label, ms, status: result.status, error: result.error?.message, output: output.slice(-1500) })
    console.error(`[handover] FAIL ${label}（${ms}ms，exit=${result.status ?? 'error'}）`)
    console.error(output.slice(-1200))
    return false
  }
  results.push({ label, ms })
  console.log(`[handover] OK ${label}（${(ms / 1000).toFixed(1)}s）`)
  return true
}

function git(args) {
  return spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, shell: false })
}

function cleanup() {
  if (keep) return
  git(['worktree', 'remove', '--force', worktreeDir])
  rmSync(worktreeDir, { recursive: true, force: true })
  git(['worktree', 'prune'])
}

function finish() {
  const result = {
    ok: failures.length === 0,
    full,
    commit: git(['rev-parse', '--short', 'HEAD']).stdout?.trim() ?? 'unknown',
    version: pkg.version,
    results,
    failures
  }
  mkdirSync(join(root, '.tmp'), { recursive: true })
  writeFileSync(join(root, '.tmp', 'handover-result.json'), JSON.stringify(result, null, 2), 'utf8')
  console.log(`[handover] ${result.ok ? 'PASS' : 'FAIL'} ${JSON.stringify(result, null, 2)}`)
  cleanup()
  process.exit(result.ok ? 0 : 1)
}

function main() {
  cleanup()
  const add = git(['worktree', 'add', '--detach', worktreeDir, 'HEAD'])
  if (add.status !== 0) {
    console.error('[handover] 无法创建干净 worktree：', `${add.stdout}\n${add.stderr}`)
    process.exit(1)
  }
  console.log('[handover] 已创建干净 worktree（detached HEAD）')

  const steps = [
    ['安装依赖（frozen lockfile）', 'pnpm install --frozen-lockfile', 900_000],
    ['完整 CI 门禁', 'pnpm run ci', 900_000]
  ]
  if (full) {
    steps.push(['重打包（dist）', 'pnpm run dist', 1_800_000])
    steps.push(['制品校验（verify:dist）', 'pnpm run verify:dist', 300_000])
    steps.push(['打包版迁移验证（test:migration）', 'pnpm run test:migration', 600_000])
  }
  for (const [label, commandLine, timeoutMs] of steps) {
    if (!run(label, commandLine, timeoutMs)) break
  }
  finish()
}

main()
