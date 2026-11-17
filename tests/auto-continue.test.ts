import { describe, expect, it } from 'vitest'
import type { Episode } from '@shared/contracts'
import { findAutoContinueEpisode } from '../src/shared/auto-continue'

function episode(id: string, podcastId: string, pubDate: number, patch: Partial<Episode> = {}): Episode {
  return {
    id,
    podcastId,
    title: `单集 ${id}`,
    description: '',
    pubDate,
    durationSec: 1800,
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

const EPISODES = [
  episode('ep_new', 'p1', 500),
  episode('ep_cur', 'p1', 400),
  episode('ep_old', 'p1', 300),
  episode('ep_old2', 'p1', 200),
  episode('other', 'p2', 350)
]

describe('智能续播选择（REQ-03-007）', () => {
  it('选择同节目发布时间更近的上一集（不循环、不跨节目）', () => {
    expect(findAutoContinueEpisode(EPISODES, 'ep_cur')?.id).toBe('ep_old')
    expect(findAutoContinueEpisode(EPISODES, 'ep_old')?.id).toBe('ep_old2')
    // 最新一集的下一集是 ep_cur（更旧）
    expect(findAutoContinueEpisode(EPISODES, 'ep_new')?.id).toBe('ep_cur')
    // 最旧一集不向新回绕
    expect(findAutoContinueEpisode(EPISODES, 'ep_old2')).toBeNull()
  })

  it('跳过已听完/已归档的候选', () => {
    const episodes = [
      ...EPISODES,
      episode('ep_done', 'p1', 380, {
        progress: { positionSec: 1800, durationSec: 1800, completed: true, lastPlayedAt: 1, playCount: 1 }
      }),
      episode('ep_archived', 'p1', 360, { archived: true })
    ]
    // 380/360 均不可用 → 选 300
    expect(findAutoContinueEpisode(episodes, 'ep_cur')?.id).toBe('ep_old')
  })

  it('排序不受输入顺序影响：始终取 pubDate 最接近的较旧一集', () => {
    const shuffled = [EPISODES[3], EPISODES[0], EPISODES[2], EPISODES[1], EPISODES[4]]
    expect(findAutoContinueEpisode(shuffled, 'ep_cur')?.id).toBe('ep_old')
  })

  it('没有候选/未知当前集时返回 null（调用方停止播放）', () => {
    expect(findAutoContinueEpisode([], 'ep_cur')).toBeNull()
    expect(findAutoContinueEpisode(EPISODES, 'missing')).toBeNull()
    expect(findAutoContinueEpisode([episode('only', 'p1', 100)], 'only')).toBeNull()
  })

  it('同 pubDate 的其它单集不作为候选（避免歧义/重复）', () => {
    const sameTime = [episode('ep_cur', 'p1', 400), episode('ep_same', 'p1', 400)]
    expect(findAutoContinueEpisode(sameTime, 'ep_cur')).toBeNull()
  })
})
