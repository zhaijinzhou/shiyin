import { createServer, type Server } from 'node:http'
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { LibraryStore } from '../src/main/store/library-store'
import { ItunesCatalog } from '../src/main/catalog/itunes'
import { FeedService } from '../src/main/feed/service'
import { DownloadManager } from '../src/main/download/downloader'

/**
 * 下载队列暂停/恢复（REQ-05-004）——真实 HTTP + 真实文件系统。
 *
 * 服务端以 16KB / 25ms 的节奏发送数据，保证测试能在传输中途暂停；
 * 断言：并发上限、暂停后停止写入且保留 .part、恢复后按 Range 续传、内容完整。
 */

const CHUNK = 16 * 1024
const CHUNKS = 40
const PAYLOAD = Buffer.alloc(CHUNK * CHUNKS, 7)

interface ServerStats {
  ranges: string[]
  maxConcurrent: number
  active: number
  bytesSent: number
}

let server: Server
let baseUrl = ''
const stats: ServerStats = { ranges: [], maxConcurrent: 0, active: 0, bytesSent: 0 }
let slowMode = true

function feedXml(): string {
  const items = Array.from({ length: 5 }, (_, index) => {
    return `<item>
      <title>单集 ${index + 1}</title>
      <guid isPermaLink="false">ep-${index + 1}</guid>
      <pubDate>Mon, 17 Nov 2025 10:00:00 GMT</pubDate>
      <enclosure url="${baseUrl}/slow.bin?ep=${index + 1}" length="${PAYLOAD.length}" type="audio/mpeg"/>
      <itunes:duration>10:00</itunes:duration>
    </item>`
  }).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>暂停恢复测试</title>
    <language>zh-cn</language>
    <description>测试</description>
    ${items}
  </channel>
</rss>`
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const route = req.url ?? '/'
    if (route.startsWith('/feed.xml')) {
      res.setHeader('Content-Type', 'application/rss+xml')
      res.end(feedXml())
      return
    }
    if (route.startsWith('/slow.bin')) {
      stats.active += 1
      stats.maxConcurrent = Math.max(stats.maxConcurrent, stats.active)
      res.on('close', () => {
        stats.active = Math.max(0, stats.active - 1)
      })
      const range = req.headers.range
      if (range) stats.ranges.push(range)
      let start = 0
      if (range) {
        const match = /bytes=(\d+)-/.exec(range)
        if (match) start = Number(match[1])
      }
      res.setHeader('Content-Type', 'audio/mpeg')
      res.setHeader('Accept-Ranges', 'bytes')
      const body = PAYLOAD.subarray(start)
      if (range) {
        res.statusCode = 206
        res.setHeader('Content-Range', `bytes ${start}-${PAYLOAD.length - 1}/${PAYLOAD.length}`)
      }
      res.setHeader('Content-Length', String(body.length))
      let offset = 0
      const tick = (): void => {
        if (res.writableEnded) return
        const piece = body.subarray(offset, offset + CHUNK)
        offset += piece.length
        stats.bytesSent += piece.length
        res.write(piece)
        if (offset >= body.length) {
          res.end()
          return
        }
        if (slowMode) setTimeout(tick, 25)
        else tick()
      }
      tick()
      return
    }
    res.statusCode = 404
    res.end('not found')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('no port')
  baseUrl = `http://127.0.0.1:${address.port}`
})

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

function findPartFiles(dir: string): string[] {
  const output: string[] = []
  const walk = (current: string): void => {
    if (!existsSync(current)) return
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith('.part')) output.push(path)
    }
  }
  walk(dir)
  return output
}

function makeStore(): LibraryStore {
  const dir = mkdtempSync(join(tmpdir(), 'shiyin-dl-pause-'))
  const store = new LibraryStore({ dataDir: dir, downloadDir: join(dir, 'dl'), appVersion: '0.1.0', now: () => Date.now() })
  store.load()
  return store
}

