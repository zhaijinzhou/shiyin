import { describe, expect, it } from 'vitest'
import type { Episode, Podcast } from '@shared/contracts'
import {
  buildMediaSessionMetadata,
  mediaSessionPlaybackState
} from '../src/shared/media-session'
import { isHlsUrl, normalizeXimalayaAudioUrl } from '../src/shared/media'
import { mediaHeaderProfiles } from '../src/main/lib/media-headers'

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

describe('喜马拉雅音频地址规范化', () => {
  it('优先使用 jt 参数中的 CDN 直链', () => {
    const raw =
      'https://jt.ximalaya.com//abc-aacv2-48K.m4a?channel=rss&track_id=1&jt=https://aod.cos.tx.xmcdn.com/storages/14d0/abc.m4a'
    expect(normalizeXimalayaAudioUrl(raw)).toBe('https://aod.cos.tx.xmcdn.com/storages/14d0/abc.m4a')
  })

  it('无 jt 时折叠重复斜杠', () => {
    const raw = 'https://jt.ximalaya.com//abc-aacv2-48K.m4a?channel=rss'
    expect(normalizeXimalayaAudioUrl(raw)).toBe('https://jt.ximalaya.com/abc-aacv2-48K.m4a?channel=rss')
  })

  it('非喜马拉雅地址保持不变', () => {
    const raw = 'https://example.com/a//b.m4a?x=1'
    expect(normalizeXimalayaAudioUrl(raw)).toBe(raw)
  })

  it('无效 URL 原样返回', () => {
    expect(normalizeXimalayaAudioUrl('not a url')).toBe('not a url')
  })
})

describe('喜马拉雅请求头优先级', () => {
  it('优先移动端 Safari，再 AppleCoreMedia', () => {
    const profiles = mediaHeaderProfiles(new URL('https://aod.cos.tx.xmcdn.com/storages/a.m4a'))
    expect(profiles[0].id).toBe('mobile-no-referer')
    expect(profiles[1].id).toBe('ios-no-reference')
  })

  it('非喜马拉雅地址保持浏览器优先', () => {
    const profiles = mediaHeaderProfiles(new URL('https://example.com/a.m4a'))
    expect(profiles[0].id).toBe('browser+referer+sec-fetch')
  })
})

describe('HLS 地址识别（仅用于明确提示，不在本期支持播放）', () => {
  it('识别 .m3u8 路径（含查询参数）', () => {
    expect(isHlsUrl('https://example.com/live/index.m3u8?token=1')).toBe(true)
    expect(isHlsUrl('https://example.com/live/index.M3U8')).toBe(true)
  })

  it('识别 type/format=m3u8', () => {
    expect(isHlsUrl('https://example.com/stream?format=m3u8')).toBe(true)
    expect(isHlsUrl('https://example.com/stream?type=m3u8&x=1')).toBe(true)
  })

  it('普通音频地址不误判', () => {
    expect(isHlsUrl('https://example.com/a.m4a')).toBe(false)
    expect(isHlsUrl('')).toBe(false)
  })
})
