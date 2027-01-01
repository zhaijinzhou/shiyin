import { createServer, type Server } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { LibraryStore } from '../src/main/store/library-store'
import { ItunesCatalog } from '../src/main/catalog/itunes'
import { FeedService } from '../src/main/feed/service'
import { FeedConditionalCache } from '../src/main/feed/conditional-cache'

/**
 * 抓取条件与退避（REQ-02-007）：真实 HTTP + ETag/Last-Modified + 失败退避。
 * 覆盖 AC-3（304 不重复插入）与 AC-2（连续失败后按退避延后尝试）。
 */

const FEED_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>条件请求测试</title>
    <link>https://example.com/show</link>
    <language>zh-cn</language>
    <description>测试</description>
    <item>
      <title>第 1 集</title>
      <guid isPermaLink="false">cond-ep-1</guid>
      <pubDate>Mon, 17 Nov 2025 10:00:00 GMT</pubDate>
      <enclosure url="https://example.com/cond-1.mp3" length="1024" type="audio/mpeg"/>
      <itunes:duration>10:00</itunes:duration>
    </item>
  </channel>
</rss>`

let server: Server
let baseUrl = ''
let requestCount = 0
let conditionalHits = 0
let failing = false
let delayMs = 0
const ETAG = '"feed-v1"'

beforeAll(async () => {
  server = createServer((req, res) => {
    requestCount += 1
    const respond = (): void => {
      if (failing) {
        res.statusCode = 500
        res.end('boom')
        return
      }
      if ((req.headers['if-none-match'] ?? '') === ETAG) {
        conditionalHits += 1
        res.statusCode = 304
        res.end()
        return
      }
      res.setHeader('Content-Type', 'application/rss+xml')
      res.setHeader('ETag', ETAG)
      res.end(FEED_XML)
    }
    if (delayMs > 0) setTimeout(respond, delayMs)
    else respond()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('no port')
  baseUrl = `http://127.0.0.1:${address.port}`
})

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

function makeStore(): LibraryStore {
  const dir = mkdtempSync(join(tmpdir(), 'shiyin-cond-'))
  const store = new LibraryStore({ dataDir: dir, downloadDir: join(dir, 'dl'), appVersion: '0.1.0', now: () => Date.now() })
  store.load()
  return store
}

describe('Feed 条件请求与退避（REQ-02-007）', () => {
  it('第二次刷新带 If-None-Match，304 时不重复插入单集（AC-3）', async () => {
    conditionalHits = 0
    failing = false
    const store = makeStore()
    let now = 1_760_000_000_000
    const cacheDir = mkdtempSync(join(tmpdir(), 'shiyin-cond-cache-'))
    const service = new FeedService({
      store,
      catalog: new ItunesCatalog(),
      now: () => now,
      conditionalCache: new FeedConditionalCache(join(cacheDir, 'feed-cache.json'))
    })
    const { podcast } = await service.subscribe({ feedUrl: `${baseUrl}/feed.xml` })
    const countAfterSubscribe = store.getEpisodesOf(podcast.id).length
    expect(countAfterSubscribe).toBe(1)

    // 第一次刷新：无验证器 → 200，缓存 ETag
    const first = await service.refresh(podcast.id)
    expect(first.newEpisodes).toBe(0)
    expect(store.getEpisodesOf(podcast.id)).toHaveLength(countAfterSubscribe)

    // 第二次刷新：带 If-None-Match → 304
    now += 60 * 60 * 1000
    const second = await service.refresh(podcast.id)
    expect(second.newEpisodes).toBe(0)
    expect(conditionalHits).toBeGreaterThanOrEqual(1)
    expect(store.getEpisodesOf(podcast.id)).toHaveLength(countAfterSubscribe)
    expect(store.getPodcast(podcast.id)?.lastFetchedAt).toBe(now)
    expect(store.getPodcast(podcast.id)?.failureCount).toBe(0)
  })

  it('连续失败 3 次后 refreshStale 按退避延后尝试（AC-2）', async () => {
    failing = false
    const store = makeStore()
    let now = 1_760_000_000_000
    const service = new FeedService({
      store,
      catalog: new ItunesCatalog(),
      now: () => now
    })
    const { podcast } = await service.subscribe({ feedUrl: `${baseUrl}/feed.xml` })
    failing = true
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await service.refresh(podcast.id)
    }
    expect(store.getPodcast(podcast.id)?.failureCount).toBe(3)
    expect(store.getPodcast(podcast.id)?.lastError).toContain('500')

    const before = requestCount
    // 5 分钟后：仍处于退避窗口（30min），不应发起请求
    now += 5 * 60 * 1000
    await service.refreshStale(1)
    expect(requestCount).toBe(before)
    // 31 分钟后：退避到期，允许再尝试
    now += 31 * 60 * 1000
    await service.refreshStale(1)
    expect(requestCount).toBeGreaterThan(before)
  })

  it('同一 feed 并发刷新时走单飞去重，只发出一次 HTTP 请求（KI-034）', async () => {
    failing = false
    const store = makeStore()
    const service = new FeedService({
      store,
      catalog: new ItunesCatalog(),
      now: () => 1_760_000_000_000
    })
    const { podcast } = await service.subscribe({ feedUrl: `${baseUrl}/singleflight.xml` })
    delayMs = 80
    const before = requestCount
    try {
      const [first, second] = await Promise.all([service.refresh(podcast.id), service.refresh(podcast.id)])
      expect(first.updated).toBe(1)
      expect(second.updated).toBe(1)
      expect(requestCount - before).toBe(1)
    } finally {
      delayMs = 0
    }
  })
})
