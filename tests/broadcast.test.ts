import { describe, expect, it } from 'vitest'
import { buildPlayerBroadcast } from '../src/shared/broadcast'
import type { Episode, Podcast, Settings } from '@shared/contracts'

const settings = {
  theme: 'dark',
  locale: 'zh-CN',
  accent: '#6c8cff'
} as Pick<Settings, 'theme' | 'locale' | 'accent'>

const podcast = {
  id: 'pod_1',
  title: '科技早知道',
  imageUrl: 'https://example.com/podcast.jpg'
} as Podcast

const episode = {
  id: 'ep_1',
  podcastId: 'pod_1',
  title: '第 1 期',
  imageUrl: '',
  durationSec: 1800
} as Episode

const baseStatus = {
  episodeId: 'ep_1',
  playing: true,
  buffering: false,
  position: 120.5,
  duration: 1800,
  rate: 1.2,
  muted: false,
  error: null
}

describe('buildPlayerBroadcast（迷你播放器状态广播）', () => {
  it('正常单集：标题/节目名/封面回退/进度/倍速', () => {
    const broadcast = buildPlayerBroadcast({ episode, podcast, status: baseStatus, settings })
    expect(broadcast.hasEpisode).toBe(true)
    expect(broadcast.episodeId).toBe('ep_1')
    expect(broadcast.title).toBe('第 1 期')
    expect(broadcast.podcastTitle).toBe('科技早知道')
    // 单集没有封面时回退到节目封面
    expect(broadcast.imageUrl).toBe('https://example.com/podcast.jpg')
    expect(broadcast.position).toBe(120.5)
    expect(broadcast.duration).toBe(1800)
    expect(broadcast.rate).toBe(1.2)
    expect(broadcast.theme).toBe('dark')
  })

  it('无单集时给出空状态而不是抛错', () => {
    const broadcast = buildPlayerBroadcast({
      episode: null,
      podcast: null,
      status: { ...baseStatus, episodeId: null, playing: false, position: 0, duration: 0 },
      settings
    })
    expect(broadcast.hasEpisode).toBe(false)
    expect(broadcast.title).toBe('')
    expect(broadcast.imageUrl).toBe('')
  })

  it('非法数值被夹紧为 0 / 1，错误信息透传', () => {
    const broadcast = buildPlayerBroadcast({
      episode,
      podcast,
      status: { ...baseStatus, position: Number.NaN, duration: Number.NaN, rate: Number.NaN, error: '播放失败' },
      settings
    })
    expect(broadcast.position).toBe(0)
    expect(broadcast.duration).toBe(0)
    expect(broadcast.rate).toBe(1)
    expect(broadcast.error).toBe('播放失败')
  })

  it('单集自己的封面优先于节目封面', () => {
    const withImage = { ...episode, imageUrl: 'https://example.com/episode.jpg' }
    const broadcast = buildPlayerBroadcast({ episode: withImage, podcast, status: baseStatus, settings })
    expect(broadcast.imageUrl).toBe('https://example.com/episode.jpg')
  })
})
