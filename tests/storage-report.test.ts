import { describe, expect, it } from 'vitest'
import type { Episode, Podcast } from '@shared/contracts'
import { buildStorageReport, deleteStorageFiles, resolveStoredPath } from '../src/main/download/storage'

function podcast(id: string, title: string): Podcast {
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

function episode(
  id: string,
  podcastId: string,
  filePath: string | null,
  bytes: number,
  patch: Partial<Episode> = {}
): Episode {
  return {
    id,
    podcastId,
    title: `单集 ${id}`,
    description: '',
    pubDate: 1000,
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
    download: {
      state: filePath ? 'done' : 'none',
      filePath,
      bytes,
      totalBytes: bytes,
      error: null
    },
    ...patch
  }
}

const DOWNLOAD_DIR = 'C:\\Users\\me\\Downloads\\拾音'

describe('存储用量明细（REQ-05-007）', () => {
  it('按节目分组，文件大小之和与总量一致；缺失文件单独计数', () => {
    const episodes = [
      episode('ep1', 'p1', 'C:\\Users\\me\\Downloads\\拾音\\a.mp3', 1000, { progress: { positionSec: 10, durationSec: 100, completed: false, lastPlayedAt: 5000, playCount: 1 } }),
      episode('ep2', 'p1', 'C:\\Users\\me\\Downloads\\拾音\\b.mp3', 2000),
      episode('ep3', 'p2', 'C:\\Users\\me\\Downloads\\拾音\\c.mp3', 3000),
      episode('ep4', 'p2', 'C:\\Users\\me\\Downloads\\拾音\\missing.mp3', 4000),
      episode('ep5', 'p2', null, 0)
    ]
    const stats = new Map([
      ['C:\\Users\\me\\Downloads\\拾音\\a.mp3', { exists: true, size: 1000 }],
      ['C:\\Users\\me\\Downloads\\拾音\\b.mp3', { exists: true, size: 2000 }],
      ['C:\\Users\\me\\Downloads\\拾音\\c.mp3', { exists: true, size: 3000 }],
      ['C:\\Users\\me\\Downloads\\拾音\\missing.mp3', { exists: false, size: 0 }]
    ])
    const report = buildStorageReport({
      episodes,
      podcasts: [podcast('p1', '节目一'), podcast('p2', '节目二')],
      downloadDir: DOWNLOAD_DIR,
      dirAccessible: true,
      stats,
      dirFiles: []
    })
    expect(report.totals).toMatchObject({ records: 4, files: 3, bytes: 6000, missing: 1, missingBytes: 4000 })
    expect(report.groups.map((group) => [group.title, group.count, group.bytes])).toEqual([
      ['节目二', 2, 3000],
      ['节目一', 2, 3000]
    ])
    const sum = report.groups.reduce((total, group) => total + group.bytes, 0)
    expect(sum).toBe(report.totals.bytes)
    // 最后使用时间排序：ep1 有播放时间
    const groupOne = report.groups.find((group) => group.podcastId === 'p1')
    expect(groupOne?.entries[0].episodeId).toBe('ep1')
  })

  it('扫描孤儿文件：未被记录引用的音频计入，.part/非音频忽略', () => {
    const report = buildStorageReport({
      episodes: [episode('ep1', 'p1', 'a.mp3', 1000)],
      podcasts: [podcast('p1', '节目一')],
      downloadDir: DOWNLOAD_DIR,
      dirAccessible: true,
      stats: new Map([[`${DOWNLOAD_DIR}\\a.mp3`, { exists: true, size: 1000 }]]),
      dirFiles: [
        { name: 'a.mp3', size: 1000 },
        { name: 'orphan.mp3', size: 500 },
        { name: 'orphan2.m4a', size: 700 },
        { name: 'active.mp3.part', size: 999 },
        { name: 'cover.png', size: 100 }
      ]
    })
    expect(report.orphans.map((orphan) => orphan.fileName)).toEqual(['orphan2.m4a', 'orphan.mp3'])
    expect(report.totals).toMatchObject({ orphanFiles: 2, orphanBytes: 1200 })
  })

  it('下载目录不可访问：不统计文件、标记 dirAccessible=false（异常 B）', () => {
    const report = buildStorageReport({
      episodes: [episode('ep1', 'p1', 'C:\\Users\\me\\Downloads\\拾音\\a.mp3', 1000)],
      podcasts: [podcast('p1', '节目一')],
      downloadDir: DOWNLOAD_DIR,
      dirAccessible: false,
      stats: new Map(),
      dirFiles: []
    })
    expect(report.dirAccessible).toBe(false)
    expect(report.totals.files).toBe(0)
    expect(report.totals.missing).toBe(1)
    expect(report.orphans).toEqual([])
  })

  it('相对路径按下载目录解析', () => {
    expect(resolveStoredPath('a.mp3', DOWNLOAD_DIR)).toBe(`${DOWNLOAD_DIR}\\a.mp3`)
    expect(resolveStoredPath('C:\\other\\a.mp3', DOWNLOAD_DIR)).toBe('C:\\other\\a.mp3')
    expect(resolveStoredPath('', DOWNLOAD_DIR)).toBe('')
  })
})

describe('按文件清理（REQ-05-007 AC-2）', () => {
  it('逐项删除：成功清理记录；被占用项保留记录并报告失败', () => {
    const episodes = [
      episode('ep1', 'p1', 'C:\\Users\\me\\Downloads\\拾音\\a.mp3', 1000),
      episode('ep2', 'p1', 'C:\\Users\\me\\Downloads\\拾音\\b.mp3', 2000)
    ]
    const cleared: string[] = []
    const result = deleteStorageFiles({
      episodes,
      downloadDir: DOWNLOAD_DIR,
      unlink: (path) => {
        if (path.endsWith('b.mp3')) {
          const error = new Error('EBUSY: resource busy or locked') as NodeJS.ErrnoException
          error.code = 'EBUSY'
          throw error
        }
      },
      clearRecord: (episodeId) => cleared.push(episodeId)
    })
    expect(result.deleted.map((entry) => entry.episodeId)).toEqual(['ep1'])
    expect(result.failed).toHaveLength(1)
    expect(result.failed[0]).toMatchObject({ episodeId: 'ep2', ok: false })
    expect(result.failed[0].error).toContain('EBUSY')
    // 失败项不清理记录
    expect(cleared).toEqual(['ep1'])
  })

  it('文件已不存在时清理记录并标记 missing；目录外路径拒绝删除', () => {
    const cleared: string[] = []
    const result = deleteStorageFiles({
      episodes: [
        episode('ep1', 'p1', 'C:\\Users\\me\\Downloads\\拾音\\gone.mp3', 1000),
        episode('ep2', 'p1', 'C:\\Windows\\system32\\evil.mp3', 2000)
      ],
      downloadDir: DOWNLOAD_DIR,
      unlink: (path) => {
        const error = new Error('ENOENT') as NodeJS.ErrnoException
        error.code = 'ENOENT'
        if (path.endsWith('gone.mp3')) throw error
      },
      clearRecord: (episodeId) => cleared.push(episodeId)
    })
    expect(result.missing.map((entry) => entry.episodeId)).toEqual(['ep1'])
    expect(result.failed).toHaveLength(1)
    expect(result.failed[0].error).toContain('不在下载目录内')
    expect(cleared).toEqual(['ep1'])
  })
})
