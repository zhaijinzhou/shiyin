import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Episode, LibrarySnapshot, Podcast } from '@shared/contracts'
import type { LibraryStore } from '../src/main/store/library-store'
import { SearchService } from '../src/main/search-service'

const tempDirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'shiyin-search-'))
  tempDirs.push(dir)
  return dir
}
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop() as string, { recursive: true, force: true })
})

function makeStore(): LibraryStore {
  const podcast: Podcast = {
    id: 'p1',
    title: '科技早知道',
    author: '',
    description: '',
    imageUrl: '',
    feedUrl: '',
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
    episodeCount: 1
  }
  const episode: Episode = {
    id: 'ep-1',
    podcastId: 'p1',
    title: '单集一',
    description: '',
    pubDate: 1,
    durationSec: 100,
    audioUrl: '',
    fileSize: 0,
    imageUrl: '',
    episodeNumber: null,
    seasonNumber: null,
    link: '',
    chaptersUrl: '',
    transcriptUrl: '',
    explicit: false,
    guid: 'g',
    progress: null,
    starred: false,
    archived: false,
    download: { state: 'done', filePath: 'x', bytes: 1, totalBytes: 1, error: null }
  }
  const snapshot = {
    podcasts: [podcast],
    episodes: [episode],
    notes: [],
    playlists: [],
    folders: [],
    queue: [],
    history: [],
    stats: {},
    settings: {},
    paths: {},
    libraryVersion: 5
  } as unknown as LibrarySnapshot
  return { snapshot: () => snapshot, raw: () => snapshot } as unknown as LibraryStore
}

describe('SearchService（REQ-06-005，主进程）', () => {
  it('从字幕缓存检索并返回时间戳；损坏文件被忽略', () => {
    const dir = tempDir()
    writeFileSync(
      join(dir, 'ep-1.json'),
      JSON.stringify({ cues: [{ start: 5, end: 7, text: '完全离线运行' }], updatedAt: 1, source: 'local-asr' })
    )
    writeFileSync(join(dir, 'broken.json'), '{oops')
    const service = new SearchService({ store: makeStore(), transcriptCacheDir: dir })
    const result = service.query({ query: '离线' })
    expect(result.hits).toHaveLength(1)
    expect(result.hits[0]).toMatchObject({ kind: 'transcript', episodeId: 'ep-1', cueStart: 5 })
    expect(result.tookMs).toBeGreaterThanOrEqual(0)
  })

  it('空查询直接返回空结果，不读缓存', () => {
    const dir = tempDir()
    const service = new SearchService({ store: makeStore(), transcriptCacheDir: dir })
    const result = service.query({ query: '   ' })
    expect(result.hits).toEqual([])
    expect(result.counts.transcript).toBe(0)
  })

  it('invalidate 后重新读取字幕缓存（转写完成后能立即搜到）', () => {
    const dir = tempDir()
    const service = new SearchService({ store: makeStore(), transcriptCacheDir: dir, now: () => 1000 })
    expect(service.query({ query: '新词' }).hits).toHaveLength(0)
    writeFileSync(join(dir, 'ep-1.json'), JSON.stringify({ cues: [{ start: 1, end: 2, text: '新词出现了' }] }))
    service.invalidate()
    expect(service.query({ query: '新词' }).hits).toHaveLength(1)
  })

  it('缓存目录不存在时安全返回元数据结果', () => {
    const service = new SearchService({ store: makeStore(), transcriptCacheDir: join(tempDir(), 'missing') })
    const result = service.query({ query: '单集' })
    expect(result.hits.some((hit) => hit.kind === 'episode')).toBe(true)
    expect(result.counts.transcript).toBe(0)
  })
})
