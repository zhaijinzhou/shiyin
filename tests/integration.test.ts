import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { mkdtempSync, readFileSync, existsSync, writeFileSync, statSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { LibraryStore } from '../src/main/store/library-store'
import { ItunesCatalog } from '../src/main/catalog/itunes'
import { FeedService } from '../src/main/feed/service'
import { DownloadManager } from '../src/main/download/downloader'

/**
 * 主进程服务集成测试（不启动 Electron）：
 * 在本机起一个真实 HTTP 服务，验证「抓取 feed → 订阅 → 刷新 → 下载 → 断点续传」
 * 这条最小纵向链路，覆盖 REQ-01-007 / 02-001 / 02-007 / 05-001 / 05-005。
 */

const AUDIO = Buffer.from(Array.from({ length: 200_000 }, (_, index) => (index * 37) % 251))

let server: Server
let baseUrl = ''
let feedVersion = 1

function feedXml(): string {
  const items = [
    `<item><title>第 1 期</title><guid>ep-1</guid><pubDate>Mon, 17 Nov 2025 10:00:00 GMT</pubDate>
       <enclosure url="${baseUrl}/audio/1.mp3" length="${AUDIO.length}" type="audio/mpeg"/><itunes:duration>30:00</itunes:duration></item>`,
    `<item><title>第 2 期</title><guid>ep-2</guid><pubDate>Tue, 18 Nov 2025 10:00:00 GMT</pubDate>
       <enclosure url="${baseUrl}/audio/2.mp3" length="${AUDIO.length}" type="audio/mpeg"/><itunes:duration>20:00</itunes:duration></item>`,
    `<item><title>第 3 期：新增的一集</title><guid>ep-3</guid><pubDate>Wed, 19 Nov 2025 10:00:00 GMT</pubDate>
       <enclosure url="${baseUrl}/audio/3.mp3" length="${AUDIO.length}" type="audio/mpeg"/><itunes:duration>10:00</itunes:duration>
       <description><![CDATA[<p>第三期 shownotes</p>]]></description></item>`
  ]
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>集成测试节目</title>
    <link>${baseUrl}/</link>
    <description>用于测试的本地 feed</description>
    <itunes:author>测试作者</itunes:author>
    <itunes:image href="${baseUrl}/cover.png"/>
    <language>zh-cn</language>
    __ITEMS__
  </channel>
</rss>`.replace('__ITEMS__', items.slice(0, feedVersion).join('\n'))
}

function sendRange(req: IncomingMessage, res: ServerResponse, body: Buffer): void {
  const range = req.headers.range
  res.setHeader('Content-Type', 'audio/mpeg')
  res.setHeader('Accept-Ranges', 'bytes')
  if (range) {
    const match = /bytes=(\d+)-/.exec(range)
    const start = match ? Number(match[1]) : 0
    const slice = body.subarray(start)
    res.statusCode = 206
    res.setHeader('Content-Range', `bytes ${start}-${body.length - 1}/${body.length}`)
    res.setHeader('Content-Length', String(slice.length))
    res.end(slice)
    return
  }
  res.setHeader('Content-Length', String(body.length))
  res.end(body)
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = req.url ?? '/'
    if (url.startsWith('/feed.xml')) {
      const body = Buffer.from(feedXml(), 'utf8')
      res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8')
      res.setHeader('Content-Length', String(body.length))
      res.end(body)
      return
    }
    if (url.startsWith('/audio/')) {
      if (url.includes('missing')) {
        res.statusCode = 404
        res.end('not found')
        return
      }
      if (url.includes('html')) {
        const body = Buffer.from('<html><body>blocked by CDN</body></html>', 'utf8')
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.setHeader('Content-Length', String(body.length))
        res.end(body)
        return
      }
      if (url.includes('range416') && req.headers.range) {
        res.statusCode = 416
        res.setHeader('Content-Range', `bytes */${AUDIO.length}`)
        res.end()
        return
      }
      if (url.includes('truncated')) {
        const body = AUDIO.subarray(0, Math.floor(AUDIO.length / 2))
        res.setHeader('Content-Type', 'audio/mpeg')
        res.setHeader('Content-Length', String(AUDIO.length))
        res.write(body)
        // 模拟传输中断：连接被关闭，客户端拿到的字节数不足
        setTimeout(() => res.destroy(), 30)
        return
      }
      sendRange(req, res, AUDIO)
      return
    }
    res.statusCode = 404
    res.end('not found')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('无法获取测试端口')
  baseUrl = `http://127.0.0.1:${address.port}`
})

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

