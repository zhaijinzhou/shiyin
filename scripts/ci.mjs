/**
 * 本地 CI 门禁（与 .github/workflows/ci.yml 的步骤保持一致）。
 *
 * 用法：pnpm ci
 * 依次执行：类型检查 + 单元/集成测试 + 构建 → E2E 播放冒烟 → E2E 崩溃恢复冒烟。
 * 任一步失败立即以非零码退出。
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const isWindows = process.platform === 'win32'
const pnpm = isWindows ? 'pnpm.cmd' : 'pnpm'

const steps = [
  { name: 'Gate（typecheck + test + build）', command: pnpm, args: ['run', 'check'] },
  { name: '文档一致性（编号/计数/发布说明）', command: pnpm, args: ['run', 'check:docs'] },
  { name: '维护检查（maintain:check --ci）', command: 'node', args: ['scripts/maintenance-check.mjs', '--ci'] },
  { name: '可访问性审计（axe-core WCAG A/AA）', command: pnpm, args: ['run', 'a11y'] },
  { name: 'E2E 播放冒烟（远程直连）', command: pnpm, args: ['test:e2e'] },
  { name: 'E2E 播放冒烟（本地 Web Audio）', command: pnpm, args: ['test:e2e:local'] },
  { name: 'E2E 离线场景（外部网络拦截）', command: pnpm, args: ['test:e2e:offline'] },
  { name: 'E2E 长音频（10 分钟本地音频 seek/内存）', command: pnpm, args: ['test:e2e:long'] },
  { name: 'E2E 崩溃恢复', command: pnpm, args: ['test:crash'] }
]

// 若本地已打出 release/win-unpacked（pnpm dist:dir），顺带验证 v4→v5 数据迁移。
// CI 干净环境没有安装包，故该步骤为「存在才执行」。
if (existsSync(join(process.cwd(), 'release', 'win-unpacked', 'ShiYin.exe'))) {
  steps.push({ name: '升级路径（v4 → v5 数据迁移）', command: pnpm, args: ['test:migration'] })
}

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
