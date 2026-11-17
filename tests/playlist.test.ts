import { describe, expect, it } from 'vitest'
import { defaultPlaylistRules, type Episode, type Folder, type PlaylistRules, type Podcast } from '@shared/contracts'
import { evaluateSmartPlaylist, expandFolderScope } from '../src/shared/playlist'

const NOW = new Date('2026-11-18T12:00:00Z').getTime()
const DAY = 24 * 60 * 60 * 1000

function podcast(id: string, patch: Partial<Podcast> = {}): Podcast {
  return {
    id,
    title: `节目 ${id}`,
    author: '',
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
    episodeCount: 0,
    ...patch
  }
}

function episode(id: string, podcastId: string, patch: Partial<Episode> = {}): Episode {
  return {
    id,
    podcastId,
    title: `单集 ${id}`,
    description: '',
    pubDate: NOW - DAY,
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
    download: { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null },
    ...patch
  }
}

const folders: Folder[] = [
  { id: 'fld_tech', name: '科技', parentId: null, sortIndex: 1, collapsed: false, createdAt: 1 },
  { id: 'fld_ai', name: 'AI', parentId: 'fld_tech', sortIndex: 1, collapsed: false, createdAt: 1 },
  { id: 'fld_life', name: '生活', parentId: null, sortIndex: 2, collapsed: false, createdAt: 1 }
]

const podcasts: Podcast[] = [
  podcast('p_tech', { folderId: 'fld_tech', tags: ['科技', 'AI'] }),
  podcast('p_ai', { folderId: 'fld_ai', tags: ['AI'] }),
  podcast('p_life', { folderId: 'fld_life', tags: ['生活'] }),
  podcast('p_loose')
]

const episodes: Episode[] = [
  episode('e1', 'p_tech', { pubDate: NOW - DAY, durationSec: 1200 }),
  episode('e2', 'p_tech', { pubDate: NOW - 10 * DAY, durationSec: 3000 }),
  episode('e3', 'p_ai', { pubDate: NOW - 2 * DAY, durationSec: 900, starred: true }),
  episode('e4', 'p_life', {
    pubDate: NOW - 3 * DAY,
    durationSec: 2400,
    progress: { positionSec: 2400, durationSec: 2400, completed: true, lastPlayedAt: NOW - 2 * DAY, playCount: 1 }
  }),
  episode('e5', 'p_loose', { pubDate: NOW - 5 * DAY, durationSec: 600 })
]

function rules(patch: Partial<PlaylistRules> = {}): PlaylistRules {
  return { ...defaultPlaylistRules(), ...patch }
}

const source = { episodes, podcasts, folders, now: NOW }

describe('evaluateSmartPlaylist（REQ-02-010）', () => {
  it('默认规则返回库内全部单集（不含孤儿单集）', () => {
    const orphan = episode('orphan', 'p_gone')
    const result = evaluateSmartPlaylist(rules(), { ...source, episodes: [...episodes, orphan] })
    expect(result.map((item) => item.id).sort()).toEqual(['e1', 'e2', 'e3', 'e4', 'e5'])
  })

  it('未听 / 已听 / 收藏', () => {
    expect(evaluateSmartPlaylist(rules({ unplayedOnly: true }), source).map((item) => item.id).sort()).toEqual([
      'e1',
      'e2',
      'e3',
      'e5'
    ])
    expect(evaluateSmartPlaylist(rules({ completedOnly: true }), source).map((item) => item.id)).toEqual(['e4'])
    expect(evaluateSmartPlaylist(rules({ starredOnly: true }), source).map((item) => item.id)).toEqual(['e3'])
  })

  it('时长上下限（未知时长不匹配）', () => {
    expect(evaluateSmartPlaylist(rules({ maxDurationSec: 1200 }), source).map((item) => item.id).sort()).toEqual([
      'e1',
      'e3',
      'e5'
    ])
    expect(evaluateSmartPlaylist(rules({ minDurationSec: 2000 }), source).map((item) => item.id).sort()).toEqual(['e2', 'e4'])
    const unknown = episode('e_unknown', 'p_tech', { durationSec: 0 })
    const result = evaluateSmartPlaylist(rules({ minDurationSec: 100 }), { ...source, episodes: [unknown] })
    expect(result).toHaveLength(0)
  })

  it('最近 N 天', () => {
    expect(evaluateSmartPlaylist(rules({ publishedWithinDays: 7 }), source).map((item) => item.id).sort()).toEqual([
      'e1',
      'e3',
      'e4',
      'e5'
    ])
  })

  it('分组条件包含子分组', () => {
    const result = evaluateSmartPlaylist(rules({ folderIds: ['fld_tech'] }), source)
    expect(result.map((item) => item.id).sort()).toEqual(['e1', 'e2', 'e3'])
    expect(expandFolderScope(['fld_tech'], folders)).toEqual(new Set(['fld_tech', 'fld_ai']))
    expect(expandFolderScope([], folders)).toBeNull()
  })

  it('标签大小写不敏感，命中任一即可', () => {
    expect(evaluateSmartPlaylist(rules({ tags: ['ai'] }), source).map((item) => item.id).sort()).toEqual(['e1', 'e2', 'e3'])
    expect(evaluateSmartPlaylist(rules({ tags: ['科技'] }), source).map((item) => item.id).sort()).toEqual(['e1', 'e2'])
  })

  it('条件按 AND 组合', () => {
    const result = evaluateSmartPlaylist(
      rules({ unplayedOnly: true, maxDurationSec: 1500, publishedWithinDays: 7, tags: ['AI'] }),
      source
    )
    expect(result.map((item) => item.id).sort()).toEqual(['e1', 'e3'])
  })

  it('排序与 limit', () => {
    expect(evaluateSmartPlaylist(rules({ sortBy: 'published', sortDesc: false }), source).map((item) => item.id)).toEqual([
      'e2',
      'e5',
      'e4',
      'e3',
      'e1'
    ])
    expect(evaluateSmartPlaylist(rules({ sortBy: 'duration', sortDesc: true }), source).map((item) => item.id)[0]).toBe('e2')
    expect(evaluateSmartPlaylist(rules({ sortBy: 'lastPlayed', sortDesc: true }), source).map((item) => item.id)[0]).toBe('e4')
    expect(evaluateSmartPlaylist(rules({ limit: 2 }), source)).toHaveLength(2)
  })

  it('未听与已听同时为 true 时结果为空（互斥语义）', () => {
    const result = evaluateSmartPlaylist(rules({ unplayedOnly: true, completedOnly: true }), source)
    expect(result).toHaveLength(0)
  })
})