function makeStore(): LibraryStore {
  const dir = mkdtempSync(join(tmpdir(), 'shiyin-it-'))
  const store = new LibraryStore({
    dataDir: dir,
    downloadDir: join(dir, 'downloads'),
    appVersion: '0.1.0-it',
    now: () => 1_700_000_000_000
  })
  store.load()
  return store
}

async function waitFor(predicate: () => boolean, timeoutMs = 8000): Promise<void> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error('waitFor 超时')
}

describe('FeedService 订阅与刷新（真实 HTTP）', () => {
  it('订阅本地 feed：解析频道、生成稳定 ID、写入本地库', async () => {
    feedVersion = 1
    const store = makeStore()
    const newEpisodeCalls: string[] = []
    const service = new FeedService({
      store,
      catalog: new ItunesCatalog(),
      onNewEpisodes: (podcast, ids) => newEpisodeCalls.push(`${podcast.id}:${ids.length}`)
    })

    const result = await service.subscribe({ feedUrl: `${baseUrl}/feed.xml` })
    expect(result.alreadySubscribed).toBe(false)
    expect(result.podcast.title).toBe('集成测试节目')
    expect(result.podcast.author).toBe('测试作者')
    expect(result.podcast.imageUrl).toBe(`${baseUrl}/cover.png`)
    expect(result.newEpisodes).toBe(1)
    expect(newEpisodeCalls).toHaveLength(1)

    const episodes = store.getEpisodesOf(result.podcast.id)
    expect(episodes).toHaveLength(1)
    expect(episodes[0].title).toBe('第 1 期')
    // descriptions 已去 HTML
    expect(episodes[0].description).not.toContain('<')
  })

  it('重复订阅返回 alreadySubscribed 且不新增数据', async () => {
    feedVersion = 1
    const store = makeStore()
    const service = new FeedService({ store, catalog: new ItunesCatalog() })
    const first = await service.subscribe({ feedUrl: `${baseUrl}/feed.xml` })
    const second = await service.subscribe({ feedUrl: `${baseUrl}/feed.xml` })
    expect(second.alreadySubscribed).toBe(true)
    expect(second.podcast.id).toBe(first.podcast.id)
    expect(second.newEpisodes).toBe(0)
    expect(store.getEpisodesOf(first.podcast.id)).toHaveLength(1)
  })

  it('刷新能发现新单集且单集 ID 保持稳定', async () => {
    feedVersion = 1
    const store = makeStore()
    const service = new FeedService({ store, catalog: new ItunesCatalog() })
    const { podcast } = await service.subscribe({ feedUrl: `${baseUrl}/feed.xml` })
    const originalId = store.getEpisodesOf(podcast.id)[0].id

    feedVersion = 3
    const refreshed = await service.refresh(podcast.id)
    expect(refreshed.updated).toBe(1)
    expect(refreshed.newEpisodes).toBe(2)
    const episodes = store.getEpisodesOf(podcast.id)
    expect(episodes).toHaveLength(3)
    // 第 1 期（旧单集）ID 不变
    const stillThere = episodes.find((episode) => episode.title === '第 1 期')
    expect(stillThere?.id).toBe(originalId)
  })

  it('全局「自动下载新单集」作为新订阅默认值（REQ-05-003）', async () => {
    feedVersion = 1
    const store = makeStore()
    store.updateSettings({ autoDownloadNew: true })
    const service = new FeedService({ store, catalog: new ItunesCatalog() })
    const { podcast } = await service.subscribe({ feedUrl: `${baseUrl}/feed.xml` })
    expect(store.getPodcast(podcast.id)?.autoDownload).toBe(true)

    // 关闭全局开关后新订阅不应自动下载
    const store2 = makeStore()
    store2.updateSettings({ autoDownloadNew: false })
    const service2 = new FeedService({ store: store2, catalog: new ItunesCatalog() })
    const second = await service2.subscribe({ feedUrl: `${baseUrl}/feed.xml` })
    expect(store2.getPodcast(second.podcast.id)?.autoDownload).toBe(false)
  })

  it('抓取失败时记录 lastError 并累加 failureCount', async () => {
    const store = makeStore()
    const service = new FeedService({ store, catalog: new ItunesCatalog() })
    const { podcast } = await service.subscribe({ feedUrl: `${baseUrl}/feed.xml` })
    store.updatePodcast(podcast.id, { feedUrl: `${baseUrl}/missing-feed.xml` })

    const result = await service.refresh(podcast.id)
    expect(result.failed).toHaveLength(1)
    const updated = store.getPodcast(podcast.id)
    expect(updated?.failureCount).toBe(1)
    expect(updated?.lastError).toBeTruthy()
  })

  it('OPML 导出/导入闭环（导入本地 feed 地址）', async () => {
    feedVersion = 2
    const store = makeStore()
    const service = new FeedService({ store, catalog: new ItunesCatalog() })
    const xml = `<?xml version="1.0"?><opml version="2.0"><body><outline text="集成测试" type="rss" xmlUrl="${baseUrl}/feed.xml"/></body></opml>`
    const imported = await service.importOpml(xml)
    expect(imported.imported).toBe(1)
    expect(imported.failed).toHaveLength(0)
    const exported = service.exportOpml()
    expect(exported).toContain(`${baseUrl}/feed.xml`)
    expect(exported).toContain('集成测试节目')
  })

  it('OPML 导入按分组路径创建分组并挂载节目（REQ-02-002 / 02-004）', async () => {
    feedVersion = 1
    const store = makeStore()
    const service = new FeedService({ store, catalog: new ItunesCatalog() })
    const xml = `<?xml version="1.0"?><opml version="2.0"><body>
      <outline text="科技">
        <outline text="每周更新">
          <outline text="集成测试" type="rss" xmlUrl="${baseUrl}/feed.xml"/>
        </outline>
      </outline>
    </body></opml>`
    const result = await service.importOpml(xml)
    expect(result.imported).toBe(1)
    expect(result.foldersCreated).toBe(2)
    const folders = store.getFolders()
    expect(folders.map((folder) => folder.name).sort()).toEqual(['每周更新', '科技'])
    const weekly = folders.find((folder) => folder.name === '每周更新')
    const tech = folders.find((folder) => folder.name === '科技')
    expect(weekly?.parentId).toBe(tech?.id)
    expect(store.getPodcasts()[0].folderId).toBe(weekly?.id)
    const exported = service.exportOpml()
    expect(exported).toMatch(/<outline text="科技">/)
    expect(exported).toMatch(/<outline text="每周更新">/)
  })
})

