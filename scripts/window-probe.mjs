/**
 * 高 DPI / 多显示器探针（G7 M-06 自动化辅助）。
 *
 * 通过 `SHIYIN_WINDOW_PROBE=<json>` 让主进程在窗口 ready 后导出：
 * 显示器列表（bounds/workArea/scaleFactor）、主窗口 bounds/DPR、已保存的窗口状态。
 *
 * 本脚本连续启动应用 3 次（同一临时 userData）：
 * 1) 首次启动 → 记录显示器与 DPR，退出后生成 window-state.json；
 * 2) 再次启动 → 校验窗口 bounds 与上次保存一致（位置/大小记忆）；
 * 3) 把 window-state.json 改成屏幕外坐标 → 启动 → 校验窗口被移回可见区域。
 *
 * 用法：node scripts/window-probe.mjs [--keep]
 * 说明：探针只能验证当前机器的显示器/缩放与恢复逻辑；无法模拟拔出物理显示器或多屏矩阵。
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const workDir = join(root, '.tmp', 'window-probe')
const userDataDir = join(workDir, 'userdata')
const keep = process.argv.includes('--keep')
const mainEntry = join(root, 'out', 'main', 'index.js')

if (!existsSync(mainEntry)) {
  console.error('[window] 缺少 out/main/index.js，请先 pnpm build')
  process.exit(1)
}

const baseEnv = { ...process.env }
delete baseEnv.ELECTRON_RUN_AS_NODE
delete baseEnv.NODE_OPTIONS
delete baseEnv.SHIYIN_SCREENSHOT
delete baseEnv.SHIYIN_E2E
delete baseEnv.SHIYIN_A11Y

function runProbe(label) {
  return new Promise((resolve, reject) => {
    const output = join(workDir, `probe-${label}.json`)
    rmSync(output, { force: true })
    const child = spawn(electronPath, [root], {
      env: { ...baseEnv, SHIYIN_USER_DATA: userDataDir, SHIYIN_WINDOW_PROBE: output },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: false
    })
    let logs = ''
    child.stdout.on('data', (chunk) => (logs += chunk.toString('utf8')))
    child.stderr.on('data', (chunk) => (logs += chunk.toString('utf8')))
    const timer = setTimeout(() => {
      child.kill()
      resolve({ ok: false, logs, output })
    }, 30_000)
    child.on('error', reject)
    child.on('exit', () => {
      clearTimeout(timer)
      resolve({ ok: existsSync(output), logs, output })
    })
  })
}

function intersects(bounds, workArea) {
  const left = Math.max(bounds.x, workArea.x)
  const top = Math.max(bounds.y, workArea.y)
  const right = Math.min(bounds.x + bounds.width, workArea.x + workArea.width)
  const bottom = Math.min(bounds.y + bounds.height, workArea.y + workArea.height)
  return right > left && bottom > top
}

function visibleOnAnyDisplay(bounds, displays) {
  return displays.some((display) => intersects(bounds, display.workArea))
}

async function main() {
  rmSync(workDir, { recursive: true, force: true })
  mkdirSync(userDataDir, { recursive: true })
  const evidence = []
  const failures = []
  const fail = (message) => {
    failures.push(message)
    console.error(`[window] FAIL ${message}`)
  }

  // 1) 首次启动
  const first = await runProbe('first')
  if (!first.ok) {
    fail(`首次探针未生成结果：${first.logs.slice(-500)}`)
    return finish()
  }
  const firstData = JSON.parse(readFileSync(first.output, 'utf8'))
  const displays = firstData.displays ?? []
  if (displays.length === 0) fail('未读取到显示器信息')
  else {
    const factors = [...new Set(displays.map((display) => display.scaleFactor))].join('/')
    evidence.push(`显示器 ${displays.length} 台，缩放 ${factors}，主窗口 DPR=${firstData.devicePixelRatio}`)
    if (typeof firstData.devicePixelRatio !== 'number' || firstData.devicePixelRatio <= 0) fail('未读取到 devicePixelRatio')
    if (firstData.version !== JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version) {
      fail('探针版本与 package.json 不一致')
    }
  }
  await sleep(600)
  const statePath = join(userDataDir, 'window-state.json')
  if (!existsSync(statePath)) fail('首次退出后未生成 window-state.json')
  else evidence.push(`window-state.json 已生成：${readFileSync(statePath, 'utf8').replace(/\s+/g, ' ').slice(0, 120)}`)
  const saved = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')).main : null
  if (!saved) fail('window-state.json 缺少 main bounds')

  // 2) 第二次启动：恢复上次 bounds
  const second = await runProbe('second')
  if (!second.ok) fail(`第二次探针未生成结果：${second.logs.slice(-500)}`)
  else {
    const data = JSON.parse(readFileSync(second.output, 'utf8'))
    if (!saved) {
      /* 已在上方失败 */
    } else if (
      Math.abs(data.bounds.x - saved.x) > 2 ||
      Math.abs(data.bounds.y - saved.y) > 2 ||
      Math.abs(data.bounds.width - saved.width) > 2 ||
      Math.abs(data.bounds.height - saved.height) > 2
    ) {
      fail(`窗口位置未恢复：保存 ${JSON.stringify(saved)}，实际 ${JSON.stringify(data.bounds)}`)
    } else {
      evidence.push(`窗口位置/大小恢复一致：${data.bounds.width}×${data.bounds.height} @ (${data.bounds.x},${data.bounds.y})`)
    }
    if (visibleOnAnyDisplay(data.bounds, displays)) evidence.push('恢复后的窗口在当前显示器可见区域内')
    else fail('恢复后的窗口不在任何显示器工作区内')
  }

  // 3) 屏幕外坐标 → 兜底回到可见区域
  if (saved) {
    writeFileSync(
      statePath,
      JSON.stringify(
        {
          version: 1,
          main: { ...saved, x: 40000, y: 40000, maximized: false }
        },
        null,
        2
      ),
      'utf8'
    )
    const third = await runProbe('offscreen')
    if (!third.ok) fail(`屏幕外探针未生成结果：${third.logs.slice(-500)}`)
    else {
      const data = JSON.parse(readFileSync(third.output, 'utf8'))
      if (!visibleOnAnyDisplay(data.bounds, displays)) {
        fail(`屏幕外坐标未回退：${JSON.stringify(data.bounds)}`)
      } else {
        evidence.push(`屏幕外坐标已回退到可见区域：(${data.bounds.x},${data.bounds.y}) ${data.bounds.width}×${data.bounds.height}`)
      }
    }
  }

  return finish()

  function finish() {
    if (!keep) rmSync(workDir, { recursive: true, force: true })
    const result = { ok: failures.length === 0, failures, evidence }
    console.log(`[window] ${failures.length === 0 ? 'PASS' : 'FAIL'} ${JSON.stringify(result, null, 2)}`)
    process.exit(failures.length === 0 ? 0 : 1)
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

main().catch((error) => {
  console.error('[window] 异常', error)
  process.exit(1)
})
