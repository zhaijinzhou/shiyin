/**
 * HLS 应用级 E2E（联网，手动）：种子一个 HLS 单集 → 启动应用 → 测试钩子播放 →
 * 校验 duration/playing；不进入 CI（需要公网 HLS 源）。
 *
 * 用法：node scripts/e2e-hls.mjs [HLS_URL]
 */
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const url = process.argv[2] || 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'
const workDir = join(root, '.tmp', 'hls-e2e-userdata')
const templatePath = join(root, '.tmp', 'screenshot-userdata', 'library.json')

if (!existsSync(templatePath)) {
  console.error('[hls-e2e] 缺少 .tmp/screenshot-userdata/library.json 模板')
  process.exit(1)
}
rmSync(workDir, { recursive: true, force: true })
mkdirSync(workDir, { recursive: true })
const template = JSON.parse(readFileSync(templatePath, 'utf8'))
const now = Date.now()
const podcast = {
  ...(template.podcasts?.[0] ?? {}),
  id: 'hls-podcast',
  title: 'HLS 测试节目',
  episodeCount: 1
}
const episode = {
  ...(template.episodes?.[0] ?? {}),
  id: 'hls-episode',
  podcastId: 'hls-podcast',
  title: 'HLS 测试单集',
  audioUrl: url,
  guid: 'hls-guid',
  pubDate: now,
  progress: null,
  download: { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null }
}
writeFileSync(
  join(workDir, 'library.json'),
  JSON.stringify(
    {
      schemaVersion: 5,
      podcasts: [podcast],
      episodes: [episode],
      notes: [],
      folders: [],
      playlists: [],
      queue: [],
      history: [],
      settings: template.settings ?? {}
    },
    null,
    2
  ),
  'utf8'
)

const env = { ...process.env, SHIYIN_TEST_HOOK: '1', SHIYIN_HLS_PROBE: '1', SHIYIN_USER_DATA: workDir }
delete env.ELECTRON_RUN_AS_NODE
delete env.NODE_OPTIONS

const child = spawn(electronPath, [root], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false })
let output = ''
const timer = setTimeout(() => {
  child.kill()
  console.error(`[hls-e2e] FAIL timeout\n${output.slice(-1500)}`)
  process.exit(1)
}, 45_000)
child.stdout.on('data', (chunk) => (output += chunk.toString('utf8')))
child.stderr.on('data', (chunk) => (output += chunk.toString('utf8')))
child.on('exit', (code) => {
  clearTimeout(timer)
  const line = output.split('\n').find((item) => item.includes('[hls-probe]'))
  if (!line) {
    console.error(`[hls-e2e] FAIL no probe line\n${output.slice(-1500)}`)
    process.exit(1)
  }
  console.log(line)
  try {
    const jsonStart = line.indexOf('{')
    if (jsonStart < 0) throw new Error('no json in probe line')
    const result = JSON.parse(line.slice(jsonStart))
    if (!result.ok) {
      console.error('[hls-e2e] FAIL', JSON.stringify(result.status))
      process.exit(1)
    }
    console.log(`[hls-e2e] PASS duration=${result.status.duration}s playing=${result.status.playing}`)
    process.exit(0)
  } catch (error) {
    console.error('[hls-e2e] parse failure', error)
    process.exit(1)
  }
})