describe('DownloadManager 下载与断点续传（真实文件系统）', () => {
  it('下载落盘、状态变为 done、文件大小一致', async () => {
    feedVersion = 1
    const store = makeStore()
    const service = new FeedService({ store, catalog: new ItunesCatalog() })
    const { podcast } = await service.subscribe({ feedUrl: `${baseUrl}/feed.xml` })
    const episode = store.getEpisodesOf(podcast.id)[0]

    const downloads = new DownloadManager({ store })
    downloads.enqueue([episode.id])
    await waitFor(() => store.getEpisode(episode.id)?.download.state === 'done', 10_000)

    const updated = store.getEpisode(episode.id)
    expect(updated?.download.state).toBe('done')
    expect(updated?.download.filePath).toBeTruthy()
    expect(existsSync(updated?.download.filePath ?? '')).toBe(true)
    expect(statSync(updated?.download.filePath ?? '').size).toBe(AUDIO.length)
    expect(readFileSync(updated?.download.filePath ?? '').equals(AUDIO)).toBe(true)
    downloads.dispose()
  })

  it('已有 .part 文件时用 Range 续传，最终内容完整', async () => {
    feedVersion = 1
    const store = makeStore()
    const service = new FeedService({ store, catalog: new ItunesCatalog() })
    const { podcast } = await service.subscribe({ feedUrl: `${baseUrl}/feed.xml` })
    const episode = store.getEpisodesOf(podcast.id)[0]

    // 先完整下载一次以拿到确定的文件路径，再删除文件并留下半截 .part
    const first = new DownloadManager({ store })
    first.enqueue([episode.id])
    await waitFor(() => store.getEpisode(episode.id)?.download.state === 'done', 10_000)
    first.dispose()
    const filePath = store.getEpisode(episode.id)?.download.filePath as string
    const partial = AUDIO.subarray(0, 120_000)
    writeFileSync(`${filePath}.part`, partial)
    store.setDownload(episode.id, { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null })

    const second = new DownloadManager({ store })
    second.enqueue([episode.id])
    await waitFor(() => store.getEpisode(episode.id)?.download.state === 'done', 10_000)
    second.dispose()

    expect(statSync(filePath).size).toBe(AUDIO.length)
    expect(readFileSync(filePath).equals(AUDIO)).toBe(true)
    expect(existsSync(`${filePath}.part`)).toBe(false)
  })

  it('非法音频地址不会让队列卡死（状态回到可重试）', async () => {
    const store = makeStore()
    store.addPodcast({
      id: 'pod_bad',
      title: '坏节目',
      author: '',
      description: '',
      imageUrl: '',
      feedUrl: `${baseUrl}/missing.xml`,
      siteUrl: '',
      language: '',
      categories: [],
      explicit: false,
      itunesId: null,
      subscribedAt: 0,
      lastFetchedAt: 0,
      lastEpisodeAt: 0,
      sortIndex: 1,
      folderId: null,
      tags: [],
      podcasting2: { chapters: false, transcripts: false, funding: false },
      fetchIntervalMin: 0,
      autoDownload: false,
      autoDownloadLimit: 1,
      lastError: null,
      failureCount: 0,
      episodeCount: 1
    })
    store.mergeEpisodes('pod_bad', [
      {
        id: 'ep_bad',
        podcastId: 'pod_bad',
        title: '坏单集',
        description: '',
        pubDate: 1,
        durationSec: 10,
        audioUrl: `${baseUrl}/audio/missing.mp3`,
        fileSize: 0,
        imageUrl: '',
        episodeNumber: null,
        seasonNumber: null,
        link: '',
        chaptersUrl: '',
        transcriptUrl: '',
        explicit: false,
        guid: 'bad',
        progress: null,
        starred: false,
        archived: false,
        download: { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null }
      }
    ])
    const downloads = new DownloadManager({ store })
    downloads.enqueue(['ep_bad'])
    await waitFor(() => {
      const state = store.getEpisode('ep_bad')?.download.state
      return state === 'error' || state === 'none'
    }, 15_000)
    expect(['error', 'none']).toContain(store.getEpisode('ep_bad')?.download.state)
    downloads.dispose()
  })
})

