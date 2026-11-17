import { describe, expect, it } from 'vitest'
import type { Episode, HistoryEntry, Podcast } from '@shared/contracts'
import { PROGRESS_EXPORT_FORMAT, PROGRESS_EXPORT_VERSION, buildProgressExport } from '../src/shared/progress-export'

function podcast(id: string, title = `节目 ${id}`): Podcast {
  return {
    id,
    title,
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
    episodeCount: 1
  }
}

function episode(id: string, podcastId: string, progress: Episode['progress'], patch: Partial<Episode> = {}): Episode {
  return {
    id,
    podcastId,
    title: `单集 ${id}`,
    description: '',
    pubDate: 1,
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
    guid: `guid-${id}`,
    progress,
    starred: false,
    archived: false,
    download: { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null },
    ...patch
  }
}

const history: HistoryEntry[] = [
  { id: 'h1', episodeId: 'ep1', podcastId: 'p1', startedAt: 500, listenedSec: 600 },
  { id: 'h2', episodeId: 'ep2', podcastId: 'p1', startedAt: 900, listenedSec: 120 },
  { id: 'h3', episodeId: 'ep_missing_ep', podcastId: 'p1', startedAt: 100, listenedSec: 30 }
]

describe('进度 JSON 导出（REQ-12-003 / D-055）', () => {
  it('只导出有进度的单集，带格式/版本/计数与百分比', () => {
    const file = buildProgressExport({
      podcasts: [podcast('p1', '科技早知道')],
      episodes: [
        episode('ep1', 'p1', { positionSec: 900, durationSec: 1800, completed: false, lastPlayedAt: 500, playCount: 1 }, { starred: true }),
        episode('ep2', 'p1', { positionSec: 1800, durationSec: 1800, completed: true, lastPlayedAt: 900, playCount: 2 }, { archived: true }),
        episode('ep3', 'p1', null)
      ],
      history,
      appVersion: '0.2.0',
      exportedAt: '2026-11-18T00:00:00.000Z'
    })
    expect(file.format).toBe(PROGRESS_EXPORT_FORMAT)
    expect(file.version).toBe(PROGRESS_EXPORT_VERSION)
    expect(file.episodes).toHaveLength(2)
    expect(file.episodes.map((item) => item.episodeId)).toEqual(['ep2', 'ep1'])
    expect(file.episodes[0]).toMatchObject({ completed: true, archived: true, percent: 100, playCount: 2 })
    expect(file.episodes[1]).toMatchObject({ percent: 50, starred: true, podcastTitle: '科技早知道' })
    expect(file.history).toHaveLength(2)
    expect(file.counts).toEqual({ podcastCount: 1, episodeCount: 2, historyCount: 2, skipped: 0 })
  })

  it('按节目范围导出并忽略其它节目的进度', () => {
    const file = buildProgressExport({
      podcasts: [podcast('p1'), podcast('p2')],
      episodes: [
        episode('ep1', 'p1', { positionSec: 100, durationSec: 1000, completed: false, lastPlayedAt: 1, playCount: 1 }),
        episode('ep2', 'p2', { positionSec: 100, durationSec: 1000, completed: false, lastPlayedAt: 1, playCount: 1 })
      ],
      history,
      appVersion: '0.2.0',
      exportedAt: 'x',
      podcastId: 'p2'
    })
    expect(file.scope.podcastId).toBe('p2')
    expect(file.podcasts.map((item) => item.id)).toEqual(['p2'])
    expect(file.episodes.map((item) => item.episodeId)).toEqual(['ep2'])
    expect(file.history.map((item) => item.episodeId)).toEqual(['ep2'])
  })

  it('来源节目不可用时保留可识别信息并计入 skipped（异常 D）', () => {
    const file = buildProgressExport({
      podcasts: [podcast('p1')],
      episodes: [
        episode('ep_ok', 'p1', { positionSec: 10, durationSec: 100, completed: false, lastPlayedAt: 2, playCount: 1 }),
        episode('ep_orphan', 'p_deleted', { positionSec: 20, durationSec: 100, completed: false, lastPlayedAt: 1, playCount: 1 })
      ],
      history: [],
      appVersion: '0.2.0',
      exportedAt: 'x'
    })
    expect(file.episodes).toHaveLength(2)
    expect(file.episodes.find((item) => item.episodeId === 'ep_orphan')?.podcastTitle).toBeNull()
    expect(file.skipped).toEqual([{ episodeId: 'ep_orphan', reason: '来源节目已不可用' }])
    expect(file.counts.skipped).toBe(1)
  })

  it('特殊字符（引号/换行/emoji）可被 JSON 序列化并解析回原值', () => {
    const title = '他说："你好"\n🎧 #专题'
    const file = buildProgressExport({
      podcasts: [podcast('p1', title)],
      episodes: [episode('ep1', 'p1', { positionSec: 1, durationSec: 2, completed: false, lastPlayedAt: 1, playCount: 1 }, { title })],
      history: [],
      appVersion: '0.2.0',
      exportedAt: 'x'
    })
    const parsed = JSON.parse(JSON.stringify(file)) as typeof file
    expect(parsed.podcasts[0].title).toBe(title)
    expect(parsed.episodes[0].episodeTitle).toBe(title)
  })

  it('没有进度时输出空集合（不生成伪数据）', () => {
    const file = buildProgressExport({
      podcasts: [podcast('p1')],
      episodes: [episode('ep1', 'p1', null)],
      history,
      appVersion: '0.2.0',
      exportedAt: 'x'
    })
    expect(file.episodes).toEqual([])
    expect(file.history).toEqual([])
    expect(file.counts).toEqual({ podcastCount: 1, episodeCount: 0, historyCount: 0, skipped: 0 })
  })
})
