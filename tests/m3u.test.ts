import { describe, expect, it } from 'vitest'
import { buildM3u, buildShareText } from '../src/main/lib/m3u'
import type { Episode, Podcast } from '@shared/contracts'

const podcasts = [
  { id: 'pod_1', title: '科技早知道' } as Podcast,
  { id: 'pod_2', title: '故事 FM' } as Podcast
]

function episode(id: string, podcastId: string, patch: Partial<Episode> = {}): Episode {
  return {
    id,
    podcastId,
    title: `单集 ${id}`,
    description: '',
    pubDate: 1,
    durationSec: 1800,
    audioUrl: `https://example.com/${id}.mp3`,
    fileSize: 0,
    imageUrl: '',
    episodeNumber: null,
    seasonNumber: null,
    link: `https://example.com/page/${id}`,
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

describe('buildM3u（REQ-02-011 导出分享）', () => {
  it('输出 EXTM3U 头与 EXTINF + 音频地址', () => {
    const m3u = buildM3u({ episodes: [episode('e1', 'pod_1')], podcasts })
    const lines = m3u.trim().split('\n')
    expect(lines[0]).toBe('#EXTM3U')
    expect(lines[1]).toBe('#EXTINF:1800,科技早知道 - 单集 e1')
    expect(lines[2]).toBe('https://example.com/e1.mp3')
  })

  it('已下载单集优先使用本地文件路径（离线可播）', () => {
    const downloaded = episode('e2', 'pod_2', {
      download: { state: 'done', filePath: 'D:\\Podcasts\\故事 FM\\e2.mp3', bytes: 100, totalBytes: 100, error: null }
    })
    const m3u = buildM3u({ episodes: [downloaded], podcasts })
    expect(m3u).toContain('D:\\Podcasts\\故事 FM\\e2.mp3')
    expect(m3u).not.toContain('https://example.com/e2.mp3')
  })

  it('标题中的换行被清理，未知节目回退单集标题', () => {
    const weird = episode('e3', 'pod_unknown', { title: '第一行\n第二行' })
    const m3u = buildM3u({ episodes: [weird], podcasts })
    expect(m3u).toContain('#EXTINF:1800,第一行 第二行')
    expect(m3u.split('\n').length).toBe(4)
  })

  it('空列表只输出头部', () => {
    expect(buildM3u({ episodes: [], podcasts }).trim()).toBe('#EXTM3U')
  })
})

describe('buildShareText', () => {
  it('生成 Markdown 列表（含节目名、链接与时长）', () => {
    const text = buildShareText({ episodes: [episode('e1', 'pod_1')], podcasts, title: '通勤精选' })
    expect(text).toContain('# 通勤精选')
    expect(text).toContain('- [科技早知道 · 单集 e1](https://example.com/page/e1) (30 min)')
  })

  it('空列表给出占位说明', () => {
    expect(buildShareText({ episodes: [], podcasts, title: 'x' })).toContain('_(empty)_')
  })
})