describe('下载完整性校验（防止坏文件被标记 done）', () => {
  it('非音频内容与半截下载不应标记完成', async () => {
    const store = makeStore()
    store.addPodcast({
      id: 'pod_bad_audio',
      title: '坏音频节目',
      author: '',
      description: '',
      imageUrl: '',
      feedUrl: `${baseUrl}/missing.xml`,
      siteUrl: '',
      language: '',
      categories: [],
      explicit: false,
      itunesId: null,
      subscribedAt: 0,
      lastFetchedAt: 0,
      lastEpisodeAt: 0,
      sortIndex: 2,
      folderId: null,
      tags: [],
      podcasting2: { chapters: false, transcripts: false, funding: false },
      fetchIntervalMin: 0,
      autoDownload: false,
      autoDownloadLimit: 1,
      lastError: null,
      failureCount: 0,
      episodeCount: 2
    })
    store.mergeEpisodes('pod_bad_audio', [
      {
        id: 'ep_html',
        podcastId: 'pod_bad_audio',
        title: 'HTML 假音频',
        description: '',
        pubDate: 1,
        durationSec: 10,
        audioUrl: `${baseUrl}/audio/html.mp3`,
        fileSize: 0,
        imageUrl: '',
        episodeNumber: null,
        seasonNumber: null,
        link: '',
        chaptersUrl: '',
        transcriptUrl: '',
        explicit: false,
        guid: 'html',
        progress: null,
        starred: false,
        archived: false,
        download: { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null }
      },
      {
        id: 'ep_truncated',
        podcastId: 'pod_bad_audio',
        title: '半截音频',
        description: '',
        pubDate: 1,
        durationSec: 10,
        audioUrl: `${baseUrl}/audio/truncated.mp3`,
        fileSize: 0,
        imageUrl: '',
        episodeNumber: null,
        seasonNumber: null,
        link: '',
        chaptersUrl: '',
        transcriptUrl: '',
        explicit: false,
        guid: 'truncated',
        progress: null,
        starred: false,
        archived: false,
        download: { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null }
      }
    ])
    const downloads = new DownloadManager({ store })
    downloads.enqueue(['ep_html', 'ep_truncated'])
    await waitFor(() => ['ep_html', 'ep_truncated'].every((id) => store.getEpisode(id)?.download.state === 'error'), 20_000)
    for (const id of ['ep_html', 'ep_truncated']) {
      const episode = store.getEpisode(id)
      expect(episode?.download.state).toBe('error')
      expect(episode?.download.filePath).toBeNull()
      expect((episode?.download.error ?? '').length).toBeGreaterThan(0)
    }
    downloads.dispose()
  }, 30_000)
})

