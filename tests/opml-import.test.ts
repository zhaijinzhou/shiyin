import { createServer } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { LibraryStore } from '../src/main/store/library-store'
import { FeedService } from '../src/main/feed/service'
import { ItunesCatalog } from '../src/main/catalog/itunes'

const tempDirs: string[] = []

function makeStore(): LibraryStore {
  const dir = mkdtempSync(join(tmpdir(), 'shiyin-opml-import-'))
  tempDirs.push(dir)
  const store = new LibraryStore({ dataDir: dir, downloadDir: join(dir, 'dl'), appVersion: '0.1.0', now: () => 1_700_000_000_000 })
  store.load()
  return store
}

afterEach(() => {
  tempDirs.length = 0
})

function rss(title: string, episodeGuid: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>${title}</title>
    <link>https://example.com/${episodeGuid}</link>
    <language>zh-cn</language>
    <description>测试节目</description>
    <item>
      <title>${title} 第 1 期</title>
      <guid isPermaLink="false">${episodeGuid}</guid>
      <pubDate>Mon, 17 Nov 2025 10:00:00 GMT</pubDate>
      <enclosure url="https://example.com/${episodeGuid}.mp3" length="1024" type="audio/mpeg"/>
      <itunes:duration>10:00</itunes:duration>
    </item>
  </channel>
</rss>`
}

describe('OPML 导入去重与失效检测（REQ-02-013）', () => {
  it('同一 OPML 内重复条目只订阅一次；再次导入全部跳过；失效条目报告为 failed', async () => {
    const server = createServer((req, res) => {
      const route = req.url ?? '/'
      if (route === '/a.xml') {
        res.setHeader('Content-Type', 'application/rss+xml')
        res.end(rss('节目 A', 'ep-a'))
        return
      }
      if (route === '/b.xml') {
        res.setHeader('Content-Type', 'application/rss+xml')
        res.end(rss('节目 B', 'ep-b'))
        return
      }
      res.statusCode = 404
      res.end('not found')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('no port')
    const base = `http://127.0.0.1:${address.port}`

    try {
      const store = makeStore()
      const service = new FeedService({ store, catalog: new ItunesCatalog() })
      const opml = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head><title>订阅</title></head>
  <body>
    <outline text="科技">
      <outline type="rss" text="节目 A" xmlUrl="${base}/a.xml"/>
      <outline type="rss" text="节目 A（重复）" xmlUrl="${base}/a.xml"/>
    </outline>
    <outline type="rss" text="节目 B" xmlUrl="${base}/b.xml"/>
    <outline type="rss" text="失效节目" xmlUrl="${base}/missing-${Date.now()}.xml"/>
  </body>
</opml>`

      const first = await service.importOpml(opml)
      expect(first.imported).toBe(2)
      // parseOpml 已在解析阶段按 feedUrl 去重；import 层再对「已订阅」去重
      expect(first.skipped).toBe(0)
      expect(first.failed).toHaveLength(1)
      expect(first.foldersCreated).toBeGreaterThanOrEqual(1)
      expect(store.getPodcasts()).toHaveLength(2)
      const folder = store.getFolders().find((item) => item.name === '科技')
      expect(folder).toBeTruthy()
      expect(store.getPodcasts().some((podcast) => podcast.folderId === folder?.id)).toBe(true)
      expect(store.getEpisodesOf(store.getPodcasts()[0].id).length).toBeGreaterThanOrEqual(1)

      const second = await service.importOpml(opml)
      expect(second.imported).toBe(0)
      expect(second.failed).toHaveLength(1)
      expect(second.skipped).toBe(2)
      expect(store.getPodcasts()).toHaveLength(2)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('OPML 中没有订阅时抛错', async () => {
    const store = makeStore()
    const service = new FeedService({ store, catalog: new ItunesCatalog() })
    await expect(service.importOpml('<?xml version="1.0"?><opml version="2.0"><body></body></opml>')).rejects.toThrow()
  })
})
