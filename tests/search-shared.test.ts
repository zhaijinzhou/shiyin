import { describe, expect, it } from 'vitest'
import type { Episode, Note, Podcast } from '@shared/contracts'
import { buildSearchResponse, buildSnippet, normalizeText, scoreFields, tokenizeQuery } from '@shared/search'

function podcast(id: string, title: string, author = ''): Podcast {
  return {
    id,
    title,
    author,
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

function episode(id: string, podcastId: string, title: string, description = ''): Episode {
  return {
    id,
    podcastId,
    title,
    description,
    pubDate: 1,
    durationSec: 600,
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
    download: { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null }
  }
}

function note(id: string, episodeId: string, text: string, tags: string[] = [], quoteText?: string): Note {
  return { id, episodeId, podcastId: 'p1', positionSec: 10, text, tags, quoteText, createdAt: 1, updatedAt: 1 }
}

describe('全文搜索纯逻辑（REQ-06-005）', () => {
  it('归一化/分词：空白折叠、大小写不敏感、CJK 保留', () => {
    expect(normalizeText('  Hello   World  ')).toBe('hello world')
    expect(tokenizeQuery('  AI  播客 ')).toEqual(['ai', '播客'])
    expect(tokenizeQuery('   ')).toEqual([])
  })

  it('标题命中优先于正文命中', () => {
    const result = buildSearchResponse({
      query: 'agent',
      podcasts: [podcast('p1', '科技早知道')],
      episodes: [
        episode('e1', 'p1', 'Agent 时代的产品经理'),
        episode('e2', 'p1', '随便聊聊', '这一期讲 agent 的落地')
      ],
      notes: [],
      transcripts: []
    })
    expect(result.hits[0].kind).toBe('episode')
    expect(result.hits[0].id).toBe('e1')
    expect(result.hits.find((hit) => hit.id === 'e1')?.score).toBeGreaterThan(
      result.hits.find((hit) => hit.id === 'e2')?.score ?? 0
    )
  })

  it('多关键词按 AND：不同字段命中也可组合', () => {
    const result = buildSearchResponse({
      query: '产品 经理',
      podcasts: [],
      episodes: [episode('e1', 'p1', 'Agent 时代的产品经理'), episode('e2', 'p1', '产品设计')],
      notes: [],
      transcripts: []
    })
    expect(result.hits.map((hit) => hit.id)).toEqual(['e1'])
  })

  it('笔记按正文/引用/标签命中，并带 episodeId 便于跳转', () => {
    const result = buildSearchResponse({
      query: '效率',
      podcasts: [podcast('p1', '科技早知道')],
      episodes: [episode('e1', 'p1', '单集一')],
      notes: [note('n1', 'e1', '一段访谈', ['效率']), note('n2', 'e1', '无关内容')],
      transcripts: []
    })
    expect(result.hits).toHaveLength(1)
    expect(result.hits[0]).toMatchObject({ kind: 'note', noteId: 'n1', episodeId: 'e1' })
  })

  it('字幕命中返回句子片段与时间戳（cueStart）', () => {
    const result = buildSearchResponse({
      query: '离线',
      podcasts: [podcast('p1', '科技早知道')],
      episodes: [episode('e1', 'p1', '单集一')],
      notes: [],
      transcripts: [
        {
          episodeId: 'e1',
          episodeTitle: '单集一',
          podcastTitle: '科技早知道',
          cues: [
            { start: 1, end: 3, text: '今天聊聊本地转写' },
            { start: 8, end: 10, text: '完全离线运行不上传音频' }
          ]
        }
      ]
    })
    const hit = result.hits.find((item) => item.kind === 'transcript')
    expect(hit).toMatchObject({ episodeId: 'e1', cueStart: 8 })
    expect(hit?.snippet).toContain('离线')
  })

  it('检索式/空查询返回空结果；snipet 与 limit 截断正确', () => {
    expect(buildSearchResponse({ query: '', podcasts: [], episodes: [], notes: [], transcripts: [] }).hits).toEqual([])
    expect(buildSnippet('aaaaaaaaaaaaaaaaaaaa', ['zzz'])).toBeNull()
    expect(buildSnippet('prefix ' + 'x'.repeat(100) + ' suffix', ['xxxxxx'], 10)).toContain('…')
    const many = Array.from({ length: 5 }, (_, index) => episode(`e${index}`, 'p1', `匹配 episode ${index}`))
    const truncated = buildSearchResponse({
      query: '匹配',
      podcasts: [],
      episodes: many,
      notes: [],
      transcripts: [],
      limitPerKind: 2
    })
    expect(truncated.hits.filter((hit) => hit.kind === 'episode')).toHaveLength(2)
    expect(truncated.truncated).toBe(true)
    expect(scoreFields([{ text: 'abc', weight: 2 }], ['zzz'])).toBe(0)
  })
})