describe('续传失效处理', () => {
  it('416 续传位置失效时从零重试并成功', async () => {
    feedVersion = 1
    const store = makeStore()
    const service = new FeedService({ store, catalog: new ItunesCatalog() })
    const { podcast } = await service.subscribe({ feedUrl: `${baseUrl}/feed.xml` })
    const episode = store.getEpisodesOf(podcast.id)[0]

    // 先正常下载一次拿到文件路径，再模拟“残留 .part 但服务端拒绝 Range"
    const first = new DownloadManager({ store })
    first.enqueue([episode.id])
    await waitFor(() => store.getEpisode(episode.id)?.download.state === 'done', 10_000)
    first.dispose()
    const filePath = store.getEpisode(episode.id)?.download.filePath as string
    unlinkSync(filePath)
    writeFileSync(`${filePath}.part`, AUDIO.subarray(0, 1000))
    store.setDownload(episode.id, { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null })

    // 把该单集的地址换成会返回 416 的地址
    store.mergeEpisodes(podcast.id, [
      {
        ...episode,
        audioUrl: `${baseUrl}/audio/range416.mp3`
      }
    ])

    const second = new DownloadManager({ store })
    second.enqueue([episode.id])
    await waitFor(() => store.getEpisode(episode.id)?.download.state === 'done', 20_000)
    second.dispose()
    const done = store.getEpisode(episode.id)
    expect(done?.download.state).toBe('done')
    expect(existsSync(done?.download.filePath ?? '')).toBe(true)
    expect(statSync(done?.download.filePath ?? '').size).toBe(AUDIO.length)
    expect(existsSync(`${done?.download.filePath}.part`)).toBe(false)
  }, 30_000)
})
