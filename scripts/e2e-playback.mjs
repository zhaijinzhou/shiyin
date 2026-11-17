/**
 * E2E 播放冒烟（G7 GAP-001 自动化补充）。
 *
 * 流程：本地 HTTP 服务提供真实 WAV → 启动构建产物 → 主进程驱动渲染进程
 * 播放/seek/暂停 → 校验进度写入 library.json → 进程退出码即结果。
 *
 * 用法：pnpm test:e2e（需先 `pnpm build`）
 */
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPathImport from 'electron'

const customExe = process.env.SHIYIN_E2E_EXE?.trim() || null
const electronPath = customExe || electronPathImport

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const asrMode = process.argv.includes('--asr')
const offlineMode = process.argv.includes('--offline')
const longMode = process.argv.includes('--long')
const localMode = process.argv.includes('--local') || asrMode || offlineMode || longMode
const mainEntry = join(root, 'out', 'main', 'index.js')
const userDataDir = join(root, '.tmp', asrMode ? 'e2e-userdata-asr' : offlineMode ? 'e2e-userdata-offline' : longMode ? 'e2e-userdata-long' : localMode ? 'e2e-userdata-local' : 'e2e-userdata')

if (!customExe && !existsSync(mainEntry)) {
  console.error('[e2e] 缺少 out/main/index.js，请先运行 pnpm build')
  process.exit(1)
}

/** 生成 3 秒 44.1kHz 16-bit 单声道正弦波 WAV。 */
function makeWav(seconds = 3, frequency = 440, silentFrom = -1, silentTo = -1) {
  const sampleRate = 44100
  const samples = sampleRate * seconds
  const dataSize = samples * 2
  const buffer = Buffer.alloc(44 + dataSize)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8)
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(dataSize, 40)
  for (let index = 0; index < samples; index += 1) {
    const second = index / sampleRate
    const silent = silentFrom >= 0 && second >= silentFrom && second < silentTo
    const value = Math.round(Math.sin((2 * Math.PI * frequency * index) / sampleRate) * 0.3 * 32767 * (silent ? 0 : 1))
    buffer.writeInt16LE(value, 44 + index * 2)
  }
  return buffer
}

const wav = longMode ? makeWav(600) : asrMode ? makeWav(20, 440, 1, 6) : makeWav(20, 440, 1, 6)
// asr 模式：使用真实中文语音样本（默认 docs 中生成的 32s 样本），并让 seed 标记为已下载
const asrWavPath = process.env.SHIYIN_E2E_ASR_WAV || join(root, '.tmp', 'asr-long-zh.wav')

const server = createServer((req, res) => {
  const url = req.url ?? '/'
  if (!url.startsWith('/audio/e2e-audio')) {
    res.statusCode = 404
    res.end('not found')
    return
  }
  res.setHeader('Content-Type', 'audio/wav')
  res.setHeader('Accept-Ranges', 'bytes')
  const range = req.headers.range
  if (range) {
    const match = /bytes=(\d+)-(\d*)/.exec(range)
    const start = match ? Number(match[1]) : 0
    const end = match && match[2] !== '' ? Number(match[2]) : wav.length - 1
    const slice = wav.subarray(start, end + 1)
    res.statusCode = 206
    res.setHeader('Content-Range', `bytes ${start}-${end}/${wav.length}`)
    res.setHeader('Content-Length', String(slice.length))
    res.end(slice)
    return
  }
  res.setHeader('Content-Length', String(wav.length))
  res.end(wav)
})

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const address = server.address()
if (!address || typeof address === 'string') {
  console.error('[e2e] 无法获取测试端口')
  process.exit(1)
}
const audioUrl = `http://127.0.0.1:${address.port}/audio/e2e-audio.wav`
console.log(`[e2e] 测试音频：${audioUrl}`)

rmSync(userDataDir, { recursive: true, force: true })
mkdirSync(userDataDir, { recursive: true })

// 本地模式：生成测试 WAV 供 seed 标记为已下载单集（走 shiyin-media + Web Audio 路径）
const localWavPath = join(root, '.tmp', 'e2e-local-audio.wav')
if (asrMode && !existsSync(asrWavPath)) {
  console.error(`[e2e] asr 模式缺少语音样本：${asrWavPath}（先用 SAPI 生成或设置 SHIYIN_E2E_ASR_WAV）`)
  process.exit(2)
}
if (localMode) writeFileSync(localWavPath, wav)
if (asrMode && existsSync(asrWavPath)) writeFileSync(localWavPath, readFileSync(asrWavPath))

const baseEnv = { ...process.env }
delete baseEnv.ELECTRON_RUN_AS_NODE
delete baseEnv.NODE_OPTIONS
delete baseEnv.SHIYIN_SCREENSHOT

const child = spawn(electronPath, customExe ? [] : [root], {
  env: {
    ...baseEnv,
    SHIYIN_USER_DATA: userDataDir,
    SHIYIN_SEED: '1',
    SHIYIN_E2E: '1',
    SHIYIN_E2E_LOCAL: localMode ? '1' : '',
    SHIYIN_E2E_ASR: asrMode ? '1' : '',
    SHIYIN_E2E_OFFLINE: offlineMode ? '1' : '',
    SHIYIN_E2E_LONG: longMode ? '1' : '',
    SHIYIN_TEST_AUDIO_URL: audioUrl,
    ...(localMode ? { SHIYIN_TEST_LOCAL_WAV: localWavPath } : {})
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
    console.error('[e2e] 超时（90s），强制结束')
    child.kill()
    resolve(124)
  }, 90_000)
  child.on('exit', (code) => {
    clearTimeout(timer)
    resolve(code ?? 1)
  })
})

server.close()
if (exitCode === 0 && output.includes('[e2e] PASS')) {
  console.log('[e2e] 结果：PASS')
  process.exit(0)
}
console.error(`[e2e] 结果：FAIL（exit=${exitCode}）`)
process.exit(1)