async function subscribe(store: LibraryStore): Promise<string> {
  const service = new FeedService({ store, catalog: new ItunesCatalog() })
  const { podcast } = await service.subscribe({ feedUrl: `${baseUrl}/feed.xml` })
  return podcast.id
}

async function waitFor(check: () => boolean, timeoutMs = 15_000): Promise<void> {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timeout')
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

describe('下载队列暂停/恢复（REQ-05-004）', () => {
  it('并发数不超过设置值', async () => {
    stats.maxConcurrent = 0
    slowMode = true
    const store = makeStore()
    store.updateSettings({ maxConcurrentDownloads: 2 })
    const podcastId = await subscribe(store)
    const episodes = store.getEpisodesOf(podcastId)
    expect(episodes.length).toBe(5)

    const downloads = new DownloadManager({ store })
    downloads.enqueue(episodes.map((episode) => episode.id))
    await waitFor(() => episodes.every((episode) => store.getEpisode(episode.id)?.download.state === 'done'))
    expect(stats.maxConcurrent).toBeLessThanOrEqual(2)
    expect(stats.maxConcurrent).toBeGreaterThanOrEqual(1)
    downloads.dispose()
  })

  it('暂停后停止写入并保留 .part，恢复后按 Range 续传且内容完整', async () => {
    slowMode = true
    stats.ranges = []
    stats.bytesSent = 0
    const store = makeStore()
    store.updateSettings({ maxConcurrentDownloads: 1 })
    const podcastId = await subscribe(store)
    const episode = store.getEpisodesOf(podcastId)[0]
    const downloads = new DownloadManager({ store })

    downloads.enqueue([episode.id])
    // 等到确实写入了一部分数据
    await waitFor(() => stats.bytesSent > CHUNK * 2)
    downloads.pauseAll()
    await waitFor(() => store.getEpisode(episode.id)?.download.state === 'paused')
    const paused = store.getEpisode(episode.id)
    expect(paused?.download.state).toBe('paused')
    await new Promise((resolve) => setTimeout(resolve, 200))
    const partFiles = findPartFiles(store.getSettings().downloadDir)
    expect(partFiles.length).toBeGreaterThan(0)
    const partPath = partFiles[0]
    const bytesAtPause = statSync(partPath).size
    expect(bytesAtPause).toBeGreaterThan(0)
    // 暂停期间客户端不再写入（服务端可能仍在向已关闭的 socket 写，故以 .part 大小为准）
    const before = statSync(partPath).size
    await new Promise((resolve) => setTimeout(resolve, 250))
    expect(statSync(partPath).size).toBe(before)

    downloads.resumeAll()
    await waitFor(() => store.getEpisode(episode.id)?.download.state === 'done')
    const done = store.getEpisode(episode.id)
    expect(done?.download.state).toBe('done')
    expect(readFileSync(done?.download.filePath ?? '').equals(PAYLOAD)).toBe(true)
    expect(findPartFiles(store.getSettings().downloadDir)).toHaveLength(0)
    // 恢复请求必须是 Range 且从非 0 开始（暂停前已有字节）
    const resumeRange = stats.ranges.find((range) => /^bytes=[1-9]/.test(range))
    expect(resumeRange).toBeTruthy()
    downloads.dispose()
  })

  it('暂停时等待中的任务保持排队，恢复后全部完成', async () => {
    slowMode = false
    stats.bytesSent = 0
    const store = makeStore()
    store.updateSettings({ maxConcurrentDownloads: 1 })
    const podcastId = await subscribe(store)
    const episodes = store.getEpisodesOf(podcastId)
    const downloads = new DownloadManager({ store })
    downloads.pauseAll()
    downloads.enqueue(episodes.map((episode) => episode.id))
    const status = downloads.status()
    expect(status.paused).toBe(true)
    expect(status.pending).toBeGreaterThanOrEqual(episodes.length)
    downloads.resumeAll()
    await waitFor(() => episodes.every((episode) => store.getEpisode(episode.id)?.download.state === 'done'))
    downloads.dispose()
  })
})
