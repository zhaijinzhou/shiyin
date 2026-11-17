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
    folderId: null,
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
    expect(raw.schemaVersion).toBe(5)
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

  it('删除订阅时清理无状态单集、保留有用户状态的单集（REQ-02-009 AC-2）', () => {
    const store = makeStore()
    store.addPodcast(makePodcast())
    store.mergeEpisodes('pod_1', [makeEpisode('ep1', 'pod_1'), makeEpisode('ep2', 'pod_1')])
    store.addToQueue(['ep1', 'ep2'])
    store.setDownload('ep1', { state: 'done', filePath: '/downloads/ep1.mp3', bytes: 10 })
    store.setStarred('ep2', true)

    const result = store.removePodcast('pod_1')
    expect(result.filePaths).toEqual(['/downloads/ep1.mp3'])
    expect(store.getPodcasts()).toHaveLength(0)
    expect(store.getQueue()).toHaveLength(0)
    // ep1 有下载状态、ep2 有收藏，均保留为孤儿记录；快照里仍可见（用于收藏列表/下载管理）
    expect(store.getEpisode('ep1')).toBeTruthy()
    expect(store.getEpisode('ep2')?.starred).toBe(true)
    const snapshot = store.snapshot()
    expect(snapshot.podcasts).toHaveLength(0)
    expect(snapshot.episodes.map((episode) => episode.id).sort()).toEqual(['ep1', 'ep2'])
  })

  it('取消订阅后可重新订阅并恢复收藏与播放进度', () => {
    const store = makeStore()
    store.addPodcast(makePodcast())
    store.mergeEpisodes('pod_1', [makeEpisode('ep1', 'pod_1'), makeEpisode('ep2', 'pod_1')])
    store.setStarred('ep1', true)
    store.saveProgress({ episodeId: 'ep2', positionSec: 321, durationSec: 1800 })
    store.removePodcast('pod_1')

    // 模拟重新订阅：同一 feed 重新加入并合并抓取结果（ID 稳定，记录仍在库中）
    store.addPodcast(makePodcast())
    store.mergeEpisodes('pod_1', [makeEpisode('ep1', 'pod_1'), makeEpisode('ep2', 'pod_1'), makeEpisode('ep3', 'pod_1')])
    expect(store.getEpisode('ep1')?.starred).toBe(true)
    expect(store.getEpisode('ep2')?.progress?.positionSec).toBe(321)
    expect(store.snapshot().episodes).toHaveLength(3)
  })

  it('没有用户状态的孤儿单集在下次加载时被清理', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shiyin-store-'))
    tempDirs.push(dir)
    const first = new LibraryStore({ dataDir: dir, downloadDir: join(dir, 'dl'), appVersion: '0.1.0', now: () => 1000 })
    first.load()
    first.addPodcast(makePodcast())
    first.mergeEpisodes('pod_1', [makeEpisode('ep1', 'pod_1'), makeEpisode('ep2', 'pod_1')])
    first.setStarred('ep2', true)
    // 直接构造没有状态的孤儿记录，验证加载时清理
    first.raw().episodes.push({ ...makeEpisode('orphan', 'pod_missing'), download: { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null } })
    first.removePodcast('pod_1')
    first.flushNow()

    const second = new LibraryStore({ dataDir: dir, downloadDir: join(dir, 'dl'), appVersion: '0.1.0', now: () => 2000 })
    second.load()
    // ep2（带收藏）保留，orphan（无状态）被清理
    expect(second.getEpisode('ep2')?.starred).toBe(true)
    expect(second.getEpisode('orphan')).toBeUndefined()
    expect(second.getEpisode('ep1')).toBeUndefined()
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

  it('保存进度：剩余 ≤5 秒或进度 ≥95% 任一满足即算听完（D-003）', () => {
    const store = makeStore()
    store.addPodcast(makePodcast())
    store.mergeEpisodes('pod_1', [makeEpisode('ep1', 'pod_1'), makeEpisode('ep2', 'pod_1'), makeEpisode('ep3', 'pod_1')])
    // 95% 分支
    store.saveProgress({ episodeId: 'ep2', positionSec: 1710, durationSec: 1800 })
    expect(store.getEpisode('ep2')?.progress?.completed).toBe(true)
    // 剩余 5 秒分支
    store.saveProgress({ episodeId: 'ep3', positionSec: 1795, durationSec: 1800 })
    expect(store.getEpisode('ep3')?.progress?.completed).toBe(true)
    // 未达阈值
    store.saveProgress({ episodeId: 'ep1', positionSec: 1600, durationSec: 1800 })
    expect(store.getEpisode('ep1')?.progress?.completed).toBe(false)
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

describe('批量归档已听完单集（REQ-02-012 AC-4）', () => {
  it('只归档已听完且未归档的单集；重复执行幂等', () => {
    const store = makeStore()
    store.addPodcast(makePodcast())
    store.updateSettings({ autoArchivePlayed: false })
    store.mergeEpisodes('pod_1', [
      makeEpisode('ep_done', 'pod_1'),
      makeEpisode('ep_unplayed', 'pod_1'),
      makeEpisode('ep_archived', 'pod_1')
    ])
    store.markPlayed('ep_done', true)
    store.markPlayed('ep_archived', true)
    store.setArchived('ep_archived', true)

    const first = store.archivePlayedEpisodes('pod_1')
    expect(first.failed).toEqual([])
    expect(first.archived).toBe(1)
    expect(store.getEpisode('ep_done')?.archived).toBe(true)
    expect(store.getEpisode('ep_unplayed')?.archived).toBe(false)
    expect(store.getEpisode('ep_archived')?.archived).toBe(true)

    const second = store.archivePlayedEpisodes('pod_1')
    expect(second.archived).toBe(0)
    expect(second.failed).toEqual([])
  })

  it('逐项报告失败：成功项生效、失败项保持原状（AC-4）', async () => {
    const store = makeStore()
    store.addPodcast(makePodcast())
    store.updateSettings({ autoArchivePlayed: false })
    store.mergeEpisodes('pod_1', [
      makeEpisode('ep_ok1', 'pod_1'),
      makeEpisode('ep_fail', 'pod_1'),
      makeEpisode('ep_ok2', 'pod_1')
    ])
    for (const id of ['ep_ok1', 'ep_fail', 'ep_ok2']) store.markPlayed(id, true)

    const internals = store as unknown as {
      patchEpisode: (id: string, patch: { archived?: boolean }) => Episode | null
    }
    const original = internals.patchEpisode.bind(store)
    internals.patchEpisode = (id, patch) => {
      if (id === 'ep_fail') throw new Error('模拟写入失败')
      return original(id, patch)
    }
    const result = store.archivePlayedEpisodes()
    expect(result.archived).toBe(2)
    expect(result.failed).toHaveLength(1)
    expect(result.failed[0]).toMatchObject({ episodeId: 'ep_fail', error: '模拟写入失败' })
    expect(store.getEpisode('ep_ok1')?.archived).toBe(true)
    expect(store.getEpisode('ep_ok2')?.archived).toBe(true)
    expect(store.getEpisode('ep_fail')?.archived).toBe(false)
  })

  it('只处理指定节目（podcastId 过滤）', () => {
    const store = makeStore()
    store.addPodcast(makePodcast('pod_1'))
    store.addPodcast(makePodcast('pod_2'))
    store.updateSettings({ autoArchivePlayed: false })
    store.mergeEpisodes('pod_1', [makeEpisode('ep_a', 'pod_1')])
    store.mergeEpisodes('pod_2', [makeEpisode('ep_b', 'pod_2')])
    store.markPlayed('ep_a', true)
    store.markPlayed('ep_b', true)
    const result = store.archivePlayedEpisodes('pod_2')
    expect(result.archived).toBe(1)
    expect(store.getEpisode('ep_a')?.archived).toBe(false)
    expect(store.getEpisode('ep_b')?.archived).toBe(true)
  })
})
