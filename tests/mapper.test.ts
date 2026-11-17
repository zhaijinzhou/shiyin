import { describe, expect, it } from 'vitest'
import { toEpisode } from '../src/main/feed/mapper'
import { sanitizeSegment } from '../src/main/download/downloader'
import type { ParsedEpisode } from '../src/main/feed/rss'

const parsed: ParsedEpisode = {
  guid: 'abc-123',
  title: '测试单集',
  descriptionHtml: '<p>你好</p>',
  descriptionText: '你好',
  pubDate: 1000,
  durationSec: 1800,
  audioUrl: 'https://example.com/a.mp3',
  fileSize: 2048,
  mimeType: 'audio/mpeg',
  imageUrl: 'https://example.com/i.jpg',
  episodeNumber: 3,
  seasonNumber: 1,
  link: 'https://example.com/e',
  chaptersUrl: '',
  transcriptUrl: '',
  explicit: false
}

describe('toEpisode', () => {
  it('映射字段并初始化用户状态', () => {
    const episode = toEpisode('pod_1', parsed)
    expect(episode.id).toMatch(/^ep_/)
    expect(episode.podcastId).toBe('pod_1')
    expect(episode.title).toBe('测试单集')
    expect(episode.durationSec).toBe(1800)
    expect(episode.episodeNumber).toBe(3)
    expect(episode.progress).toBeNull()
    expect(episode.starred).toBe(false)
    expect(episode.download.state).toBe('none')
  })

  it('同一 feed 内容多次映射得到相同 ID', () => {
    expect(toEpisode('pod_1', parsed).id).toBe(toEpisode('pod_1', parsed).id)
  })

  it('缺少 pubDate 时使用 fallback', () => {
    const episode = toEpisode('pod_1', { ...parsed, pubDate: 0 }, 555)
    expect(episode.pubDate).toBe(555)
  })
})

describe('sanitizeSegment 文件名安全（REQ-05-008）', () => {
  it('移除 Windows 非法字符', () => {
    expect(sanitizeSegment('a/b\\c:d*e?f"g<h>i|j')).toBe('a b c d e f g h i j')
  })

  it('去掉控制字符与首尾空格/点', () => {
    expect(sanitizeSegment('\u0001hello\u0002  ')).toBe('hello')
    expect(sanitizeSegment('name...')).toBe('name')
  })

  it('保留中文与常规字符', () => {
    expect(sanitizeSegment('第 412 期｜Agent 时代')).toBe('第 412 期｜Agent 时代')
  })

  it('空输入返回空串（由调用方兜底 ID）', () => {
    expect(sanitizeSegment('   ')).toBe('')
  })
})
