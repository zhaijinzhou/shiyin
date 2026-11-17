/**
 * 本地 CI 门禁（与 .github/workflows/ci.yml 的步骤保持一致）。
 *
 * 用法：pnpm ci
 * 依次执行：类型检查 + 单元/集成测试 + 构建 → E2E 播放冒烟 → E2E 崩溃恢复冒烟。
 * 任一步失败立即以非零码退出。
 */
import { spawnSync } from 'node:child_process'

const isWindows = process.platform === 'win32'
const pnpm = isWindows ? 'pnpm.cmd' : 'pnpm'

const steps = [
  { name: 'Gate（typecheck + test + build）', command: pnpm, args: ['run', 'check'] },
  { name: 'E2E 播放冒烟', command: pnpm, args: ['test:e2e'] },
  { name: 'E2E 崩溃恢复', command: pnpm, args: ['test:crash'] }
]

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

const startedAt = Date.now()
for (const step of steps) {
  console.log(`\n[ci] ▶ ${step.name}`)
  const result = spawnSync(step.command, step.args, { stdio: 'inherit', env, shell: isWindows })
  if (result.status !== 0) {
    console.error(`\n[ci] ✗ 失败：${step.name}（exit=${result.status ?? 'unknown'}）`)
    process.exit(result.status ?? 1)
  }
  console.log(`[ci] ✓ ${step.name}`)
}
console.log(`\n[ci] 全部通过（${((Date.now() - startedAt) / 1000).toFixed(1)}s）`)
