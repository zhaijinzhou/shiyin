import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { LibraryStore, sanitizePlaylistRules } from '../src/main/store/library-store'
import { SCHEMA_VERSION, defaultPlaylistRules } from '@shared/contracts'

const tempDirs: string[] = []

function makeStore(): LibraryStore {
  const dir = mkdtempSync(join(tmpdir(), 'shiyin-playlist-'))
  tempDirs.push(dir)
  const store = new LibraryStore({ dataDir: dir, downloadDir: join(dir, 'dl'), appVersion: '0.1.0', now: () => 1_700_000_000_000 })
  store.load()
  return store
}

afterEach(() => {
  tempDirs.length = 0
})

describe('智能播放列表（REQ-02-010）', () => {
  it('创建播放列表并按 sortIndex 排序', () => {
    const store = makeStore()
    const first = store.createPlaylist({ name: '  通勤  ', rules: defaultPlaylistRules() })
    const second = store.createPlaylist({ name: '睡前', rules: { ...defaultPlaylistRules(), maxDurationSec: 1800 } })
    expect(first.name).toBe('通勤')
    expect(first.rules).toMatchObject({ maxDurationSec: null, sortBy: 'published' })
    expect(second.sortIndex).toBeGreaterThan(first.sortIndex)
    expect(store.snapshot().playlists.map((playlist) => playlist.name)).toEqual(['通勤', '睡前'])
  })

  it('更新名称与规则、删除播放列表', () => {
    const store = makeStore()
    const playlist = store.createPlaylist({ name: 'AI 精选', rules: defaultPlaylistRules() })
    store.updatePlaylist(playlist.id, {
      name: 'AI Daily',
      rules: { ...defaultPlaylistRules(), unplayedOnly: true, tags: ['AI'], limit: 10 }
    })
    expect(store.getPlaylist(playlist.id)?.name).toBe('AI Daily')
    expect(store.getPlaylist(playlist.id)?.rules).toMatchObject({ unplayedOnly: true, tags: ['AI'], limit: 10 })
    store.removePlaylist(playlist.id)
    expect(store.getPlaylist(playlist.id)).toBeUndefined()
    expect(store.snapshot().playlists).toHaveLength(0)
  })

  it('空名称被拒绝', () => {
    const store = makeStore()
    expect(() => store.createPlaylist({ name: '   ', rules: defaultPlaylistRules() })).toThrow()
    expect(store.getPlaylists()).toHaveLength(0)
  })

  it('规则归一化：数值夹紧、枚举白名单、数组去重、互斥修正', () => {
    const rules = sanitizePlaylistRules({
      unplayedOnly: true,
      completedOnly: true,
      starredOnly: false,
      minDurationSec: -5,
      maxDurationSec: 999999,
      publishedWithinDays: 99999,
      folderIds: ['fld_a', 'fld_a', '  ', 'fld_b'],
      tags: ['AI', 'ai', 'AI'],
      podcastIds: ['p1', 'p1'],
      limit: 9999,
      sortBy: 'unknown' as never,
      sortDesc: true
    })
    expect(rules.unplayedOnly).toBe(true)
    expect(rules.completedOnly).toBe(false)
    expect(rules.minDurationSec).toBe(0)
    expect(rules.maxDurationSec).toBe(24 * 60 * 60)
    expect(rules.publishedWithinDays).toBe(3650)
    expect(rules.folderIds).toEqual(['fld_a', 'fld_b'])
    // 标签保留原始大小写但按值去重（'AI' 与 'ai' 视为不同字符串，由求值阶段做大小写不敏感匹配）
    expect(rules.tags).toEqual(['AI', 'ai'])
    expect(rules.podcastIds).toEqual(['p1'])
    expect(rules.limit).toBe(500)
    expect(rules.sortBy).toBe('published')
  })
})

describe('schema v2 → v3 迁移（ADR-012）', () => {
  it('旧库没有 playlists 时迁移为空列表并落盘', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shiyin-playlist-mig-'))
    tempDirs.push(dir)
    const libraryFile = join(dir, 'library.json')
    writeFileSync(
      libraryFile,
      JSON.stringify({
        schemaVersion: 2,
        podcasts: [],
        episodes: [],
        folders: [],
        queue: [],
        history: [],
        settings: {}
      }),
      'utf8'
    )
    const store = new LibraryStore({ dataDir: dir, downloadDir: join(dir, 'dl'), appVersion: '0.1.0', now: () => 4 })
    store.load()
    expect(store.snapshot().schemaVersion).toBe(SCHEMA_VERSION)
    expect(store.snapshot().schemaVersion).toBe(4)
    expect(store.snapshot().playlists).toEqual([])
  })
})

