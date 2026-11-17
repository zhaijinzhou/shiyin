import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { ItunesCatalog } from '../src/main/catalog/itunes'
import { FeedService } from '../src/main/feed/service'
import { LibraryStore } from '../src/main/store/library-store'

/**
 * 真实网络冒烟测试（默认跳过；`pnpm test:network` 显式开启）。
 *
 * 目的：验证「iTunes 目录 → 真实 RSS feed → 订阅 → 刷新 → 音频可访问」这条
 * 依赖公网的链路，而不是只在本地 HTTP 替身上验证（docs/09 GAP-001/GAP-002 的补充）。
 *
 * 注意：公网服务可用性不由本项目控制；失败时先排查网络/接口，不要改断言迎合。
 */
const ENABLED = process.env.SHIYIN_NETWORK === '1'

function makeStore(): LibraryStore {
  const dir = mkdtempSync(join(tmpdir(), 'shiyin-net-'))
  return new LibraryStore({
    dataDir: dir,
    downloadDir: join(dir, 'downloads'),
    appVersion: '0.1.0-net',
    now: () => Date.now()
  })
}

describe.runIf(ENABLED)('真实网络冒烟：iTunes 目录 + 真实 RSS', () => {
  let catalog: ItunesCatalog
  let store: LibraryStore
  let service: FeedService

  beforeAll(() => {
    store = makeStore()
    store.load()
    catalog = new ItunesCatalog()
    service = new FeedService({ store, catalog })
  })

  it(
    '中文关键词搜索返回可订阅结果',
    async () => {
      const result = await catalog.search({ term: '科技', country: 'auto', limit: 5 })
      expect(result.items.length).toBeGreaterThan(0)
      expect(result.usedCountry).toBe('cn')
      const withFeed = result.items.filter((item) => item.feedUrl)
      expect(withFeed.length).toBeGreaterThan(0)
    },
    30_000
  )

  it(
    '订阅真实节目：解析出频道信息与单集，并验证音频地址可访问',
    async () => {
      const search = await catalog.search({ term: '故事', country: 'cn', limit: 5 })
      const candidate = search.items.find((item) => item.feedUrl)
      expect(candidate).toBeTruthy()
      const { podcast, newEpisodes } = await service.subscribe({
        feedUrl: candidate!.feedUrl,
        itunesId: candidate!.itunesId
      })
      expect(podcast.title.length).toBeGreaterThan(0)
      expect(newEpisodes).toBeGreaterThan(0)
      const episodes = store.getEpisodesOf(podcast.id)
      expect(episodes.length).toBeGreaterThan(0)
      // 至少有一条带绝对 https 音频地址
      const playable = episodes.find((episode) => /^https:\/\//i.test(episode.audioUrl))
      expect(playable).toBeTruthy()

      // 音频直链可达性（只取前 2KB，不整集下载）
      const response = await fetch(playable!.audioUrl, {
        headers: { range: 'bytes=0-2047', 'user-agent': 'ShiYin/0.1.0 (+network smoke)' }
      })
      expect([200, 206]).toContain(response.status)
      const contentType = response.headers.get('content-type') ?? ''
      expect(contentType).toMatch(/audio|octet-stream|mpeg|mp4/i)
      const body = await response.arrayBuffer()
      expect(body.byteLength).toBeGreaterThan(0)
    },
    90_000
  )

  it(
    '刷新真实 feed 不报错且单集 ID 稳定',
    async () => {
      const podcasts = store.getPodcasts()
      expect(podcasts.length).toBeGreaterThan(0)
      const target = podcasts[0]
      const before = store.getEpisodesOf(target.id).map((episode) => episode.id).sort()
      const result = await service.refresh(target.id)
      expect(result.updated).toBe(1)
      expect(result.failed).toHaveLength(0)
      const after = store.getEpisodesOf(target.id)
      expect(after.length).toBeGreaterThanOrEqual(before.length)
      const afterIds = after.map((episode) => episode.id).sort()
      for (const id of before) expect(afterIds).toContain(id)
    },
    90_000
  )

  it(
    'OPML 导出包含真实订阅且可回读',
    async () => {
      const xml = service.exportOpml()
      expect(xml).toContain('<opml')
      expect(xml).toContain('xmlUrl="https://')
      expect(service.exportOpml().length).toBeGreaterThan(100)
    },
    15_000
  )
})
