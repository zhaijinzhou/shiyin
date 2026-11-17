/**
 * 真实网络冒烟入口：显式开启后运行 tests/network.smoke.test.ts。
 *
 * 用法：pnpm test:network
 * 说明：普通 `pnpm test` 会跳过这些用例，保证离线/CI 结果确定。
 */
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const baseEnv = { ...process.env }
delete baseEnv.ELECTRON_RUN_AS_NODE

const child = spawn(
  process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
  ['exec', 'vitest', 'run', 'tests/network.smoke.test.ts'],
  {
    cwd: root,
    env: { ...baseEnv, SHIYIN_NETWORK: '1' },
    stdio: 'inherit',
    shell: process.platform === 'win32'
  }
)
child.on('exit', (code) => process.exit(code ?? 1))
