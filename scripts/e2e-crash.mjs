/**
 * E2E 渲染进程崩溃恢复冒烟（REQ-15-006 / AC-3）。
 *
 * 流程：启动构建产物 → 强制崩溃渲染进程 → 主进程自动 reload →
 * 校验页面重新渲染且本地数据完整 → 退出码即结果。
 *
 * 用法：pnpm test:crash（需先 pnpm build）
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mainEntry = join(root, 'out', 'main', 'index.js')
const userDataDir = join(root, '.tmp', 'e2e-crash-userdata')

if (!existsSync(mainEntry)) {
  console.error('[crash] 缺少 out/main/index.js，请先运行 pnpm build')
  process.exit(1)
}

rmSync(userDataDir, { recursive: true, force: true })
mkdirSync(userDataDir, { recursive: true })

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
delete env.NODE_OPTIONS
delete env.SHIYIN_SCREENSHOT

const child = spawn(electronPath, [root], {
  env: {
    ...env,
    SHIYIN_USER_DATA: userDataDir,
    SHIYIN_SEED: '1',
    SHIYIN_E2E: '1',
    SHIYIN_CRASH_TEST: '1'
  },
  stdio: ['ignore', 'pipe', 'pipe']
})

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
    console.error('[crash] 超时（90s），强制结束')
    child.kill()
    resolve(124)
  }, 90_000)
  child.on('exit', (code) => {
    clearTimeout(timer)
    resolve(code ?? 1)
  })
})

if (exitCode === 0 && output.includes('[e2e] PASS crash-recovery')) {
  console.log('[crash] 结果：PASS')
  process.exit(0)
}
console.error(`[crash] 结果：FAIL（exit=${exitCode}）`)
process.exit(1)
