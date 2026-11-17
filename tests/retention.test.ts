import { describe, expect, it } from 'vitest'
import { retentionFromSettings, selectRetentionEvictions, type RetentionCandidate } from '../src/main/download/retention'

function candidate(episodeId: string, podcastId: string, patch: Partial<RetentionCandidate> = {}): RetentionCandidate {
  return {
    episodeId,
    podcastId,
    pubDate: 0,
    downloadedBytes: 100 * 1024 * 1024,
    lastPlayedAt: 0,
    ...patch
  }
}

describe('selectRetentionEvictions（REQ-05-006）', () => {
  it('不启用任何策略时不删除', () => {
    const result = selectRetentionEvictions({
      candidates: [candidate('a', 'p1'), candidate('b', 'p1')],
      keepLatestPerPodcast: 0,
      maxTotalBytes: 0
    })
    expect(result).toEqual([])
  })

  it('每节目保留最近 N 集：按发布时间倒序保留，跨节目互不影响', () => {
    const result = selectRetentionEvictions({
      candidates: [
        candidate('p1_new', 'p1', { pubDate: 300 }),
        candidate('p1_mid', 'p1', { pubDate: 200 }),
        candidate('p1_old', 'p1', { pubDate: 100 }),
        candidate('p2_only', 'p2', { pubDate: 50 })
      ],
      keepLatestPerPodcast: 2,
      maxTotalBytes: 0
    })
    expect(result).toEqual(['p1_old'])
  })

  it('总空间上限：超限时优先删最久没听的、其次最旧的', () => {
    const result = selectRetentionEvictions({
      candidates: [
        candidate('never', 'p1', { pubDate: 300, lastPlayedAt: 0, downloadedBytes: 400 * 1024 * 1024 }),
        candidate('long_ago', 'p1', { pubDate: 200, lastPlayedAt: 1000, downloadedBytes: 400 * 1024 * 1024 }),
        candidate('recent', 'p2', { pubDate: 100, lastPlayedAt: 9000, downloadedBytes: 400 * 1024 * 1024 })
      ],
      keepLatestPerPodcast: 0,
      maxTotalBytes: 900 * 1024 * 1024
    })
    expect(result).toEqual(['never'])
  })

  it('两条策略叠加时结果去重', () => {
    const result = selectRetentionEvictions({
      candidates: [
        candidate('a', 'p1', { pubDate: 400, downloadedBytes: 300 * 1024 * 1024 }),
        candidate('b', 'p1', { pubDate: 300, downloadedBytes: 300 * 1024 * 1024 }),
        candidate('c', 'p1', { pubDate: 200, downloadedBytes: 300 * 1024 * 1024 })
      ],
      keepLatestPerPodcast: 2,
      maxTotalBytes: 500 * 1024 * 1024
    })
    expect(new Set(result)).toEqual(new Set(['b', 'c']) as unknown as Set<string>)
    expect(new Set(result).size).toBe(result.length)
  })

  it('受保护的单集不会被删除', () => {
    const result = selectRetentionEvictions({
      candidates: [
        candidate('playing', 'p1', { pubDate: 300, lastPlayedAt: 0 }),
        candidate('old', 'p1', { pubDate: 100, lastPlayedAt: 0 })
      ],
      protectedIds: ['playing'],
      keepLatestPerPodcast: 1,
      maxTotalBytes: 0
    })
    expect(result).toEqual([])
  })
})

describe('retentionFromSettings', () => {
  it('MB 转字节，0/负数视为不限制', () => {
    expect(retentionFromSettings({ keepLatestDownloads: 5, maxDownloadStorageMB: 2 })).toEqual({
      keepLatestPerPodcast: 5,
      maxTotalBytes: 2 * 1024 * 1024
    })
    expect(retentionFromSettings({ keepLatestDownloads: -3, maxDownloadStorageMB: 0 })).toEqual({
      keepLatestPerPodcast: 0,
      maxTotalBytes: 0
    })
  })
})
