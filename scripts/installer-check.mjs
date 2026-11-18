/**
 * 安装器自动验收（G7 M-01/M-03 / G8）：静默安装 → 启动 → 数据目录 → 卸载 →
 * 旧版本安装 → 升级覆盖 → 数据保留 → 卸载。全部在 `.tmp/installer-check` 下进行，
 * 不接触真实用户数据。
 *
 * 前置：release/ 下有当前版本与上一版本（v0.4.0）的 setup.exe；`pnpm dist` 产物。
 * 用法：node scripts/installer-check.mjs [--keep]
 *
 * 说明：SmartScreen 交互无法自动化；本脚本覆盖静默安装/启动/卸载/覆盖升级与用户数据保留。
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const releaseDir = join(root, 'release')
const workDir = join(root, '.tmp', 'installer-check')
const keep = process.argv.includes('--keep')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const currentSetup = join(releaseDir, `ShiYin-${pkg.version}-setup.exe`)
const previousSetup = join(releaseDir, 'ShiYin-0.4.0-setup.exe')
const failures = []
const evidence = []

function fail(message) {
  failures.push(message)
  console.error(`[installer] FAIL ${message}`)
}

function ok(message) {
  evidence.push(message)
  console.log(`[installer] OK ${message}`)
}

function runInstaller(setupPath, targetDir, label, clean = true) {
  if (!existsSync(setupPath)) return fail(`${label}：缺少安装包 ${setupPath}`)
  if (clean) rmSync(targetDir, { recursive: true, force: true })
  mkdirSync(targetDir, { recursive: true })
  const startedAt = Date.now()
  const result = spawnSync(setupPath, ['/S', `/D=${targetDir}`], { timeout: 240_000, encoding: 'utf8', windowsHide: true })
  if (result.error) return fail(`${label}：安装进程错误 ${result.error.message}`)
  if (result.status !== 0) return fail(`${label}：安装退出码 ${result.status}`)
  const exe = findAppExe(targetDir)
  if (!exe) return fail(`${label}：安装目录未找到 ShiYin.exe`)
  mkdirSync(join(workDir, 'logs'), { recursive: true })
  ok(`${label}：静默安装 ${Date.now() - startedAt}ms → ${exe}`)
  return exe
}

function safeStat(path) {
  try {
    return statSync(path)
  } catch {
    return null
  }
}

function findAppExe(dir) {
  if (!existsSync(dir)) return null
  let names = []
  try {
    names = readdirSync(dir)
  } catch {
    return null
  }
  for (const name of names) {
    if (/^ShiYin\.exe$/i.test(name)) return join(dir, name)
    if (name === 'app' || name === 'resources') continue
    const child = join(dir, name)
    if (safeStat(child)?.isDirectory()) {
      const nested = findAppExe(child)
      if (nested) return nested
    }
  }
  return null
}

function findUninstaller(dir) {
  if (!existsSync(dir)) return null
  const stack = [dir]
  while (stack.length > 0) {
    const current = stack.pop()
    let names = []
    try {
      names = readdirSync(current)
    } catch {
      continue
    }
    for (const name of names) {
      const path = join(current, name)
      const stat = safeStat(path)
      if (!stat) continue
      if (stat.isDirectory()) {
        stack.push(path)
        continue
      }
      if (/^Uninstall.*\.exe$/i.test(name)) return path
    }
  }
  return null
}

function killTree(pid) {
  try {
    spawnSync('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' })
  } catch {
    /* ignore */
  }
}

/** 启动应用直到打印 `[perf] window-ready`，然后结束进程树。 */
function launchUntilReady(exe, userDataDir, extraEnv = {}) {
  return new Promise((resolve) => {
    mkdirSync(userDataDir, { recursive: true })
    const env = { ...process.env, SHIYIN_USER_DATA: userDataDir, ...extraEnv }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.NODE_OPTIONS
    const child = spawn(exe, [], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: false
    })
    let output = ''
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      killTree(child.pid ?? 0)
      setTimeout(() => resolve(result), 500)
    }
    const timer = setTimeout(() => finish({ ok: false, output: `${output}\n[timeout]` }), 30_000)
    const onData = (chunk) => {
      output += chunk.toString('utf8')
      if (output.includes('[perf] window-ready')) finish({ ok: true, output })
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('error', (error) => finish({ ok: false, output: `${output}\n${error.message}` }))
    child.on('exit', () => {
      if (!settled) finish({ ok: false, output: `${output}\n[exited early]` })
    })
  })
}

