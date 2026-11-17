/**
 * 用户数据备份 / 恢复（G9 交接演练、G10 维护）。
 *
 * 只处理拾音自身的正式数据与可重建缓存：
 *   library.json（订阅/进度/笔记/设置等）、window-state.json、
 *   data/transcripts（字幕缓存）、data/chapters（章节）、data/covers（封面缓存，可跳过）、backups（迁移备份）。
 * 不复制 Chromium 的 Cache/GPUCache/Local Storage 等浏览器缓存；不复制下载音频（可能在下载目录）。
 *
 * 用法：
 *   node scripts/userdata-backup.mjs --source <userData> --out <backupDir> [--no-covers]
 *   node scripts/userdata-backup.mjs --restore <backupDir> --target <userData> [--force] [--launch]
 *
 * `--launch`：恢复后启动一次应用（临时/目标 userData），等待 [perf] window-ready 并校验 library 仍可读。
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const valueOf = (name) => {
  const prefix = `--${name}=`
  const direct = args.find((arg) => arg.startsWith(prefix))
  if (direct) return direct.slice(prefix.length)
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : null
}
const has = (name) => args.includes(`--${name}`)

const fail = (message) => {
  console.error(`[userdata] FAIL ${message}`)
  process.exit(1)
}
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')

const INCLUDED = ['library.json', 'window-state.json', 'data/transcripts', 'data/chapters', 'backups']
const COVERS = 'data/covers'

function listFiles(base, relPaths) {
  const files = []
  for (const rel of relPaths) {
    const absolute = join(base, rel)
    if (!existsSync(absolute)) continue
    const stat = statSync(absolute)
    if (stat.isFile()) {
      files.push(rel)
      continue
    }
    const walk = (current, prefix) => {
      for (const name of readdirSync(current)) {
        const path = join(current, name)
        const childStat = statSync(path)
        if (childStat.isDirectory()) walk(path, `${prefix}/${name}`)
        else files.push(`${prefix}/${name}`)
      }
    }
    walk(absolute, rel)
  }
  return files
}

function backup() {
  const source = valueOf('source') ? resolve(valueOf('source')) : null
  const out = valueOf('out') ? resolve(valueOf('out')) : null
  if (!source || !out) fail('备份需要 --source 与 --out')
  if (!existsSync(join(source, 'library.json'))) fail(`源目录没有 library.json：${source}`)
  let library
  try {
    library = JSON.parse(readFileSync(join(source, 'library.json'), 'utf8'))
  } catch {
    fail('library.json 不是合法 JSON')
  }
  if (library.schemaVersion !== 5) fail(`library schemaVersion=${library.schemaVersion}，期望 5`)
  if (existsSync(out)) rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const relPaths = has('no-covers') ? INCLUDED : [...INCLUDED, COVERS]
  const files = listFiles(source, relPaths)
  const manifest = { createdAt: new Date().toISOString(), schemaVersion: library.schemaVersion, files: [] }
  let totalBytes = 0
  for (const rel of files) {
    const from = join(source, rel)
    const to = join(out, rel)
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(from, to)
    const bytes = statSync(to).size
    totalBytes += bytes
    manifest.files.push({ path: rel, bytes, sha256: sha256(to) })
  }
  writeFileSync(join(out, 'backup-manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
  console.log(
    `[userdata] 备份完成：${files.length} 个文件 / ${(totalBytes / 1024 / 1024).toFixed(1)}MB → ${out}（schema v${manifest.schemaVersion}）`
  )
}

function restore() {
  const backupDir = valueOf('restore') ? resolve(valueOf('restore')) : null
  const target = valueOf('target') ? resolve(valueOf('target')) : null
  if (!backupDir || !target) fail('恢复需要 --restore 与 --target')
  const manifestPath = join(backupDir, 'backup-manifest.json')
  if (!existsSync(manifestPath)) fail(`备份目录缺少 backup-manifest.json：${backupDir}`)
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (manifest.schemaVersion !== 5) fail(`备份 schemaVersion=${manifest.schemaVersion}，期望 5`)
  if (existsSync(join(target, 'library.json')) && !has('force')) {
    fail(`目标已有 library.json；确认覆盖请加 --force：${target}`)
  }
  for (const file of manifest.files) {
    const from = join(backupDir, file.path)
    if (!existsSync(from) || sha256(from) !== file.sha256) fail(`备份文件缺失或校验失败：${file.path}`)
  }
  mkdirSync(target, { recursive: true })
  for (const file of manifest.files) {
    const to = join(target, file.path)
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(join(backupDir, file.path), to)
  }
  console.log(`[userdata] 恢复完成：${manifest.files.length} 个文件 → ${target}`)
  if (has('launch')) launchCheck(target)
}

function launchCheck(userDataDir) {
  return new Promise((resolve) => {
    const env = { ...process.env, SHIYIN_USER_DATA: userDataDir }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.NODE_OPTIONS
    const child = spawn(electronPath, [root], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false })
    let output = ''
    const timer = setTimeout(() => finish(false, '超时未就绪'), 30_000)
    const finish = (ok, message) => {
      clearTimeout(timer)
      if (!child.killed) child.kill()
      if (ok) {
        try {
          const library = JSON.parse(readFileSync(join(userDataDir, 'library.json'), 'utf8'))
          if (library.schemaVersion !== 5) ok = false
          else console.log(`[userdata] 启动校验通过：schema v5，podcasts=${library.podcasts?.length ?? 0}`)
        } catch {
          ok = false
        }
      }
      if (!ok) console.error(`[userdata] FAIL 启动校验：${message}\n${output.slice(-500)}`)
      process.exit(ok ? 0 : 1)
    }
    child.stdout.on('data', (chunk) => {
      output += chunk.toString('utf8')
      if (output.includes('[perf] window-ready')) finish(true)
    })
    child.stderr.on('data', (chunk) => (output += chunk.toString('utf8')))
    child.on('exit', () => finish(false, '进程提前退出'))
  })
}

function main() {
  if (valueOf('source')) return backup()
  if (valueOf('restore')) return restore()
  fail('用法：--source/--out 备份，或 --restore/--target 恢复（可选 --force/--launch/--no-covers）')
}

main()
