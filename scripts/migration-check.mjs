/**
 * 升级路径验证（G8）：用 schema v4 数据启动打包版 v0.2.0 应用，验证迁移、数据保留、备份与二次启动幂等。
 * 用法：pnpm test:migration（需先 pnpm dist:dir 产出 release/win-unpacked）
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const packagedExe = join(root, 'release', 'win-unpacked', 'ShiYin.exe')
const NOW = 1_760_000_000_000

if (!existsSync(packagedExe)) {
  console.error('[migration] 缺少 release/win-unpacked/ShiYin.exe，请先运行 pnpm dist:dir')
  process.exit(1)
}

const workDir = mkdtempSync(join(tmpdir(), 'shiyin-migration-'))
const userData = join(workDir, 'userData')
mkdirSync(userData, { recursive: true })

const settings = { theme: 'light', locale: 'zh-CN', accent: '#ff8800', playbackRate: 1.5 }

const V4_LIBRARY = {
  schemaVersion: 4,
  podcasts: [
    {
      id: 'pod_mig_1',
      title: '升级验证节目',
      author: '测试作者',
      description: '',
      imageUrl: '',
      feedUrl: 'https://example.com/mig.xml',
      siteUrl: '',
      language: 'zh-CN',
      categories: [],
      explicit: false,
      itunesId: null,
      subscribedAt: NOW - 1000,
      lastFetchedAt: NOW - 500,
      lastEpisodeAt: NOW - 400,
      sortIndex: 1,
      folderId: null,
      tags: ['迁移'],
      podcasting2: { chapters: false, transcripts: false, funding: false },
      fetchIntervalMin: 0,
      autoDownload: false,
      autoDownloadLimit: 1,
      lastError: null,
      failureCount: 0,
      episodeCount: 2
    }
  ],
  episodes: [
    {
      id: 'ep_mig_1',
      podcastId: 'pod_mig_1',
      title: '第 1 集（已听一半）',
      description: '',
      pubDate: NOW - 500,
      durationSec: 1800,
      audioUrl: 'https://example.com/ep1.mp3',
      fileSize: 0,
      imageUrl: '',
      episodeNumber: 1,
      seasonNumber: null,
      link: '',
      chaptersUrl: '',
      transcriptUrl: '',
      explicit: false,
      guid: 'ep-mig-1',
      progress: { positionSec: 600, durationSec: 1800, completed: false, lastPlayedAt: NOW - 300, playCount: 1 },
      starred: true,
      archived: false,
      download: { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null }
    },
    {
      id: 'ep_mig_2',
      podcastId: 'pod_mig_1',
      title: '第 2 集',
      description: '',
      pubDate: NOW - 400,
      durationSec: 1200,
      audioUrl: 'https://example.com/ep2.mp3',
      fileSize: 0,
      imageUrl: '',
      episodeNumber: 2,
      seasonNumber: null,
      link: '',
      chaptersUrl: '',
      transcriptUrl: '',
      explicit: false,
      guid: 'ep-mig-2',
      progress: null,
      starred: false,
      archived: false,
      download: { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null }
    }
  ],
  folders: [{ id: 'fld_mig_1', name: '迁移分组', parentId: null, sortIndex: 1, collapsed: false, createdAt: NOW - 900 }],
  playlists: [
    {
      id: 'pl_mig_1',
      name: '迁移时的智能列表',
      kind: 'smart',
      rules: {
        unplayedOnly: true,
        completedOnly: false,
        starredOnly: false,
        minDurationSec: null,
        maxDurationSec: null,
        publishedWithinDays: null,
        folderIds: [],
        tags: [],
        podcastIds: [],
        limit: null,
        sortBy: 'published',
        sortDesc: true
      },
      episodeIds: [],
      createdAt: NOW - 800,
      sortIndex: 1
    }
  ],
  queue: [],
  history: [{ id: 'his_mig_1', episodeId: 'ep_mig_1', podcastId: 'pod_mig_1', startedAt: NOW - 300, listenedSec: 600 }],
  settings
}

const libraryFile = join(userData, 'library.json')
writeFileSync(libraryFile, JSON.stringify(V4_LIBRARY, null, 2), 'utf8')

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
delete env.NODE_OPTIONS
env.SHIYIN_USER_DATA = userData
env.SHIYIN_SCREENSHOT = join(workDir, 'migration-shot.png')
env.SHIYIN_SCREENSHOT_DELAY = '2500'

function runApp() {
  return new Promise((resolve) => {
    const child = spawn(packagedExe, [], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', (chunk) => {
      output += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk) => {
      output += chunk.toString('utf8')
    })
    const timer = setTimeout(() => {
      child.kill()
      resolve({ code: 124, output })
    }, 60_000)
    child.on('exit', (code) => {
      clearTimeout(timer)
      resolve({ code: code ?? 1, output })
    })
  })
}

function fail(message) {
  console.error(`[migration] FAIL ${message}`)
  rmSync(workDir, { recursive: true, force: true })
  process.exit(1)
}

const first = await runApp()
if (first.code !== 0) fail(`首次启动失败（exit=${first.code}）输出：${first.output.slice(-500)}`)

const migrated = JSON.parse(readFileSync(libraryFile, 'utf8'))
if (migrated.schemaVersion !== 5) fail(`schemaVersion 未迁移到 5（实际 ${migrated.schemaVersion}）`)
if (!Array.isArray(migrated.notes)) fail('迁移后缺少 notes 数组')
if (migrated.notes.length !== 0) fail(`v4 数据迁移后 notes 应为空（实际 ${migrated.notes.length}）`)
if (migrated.podcasts.length !== 1 || migrated.podcasts[0].title !== '升级验证节目') fail('订阅数据丢失')
if (migrated.episodes.length !== 2) fail(`单集数量异常（${migrated.episodes.length}）`)
const ep1 = migrated.episodes.find((episode) => episode.id === 'ep_mig_1')
if (!ep1?.progress || ep1.progress.positionSec !== 600 || ep1.starred !== true) fail('进度/收藏丢失')
if (migrated.playlists.length !== 1 || migrated.playlists[0].name !== '迁移时的智能列表') fail('播放列表丢失')
if (migrated.folders.length !== 1 || migrated.folders[0].name !== '迁移分组') fail('分组丢失')
if (migrated.settings.theme !== 'light' || migrated.settings.accent !== '#ff8800') fail('设置丢失')
if (!migrated.settings.librarySort) fail('设置未补默认值（librarySort）')

const backupDir = join(userData, 'backups')
const backups = existsSync(backupDir) ? readdirSync(backupDir).filter((name) => name.endsWith('.json')) : []
if (backups.length === 0) fail('迁移未在 backups/ 生成备份文件')

const second = await runApp()
if (second.code !== 0) fail(`二次启动失败（exit=${second.code}）`)
const afterSecond = JSON.parse(readFileSync(libraryFile, 'utf8'))
if (afterSecond.schemaVersion !== 5) fail('二次启动后 schemaVersion 变化')
if (afterSecond.episodes.length !== 2 || afterSecond.playlists.length !== 1) fail('二次启动后数据丢失')
if (!afterSecond.notes) fail('二次启动后 notes 丢失')
if (!existsSync(join(workDir, 'migration-shot.png'))) fail('截图未生成（应用未正常渲染）')

console.log('[migration] 通过：v4 → v5 迁移、数据保留、备份生成、二次启动幂等')
console.log(`[migration] 备份文件：${backups.join(', ')}`)
rmSync(workDir, { recursive: true, force: true })
process.exit(0)
