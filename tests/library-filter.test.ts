import { describe, expect, it } from 'vitest'
import type { Episode, Podcast } from '@shared/contracts'
import { filterPodcastsByCapability, podcastCapabilities, podcastMatchesCapability } from '../src/shared/library-filter'

function podcast(id: string, flags: { chapters: boolean; transcripts: boolean; funding: boolean }): Podcast {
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
    podcasting2: flags,
    fetchIntervalMin: 0,
    autoDownload: false,
    autoDownloadLimit: 1,
    lastError: null,
    failureCount: 0,
    episodeCount: 0
  }
}

function episode(id: string, podcastId: string, patch: Partial<Episode> = {}): Episode {
  return {
    id,
    podcastId,
    title: `单集 ${id}`,
    description: '',
    pubDate: 1,
    durationSec: 100,
    audioUrl: 'https://example.com/a.mp3',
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

describe('Podcasting 2.0 能力过滤（REQ-01-010）', () => {
  const plain = podcast('plain', { chapters: false, transcripts: false, funding: false })
  const rich = podcast('rich', { chapters: true, transcripts: true, funding: true })

  it('节目级标记直接生效', () => {
    expect(podcastCapabilities(rich, [])).toEqual({ chapters: true, transcripts: true, funding: true })
    expect(podcastCapabilities(plain, [])).toEqual({ chapters: false, transcripts: false, funding: false })
  })

  it('仅有单集章节/字幕时也视为具备该能力', () => {
    const episodes = [
      episode('e1', 'plain', { chaptersUrl: 'https://example.com/c.json' }),
      episode('e2', 'plain', { transcriptUrl: 'https://example.com/t.vtt' })
    ]
    const caps = podcastCapabilities(plain, episodes)
    expect(caps.chapters).toBe(true)
    expect(caps.transcripts).toBe(true)
    // funding 没有单集级来源
    expect(caps.funding).toBe(false)
  })

  it('其他节目的单集不会误计入', () => {
    const episodes = [episode('e', 'other', { chaptersUrl: 'https://example.com/c.json' })]
    expect(podcastCapabilities(plain, episodes).chapters).toBe(false)
  })

  it('过滤：all 放行全部，单能力只保留具备者', () => {
    const list = [plain, rich]
    const episodes = [episode('e1', 'plain', { chaptersUrl: 'https://example.com/c.json' })]
    expect(filterPodcastsByCapability(list, episodes, 'all')).toHaveLength(2)
    expect(filterPodcastsByCapability(list, episodes, 'chapters').map((item) => item.id)).toEqual(['plain', 'rich'])
    expect(filterPodcastsByCapability(list, episodes, 'transcripts').map((item) => item.id)).toEqual(['rich'])
    expect(filterPodcastsByCapability(list, episodes, 'funding').map((item) => item.id)).toEqual(['rich'])
  })

  it('标记字段缺失/非法时按不具备处理，不抛错', () => {
    const broken = podcast('broken', { chapters: false, transcripts: false, funding: false })
    // 模拟旧数据/异常数据：podcasting2 缺失
    const malformed = { ...broken, podcasting2: undefined } as unknown as Podcast
    expect(podcastMatchesCapability(malformed, [], 'chapters')).toBe(false)
    expect(podcastCapabilities(malformed, [])).toEqual({ chapters: false, transcripts: false, funding: false })
  })
})