function readLibrary(userDataDir) {
  const file = join(userDataDir, 'library.json')
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function uninstall(appDir, label) {
  const uninstaller = findUninstaller(appDir)
  if (!uninstaller) return fail(`${label}：未找到卸载程序`)
  const result = spawnSync(uninstaller, ['/S'], { timeout: 120_000, windowsHide: true })
  if (result.error) return fail(`${label}：卸载错误 ${result.error.message}`)
  // NSIS 卸载是异步复制自身后退出：等待主程序消失
  for (let index = 0; index < 60; index += 1) {
    if (!findAppExe(appDir)) return ok(`${label}：卸载完成（程序目录已清理）`)
    spawnSync('powershell', ['-NoProfile', '-Command', 'Start-Sleep -Milliseconds 500'], { windowsHide: true })
  }
  fail(`${label}：卸载后仍残留 ShiYin.exe`)
}

async function main() {
  rmSync(workDir, { recursive: true, force: true })
  mkdirSync(workDir, { recursive: true })

  // 1) 当前版本：安装 → 启动（新用户）→ 卸载
  const freshDir = join(workDir, 'fresh', 'app')
  const freshUserData = join(workDir, 'fresh', 'userdata')
  const freshExe = runInstaller(currentSetup, freshDir, `v${pkg.version} 全新安装`)
  if (freshExe) {
    const launch = await launchUntilReady(freshExe, freshUserData)
    if (!launch.ok) fail(`v${pkg.version} 启动失败：${launch.output.slice(-800)}`)
    else ok(`v${pkg.version} 启动就绪（新用户数据）`)
    const library = readLibrary(freshUserData)
    if (!library) fail('v0.5.0 首次启动未生成 library.json')
    else if (library.schemaVersion !== 5) fail(`library schemaVersion=${library.schemaVersion}，期望 5`)
    else ok('v0.5.0 首次启动生成 schema v5 数据')
    uninstall(freshDir, `v${pkg.version} 卸载`)
    if (!existsSync(freshUserData)) fail('卸载后用户数据目录被删除（应保留）')
    else ok('卸载后用户数据目录保留')
  }

  // 2) 旧版本安装 → 写入演示数据 → 覆盖安装当前版本 → 数据保留
  if (!existsSync(previousSetup)) {
    ok('跳过覆盖升级检查：缺少 ShiYin-0.4.0-setup.exe')
  } else {
    const upgradeDir = join(workDir, 'upgrade', 'app')
    const upgradeUserData = join(workDir, 'upgrade', 'userdata')
    const oldExe = runInstaller(previousSetup, upgradeDir, 'v0.4.0 安装（升级前置）')
    if (oldExe) {
      const launch = await launchUntilReady(oldExe, upgradeUserData, { SHIYIN_SEED: '1' })
      if (!launch.ok) fail(`v0.4.0 启动失败：${launch.output.slice(-800)}`)
      else {
        const oldLibrary = readLibrary(upgradeUserData)
        ok(`v0.4.0 启动并生成数据（podcasts=${oldLibrary?.podcasts?.length ?? 0}）`)
      }
      const newExe = runInstaller(currentSetup, upgradeDir, `覆盖安装 v${pkg.version}`, false)
      if (newExe) {
        const upgradeLaunch = await launchUntilReady(newExe, upgradeUserData)
        if (!upgradeLaunch.ok) fail(`覆盖安装后启动失败：${upgradeLaunch.output.slice(-800)}`)
        else {
          const library = readLibrary(upgradeUserData)
          if (!library) fail('覆盖安装后 library.json 丢失')
          else if (library.schemaVersion !== 5) fail(`覆盖安装后 schemaVersion=${library.schemaVersion}，期望 5`)
          else if (!Array.isArray(library.podcasts) || library.podcasts.length === 0) fail('覆盖安装后订阅数据丢失')
          else ok(`覆盖升级后数据保留（podcasts=${library.podcasts.length}，schema v5）`)
        }
        // 2b) 回滚测试：把旧版本重新覆盖安装回来，确认数据仍可读
        const rollbackExe = runInstaller(previousSetup, upgradeDir, `回滚安装 v0.4.0`, false)
        if (rollbackExe) {
          const rollbackLaunch = await launchUntilReady(rollbackExe, upgradeUserData)
          if (!rollbackLaunch.ok) fail(`回滚到 v0.4.0 后启动失败：${rollbackLaunch.output.slice(-800)}`)
          else {
            const library = readLibrary(upgradeUserData)
            if (!library) fail('回滚后 library.json 丢失')
            else if (!Array.isArray(library.podcasts) || library.podcasts.length === 0) fail('回滚后订阅数据丢失')
            else ok(`回滚到 v0.4.0 后数据仍可读（podcasts=${library.podcasts.length}）`)
          }
        }
        uninstall(upgradeDir, '覆盖安装版本卸载')
        if (!existsSync(upgradeUserData)) fail('覆盖安装卸载后用户数据目录被删除（应保留）')
        else ok('覆盖安装卸载后用户数据目录保留')
      }
    }
  }

  if (!keep) rmSync(workDir, { recursive: true, force: true })
  const summary = { ok: failures.length === 0, failures, evidence }
  console.log(`[installer] ${failures.length === 0 ? 'PASS' : 'FAIL'} ${JSON.stringify(summary, null, 2)}`)
  process.exit(failures.length === 0 ? 0 : 1)
}

main().catch((error) => {
  console.error('[installer] 异常', error)
  process.exit(1)
})
