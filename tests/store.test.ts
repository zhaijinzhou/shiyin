import { mkdtempSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { LibraryStore } from '../src/main/store/library-store'
import type { Episode, Podcast } from '@shared/contracts'

const tempDirs: string[] = []

function makeStore(now = 1_700_000_000_000): LibraryStore {
  const dir = mkdtempSync(join(tmpdir(), 'shiyin-store-'))
  tempDirs.push(dir)
  const store = new LibraryStore({
    dataDir: dir,
    downloadDir: join(dir, 'downloads'),
    appVersion: '0.1.0-test',
    now: () => now
  })
  store.load()
  return store
}

afterEach(() => {
  tempDirs.length = 0
})

function makePodcast(id = 'pod_1'): Podcast {
  return {
    id,
    title: '测试节目',
    author: '作者',
    description: '',
    imageUrl: '',
    feedUrl: `https://example.com/${id}.xml`,
    siteUrl: '',
    language: 'zh-CN',
    categories: [],
    explicit: false,
    itunesId: null,
    subscribedAt: 1,
    lastFetchedAt: 1,
    lastEpisodeAt: 0,
    sortIndex: 1,
    tags: [],
    podcasting2: { chapters: false, transcripts: false, funding: false },
    fetchIntervalMin: 0,
    autoDownload: false,
    autoDownloadLimit: 1,
    lastError: null,
    failureCount: 0,
    episodeCount: 0
  }
}

function makeEpisode(id: string, podcastId: string, pubDate = 1): Episode {
  return {
    id,
    podcastId,
    title: `单集 ${id}`,
    description: '',
    pubDate,
    durationSec: 1800,
    audioUrl: `https://example.com/${id}.mp3`,
    fileSize: 0,
    imageUrl: '',
    episodeNumber: null,
    seasonNumber: null,
    link: '',
    chaptersUrl: '',
    transcriptUrl: '',
    explicit: false,
    guid: id,
    progress: null,
    starred: false,
    archived: false,
    download: { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null }
  }
}

describe('LibraryStore 持久化', () => {
  it('写入后可从同一文件重新加载', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shiyin-store-'))
    tempDirs.push(dir)
    const first = new LibraryStore({ dataDir: dir, downloadDir: join(dir, 'dl'), appVersion: '0.1.0', now: () => 1000 })
    first.load()
    first.addPodcast(makePodcast())
    first.mergeEpisodes('pod_1', [makeEpisode('ep1', 'pod_1')])
    first.flushNow()

    expect(existsSync(first.libraryFile)).toBe(true)
    const raw = JSON.parse(readFileSync(first.libraryFile, 'utf8')) as { schemaVersion: number; podcasts: unknown[] }
    expect(raw.schemaVersion).toBe(1)
    expect(raw.podcasts).toHaveLength(1)

    const second = new LibraryStore({ dataDir: dir, downloadDir: join(dir, 'dl'), appVersion: '0.1.0', now: () => 2000 })
    second.load()
    expect(second.getPodcasts()).toHaveLength(1)
    expect(second.getEpisodesOf('pod_1')).toHaveLength(1)
  })

  it('损坏的 library.json 会被备份而不是静默丢失', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shiyin-store-'))
    tempDirs.push(dir)
    const store = new LibraryStore({ dataDir: dir, downloadDir: join(dir, 'dl'), appVersion: '0.1.0', now: () => 1 })
    store.load()
    writeFileSync(store.libraryFile, '{ this is not json', 'utf8')

    const reloaded = new LibraryStore({ dataDir: dir, downloadDir: join(dir, 'dl'), appVersion: '0.1.0', now: () => 2 })
    reloaded.load()
    expect(reloaded.getPodcasts()).toHaveLength(0)
    // 损坏文件已另存备份
    const backups = readdirSync(dir).filter((name) => name.startsWith('library.corrupt-'))
    expect(backups.length).toBe(1)
  })
})

describe('LibraryStore 订阅与单集合并', () => {
  it('重复合并不会重复插入，并保留用户状态', () => {
    const store = makeStore()
    store.addPodcast(makePodcast())
    const first = store.mergeEpisodes('pod_1', [makeEpisode('ep1', 'pod_1'), makeEpisode('ep2', 'pod_1')])
    expect(first.added).toBe(2)

    store.setStarred('ep1', true)
    store.saveProgress({ episodeId: 'ep1', positionSec: 600, durationSec: 1800 })

    const fresh = makeEpisode('ep1', 'pod_1')
    fresh.title = '改名后的标题'
    const second = store.mergeEpisodes('pod_1', [fresh, makeEpisode('ep3', 'pod_1')])
    expect(second.added).toBe(1)
    expect(store.getEpisode('ep1')?.title).toBe('改名后的标题')
    expect(store.getEpisode('ep1')?.starred).toBe(true)
    expect(store.getEpisode('ep1')?.progress?.positionSec).toBe(600)
  })

  it('删除订阅同时清除单集与队列引用', () => {
    const store = makeStore()
    store.addPodcast(makePodcast())
    store.mergeEpisodes('pod_1', [makeEpisode('ep1', 'pod_1'), makeEpisode('ep2', 'pod_1')])
    store.addToQueue(['ep1', 'ep2'])
    store.setDownload('ep1', { state: 'done', filePath: '/downloads/ep1.mp3', bytes: 10 })

    const files = store.removePodcast('pod_1')
    expect(files).toEqual(['/downloads/ep1.mp3'])
    expect(store.getPodcasts()).toHaveLength(0)
    expect(store.getEpisode('ep1')).toBeUndefined()
    expect(store.getQueue()).toHaveLength(0)
  })

  it('手动排序按给定顺序写入 sortIndex', () => {
    const store = makeStore()
    store.addPodcast(makePodcast('pod_a'))
    store.addPodcast(makePodcast('pod_b'))
    store.reorderPodcasts(['pod_b', 'pod_a'])
    const snapshot = store.snapshot()
    expect(snapshot.podcasts.map((podcast) => podcast.id)).toEqual(['pod_b', 'pod_a'])
  })
})

