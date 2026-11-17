import { describe, expect, it } from 'vitest'
import type { Episode, Podcast } from '@shared/contracts'
import {
  buildMediaSessionMetadata,
  mediaSessionPlaybackState
} from '../src/shared/media-session'

function podcast(id: string, title: string, imageUrl = 'https://example.com/podcast.jpg'): Podcast {
  return {
    id,
    title,
    author: '',
    description: '',
    imageUrl,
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
    episodeCount: 1
  }
}

function episode(id: string, podcastId: string, imageUrl = ''): Episode {
  return {
    id,
    podcastId,
    title: `单集 ${id}`,
    description: '',
    pubDate: 1,
    durationSec: 1800,
    audioUrl: 'https://example.com/a.mp3',
    fileSize: 0,
    imageUrl,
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

describe('系统媒体控制元数据（REQ-03-014）', () => {
  it('标题/作者/专辑/封面来自当前单集与节目', () => {
    const metadata = buildMediaSessionMetadata({
      episode: episode('ep1', 'p1', 'https://example.com/ep.jpg'),
      podcasts: [podcast('p1', '科技早知道')],
      appName: '拾音'
    })
    expect(metadata).toEqual({
      title: '单集 ep1',
      artist: '科技早知道',
      album: '拾音',
      artwork: [{ src: 'https://example.com/ep.jpg', sizes: '600x600' }]
    })
  })

  it('单集无封面时回退节目封面；都没有时 artwork 为空数组', () => {
    const fromPodcast = buildMediaSessionMetadata({
      episode: episode('ep1', 'p1'),
      podcasts: [podcast('p1', '科技早知道')],
      appName: '拾音'
    })
    expect(fromPodcast?.artwork[0].src).toBe('https://example.com/podcast.jpg')

    const empty = buildMediaSessionMetadata({
      episode: episode('ep2', 'p_missing'),
      podcasts: [],
      appName: '拾音'
    })
    expect(empty).toEqual({ title: '单集 ep2', artist: '', album: '拾音', artwork: [] })
  })

  it('无当前单集时返回 null（清空系统媒体面板）', () => {
    expect(buildMediaSessionMetadata({ episode: null, podcasts: [], appName: '拾音' })).toBeNull()
  })

  it('播放状态映射：none / playing / paused', () => {
    expect(mediaSessionPlaybackState({ episodeId: null, playing: false })).toBe('none')
    expect(mediaSessionPlaybackState({ episodeId: 'ep1', playing: true })).toBe('playing')
    expect(mediaSessionPlaybackState({ episodeId: 'ep1', playing: false })).toBe('paused')
  })
})