describe('手动播放列表（REQ-02-011）', () => {
  it('创建手动列表、追加单集去重并忽略不存在的单集', () => {
    const store = makeStore()
    store.addPodcast({
      id: 'p1',
      title: '节目',
      author: '',
      description: '',
      imageUrl: '',
      feedUrl: 'https://example.com/p1.xml',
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
    })
    store.mergeEpisodes('p1', [
      {
        id: 'e1',
        podcastId: 'p1',
        title: '一',
        description: '',
        pubDate: 1,
        durationSec: 60,
        audioUrl: 'https://example.com/e1.mp3',
        fileSize: 0,
        imageUrl: '',
        episodeNumber: null,
        seasonNumber: null,
        link: '',
        chaptersUrl: '',
        transcriptUrl: '',
        explicit: false,
        guid: 'e1',
        progress: null,
        starred: false,
        archived: false,
        download: { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null }
      },
      {
        id: 'e2',
        podcastId: 'p1',
        title: '二',
        description: '',
        pubDate: 2,
        durationSec: 120,
        audioUrl: 'https://example.com/e2.mp3',
        fileSize: 0,
        imageUrl: '',
        episodeNumber: null,
        seasonNumber: null,
        link: '',
        chaptersUrl: '',
        transcriptUrl: '',
        explicit: false,
        guid: 'e2',
        progress: null,
        starred: false,
        archived: false,
        download: { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null }
      }
    ])
    const manual = store.createPlaylist({ name: '稍后听', kind: 'manual' })
    expect(manual.kind).toBe('manual')
    expect(manual.rules).toBeNull()
    expect(store.addEpisodesToPlaylist(manual.id, ['e1', 'e2', 'e1', 'missing'])).toBe(2)
    expect(store.getPlaylist(manual.id)?.episodeIds).toEqual(['e1', 'e2'])
  })

  it('手动列表支持重排与移出', () => {
    const store = makeStore()
    const manual = store.createPlaylist({ name: '顺序', kind: 'manual', episodeIds: ['a', 'b', 'c'] })
    store.reorderPlaylistEpisodes(manual.id, ['c', 'a', 'b'])
    expect(store.getPlaylist(manual.id)?.episodeIds).toEqual(['c', 'a', 'b'])
    store.removeEpisodeFromPlaylist(manual.id, 'a')
    expect(store.getPlaylist(manual.id)?.episodeIds).toEqual(['c', 'b'])
    // 智能播放列表不接受手动增删
    const smart = store.createPlaylist({ name: '智能', rules: defaultPlaylistRules() })
    expect(store.addEpisodesToPlaylist(smart.id, ['a'])).toBe(0)
  })
})

describe('schema v3 → v4 迁移（ADR-013）', () => {
  it('旧的智能播放列表迁移为 kind=smart 且 episodeIds 为空', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shiyin-playlist-v4-'))
    tempDirs.push(dir)
    const libraryFile = join(dir, 'library.json')
    writeFileSync(
      libraryFile,
      JSON.stringify({
        schemaVersion: 3,
        podcasts: [],
        episodes: [],
        folders: [],
        playlists: [
          {
            id: 'pl_old',
            name: '旧智能列表',
            rules: { unplayedOnly: true },
            createdAt: 1,
            sortIndex: 1
          }
        ],
        queue: [],
        history: [],
        settings: {}
      }),
      'utf8'
    )
    const store = new LibraryStore({ dataDir: dir, downloadDir: join(dir, 'dl'), appVersion: '0.1.0', now: () => 5 })
    store.load()
    const playlist = store.getPlaylist('pl_old')
    expect(store.snapshot().schemaVersion).toBe(4)
    expect(playlist?.kind).toBe('smart')
    expect(playlist?.episodeIds).toEqual([])
    expect(playlist?.rules).toMatchObject({ unplayedOnly: true })
  })
})