describe('LibraryStore 进度 / 历史 / 队列', () => {
  it('保存进度会生成历史并支持续听', () => {
    const store = makeStore()
    store.addPodcast(makePodcast())
    store.mergeEpisodes('pod_1', [makeEpisode('ep1', 'pod_1')])

    store.saveProgress({ episodeId: 'ep1', positionSec: 300, durationSec: 1800, listenedSec: 300 })
    expect(store.getEpisode('ep1')?.progress?.positionSec).toBe(300)
    expect(store.raw().history).toHaveLength(1)
    expect(store.raw().history[0].listenedSec).toBe(300)

    // 30 分钟内的再次保存合并到同一条历史
    store.saveProgress({ episodeId: 'ep1', positionSec: 400, durationSec: 1800, listenedSec: 100 })
    expect(store.raw().history).toHaveLength(1)
    expect(store.raw().history[0].listenedSec).toBe(400)
  })

  it('播放完成会标记 completed 并按设置自动归档', () => {
    const store = makeStore()
    store.addPodcast(makePodcast())
    store.mergeEpisodes('pod_1', [makeEpisode('ep1', 'pod_1')])
    store.updateSettings({ autoArchivePlayed: true })
    store.saveProgress({ episodeId: 'ep1', positionSec: 1799, durationSec: 1800 })
    const episode = store.getEpisode('ep1')
    expect(episode?.progress?.completed).toBe(true)
    expect(episode?.archived).toBe(true)
  })

  it('标记已听会移出队列', () => {
    const store = makeStore()
    store.addPodcast(makePodcast())
    store.mergeEpisodes('pod_1', [makeEpisode('ep1', 'pod_1')])
    store.addToQueue(['ep1'])
    store.markPlayed('ep1', true)
    expect(store.getQueue()).toHaveLength(0)
    expect(store.getEpisode('ep1')?.progress?.completed).toBe(true)
  })

  it('队列操作去重并支持插入到下一首/移动', () => {
    const store = makeStore()
    store.addPodcast(makePodcast())
    store.mergeEpisodes('pod_1', [
      makeEpisode('ep1', 'pod_1'),
      makeEpisode('ep2', 'pod_1'),
      makeEpisode('ep3', 'pod_1')
    ])
    store.addToQueue(['ep1', 'ep2', 'ep1'])
    expect(store.getQueue().map((ref) => ref.episodeId)).toEqual(['ep1', 'ep2'])
    store.addToQueue(['ep3'], 'next')
    expect(store.getQueue().map((ref) => ref.episodeId)).toEqual(['ep3', 'ep1', 'ep2'])
    store.moveInQueue('ep2', 0)
    expect(store.getQueue().map((ref) => ref.episodeId)).toEqual(['ep2', 'ep3', 'ep1'])
    store.clearQueue()
    expect(store.getQueue()).toHaveLength(0)
  })

  it('清理历史不影响订阅与进度', () => {
    const store = makeStore()
    store.addPodcast(makePodcast())
    store.mergeEpisodes('pod_1', [makeEpisode('ep1', 'pod_1')])
    store.saveProgress({ episodeId: 'ep1', positionSec: 120, durationSec: 1800, listenedSec: 120 })
    store.clearHistory()
    expect(store.raw().history).toHaveLength(0)
    expect(store.getEpisode('ep1')?.progress?.positionSec).toBe(120)
    expect(store.getPodcasts()).toHaveLength(1)
  })

  it('快照带统计与路径信息', () => {
    const store = makeStore()
    store.addPodcast(makePodcast())
    store.mergeEpisodes('pod_1', [makeEpisode('ep1', 'pod_1')])
    store.saveProgress({ episodeId: 'ep1', positionSec: 60, durationSec: 1800, listenedSec: 60 })
    store.setDownload('ep1', { state: 'done', bytes: 2048, filePath: '/x.mp3' })
    const snapshot = store.snapshot()
    expect(snapshot.stats.podcastCount).toBe(1)
    expect(snapshot.stats.episodeCount).toBe(1)
    expect(snapshot.stats.downloadedCount).toBe(1)
    expect(snapshot.stats.storageBytes).toBe(2048)
    expect(snapshot.appVersion).toBe('0.1.0-test')
    expect(snapshot.paths.libraryFile).toContain('library.json')
  })
})
