import { describe, expect, it } from 'vitest'
import { episodeIdFor, normalizeUrl, podcastIdForFeed } from '../src/main/lib/id'

describe('normalizeUrl', () => {
  it('统一协议与主机大小写、去片段与末尾斜杠', () => {
    expect(normalizeUrl('HTTPS://Example.COM/feed/')).toBe('https://example.com/feed')
    expect(normalizeUrl('https://example.com/#fragment')).toBe('https://example.com/')
  })

  it('保留查询参数（很多 feed 靠参数区分）', () => {
    expect(normalizeUrl('https://example.com/rss?id=42')).toBe('https://example.com/rss?id=42')
  })

  it('非法输入原样返回', () => {
    expect(normalizeUrl('not a url')).toBe('not a url')
  })
})

describe('稳定 ID', () => {
  it('同一 feed 的 ID 与大小写/末尾斜杠无关', () => {
    const a = podcastIdForFeed('https://Example.com/feed/')
    const b = podcastIdForFeed('https://example.com/feed')
    expect(a).toBe(b)
    expect(a).toMatch(/^pod_[0-9a-z]{16}$/)
  })

  it('不同 feed 得到不同 ID', () => {
    expect(podcastIdForFeed('https://a.com/feed')).not.toBe(podcastIdForFeed('https://b.com/feed'))
  })

  it('单集优先使用 guid，相同 guid 稳定', () => {
    const one = episodeIdFor({ podcastId: 'pod_x', guid: 'abc', audioUrl: 'https://a/1.mp3', title: 't' })
    const two = episodeIdFor({ podcastId: 'pod_x', guid: 'abc', audioUrl: 'https://a/2.mp3', title: 't2' })
    expect(one).toBe(two)
    expect(one).toMatch(/^ep_[0-9a-z]{16}$/)
  })

  it('缺少 guid 时回退 audioUrl，再回退标题+时间', () => {
    const byAudio = episodeIdFor({ podcastId: 'pod_x', audioUrl: 'https://a/1.mp3' })
    const byAudioAgain = episodeIdFor({ podcastId: 'pod_x', audioUrl: 'https://a/1.mp3' })
    expect(byAudio).toBe(byAudioAgain)
    const byTitle = episodeIdFor({ podcastId: 'pod_x', title: 'hello', pubDate: 100 })
    expect(byTitle).toMatch(/^ep_/)
    expect(byTitle).not.toBe(byAudio)
  })

  it('同一 guid 在不同节目下不会撞车', () => {
    const a = episodeIdFor({ podcastId: 'pod_a', guid: 'same' })
    const b = episodeIdFor({ podcastId: 'pod_b', guid: 'same' })
    expect(a).not.toBe(b)
  })
})
