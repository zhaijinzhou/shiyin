/**
 * 启动性能实测（对应 docs/09 GAP-005）。
 *
 * 启动构建产物 3 次，读取主进程打印的 `[perf] window-ready <n>ms`，
 * 输出中位数。数据目录使用临时目录（首次为空库），因此测的是「冷启动到窗口可显示」。
 *
 * 用法：node scripts/perf.mjs
 * 前置：pnpm build
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mainEntry = join(root, 'out', 'main', 'index.js')

if (!existsSync(mainEntry)) {
  console.error('[perf] 缺少 out/main/index.js，请先运行 pnpm build')
  process.exit(1)
}

const baseEnv = { ...process.env }
delete baseEnv.ELECTRON_RUN_AS_NODE
delete baseEnv.NODE_OPTIONS
delete baseEnv.SHIYIN_SCREENSHOT

function runOnce() {
  return new Promise((resolve, reject) => {
    const userDataDir = mkdtempSync(join(tmpdir(), 'shiyin-perf-'))
    const spawnedAt = Date.now()
    const child = spawn(electronPath, [root], {
      env: { ...baseEnv, SHIYIN_USER_DATA: userDataDir },
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let output = ''
    let readyAt = null
    const onData = (chunk) => {
      output += chunk.toString('utf8')
      if (readyAt === null && output.includes('[perf] window-ready')) {
        readyAt = Date.now()
        setTimeout(() => child.kill(), 600)
      }
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('error', reject)
    child.on('exit', () => {
      rmSync(userDataDir, { recursive: true, force: true })
      const match = /\[perf\] window-ready (\d+)ms/.exec(output)
      resolve({
        inner: match ? Number(match[1]) : null,
        total: readyAt === null ? null : readyAt - spawnedAt
      })
    })
    setTimeout(() => child.kill(), 20_000).unref()
  })
}

const innerSamples = []
const totalSamples = []
for (let index = 0; index < 3; index += 1) {
  const { inner, total } = await runOnce()
  if (typeof inner === 'number') innerSamples.push(inner)
  if (typeof total === 'number') totalSamples.push(total)
  process.stdout.write(`[perf] run ${index + 1}: main->ready=${inner ?? '?'}ms spawn->ready=${total ?? '?'}ms\n`)
}

if (innerSamples.length === 0) {
  console.error('[perf] 未采集到数据')
  process.exit(1)
}
const medianOf = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
process.stdout.write(
  `[perf] main->ready samples=${innerSamples.join(', ')}ms median=${medianOf(innerSamples)}ms\n` +
    `[perf] spawn->ready samples=${totalSamples.join(', ')}ms median=${medianOf(totalSamples)}ms\n`
)

