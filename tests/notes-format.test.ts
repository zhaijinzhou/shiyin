import { describe, expect, it } from 'vitest'
import type { Episode, Note, Podcast } from '@shared/contracts'
import { formatAllNotesMarkdown, formatEpisodeNotesMarkdown, obsidianFileName } from '../src/shared/notes'

const podcast = { id: 'p1', title: '科技早知道' } as Podcast

function episode(id: string, podcastId = 'p1'): Episode {
  return {
    id,
    podcastId,
    title: `单集 ${id}`,
    description: '',
    pubDate: Date.UTC(2026, 10, 17),
    durationSec: 1800,
    audioUrl: 'https://example.com/a.mp3',
    fileSize: 0,
    imageUrl: '',
    episodeNumber: null,
    seasonNumber: null,
    link: 'https://example.com/ep',
    chaptersUrl: '',
    transcriptUrl: '',
    explicit: false,
    guid: `guid-${id}`,
    progress: null,
    starred: false,
    archived: false,
    download: { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null }
  }
}

function note(id: string, patch: Partial<Note> = {}): Note {
  return {
    id,
    episodeId: 'e1',
    podcastId: 'p1',
    positionSec: 495,
    text: '关于注意力的观点',
    tags: ['效率'],
    createdAt: 1,
    updatedAt: 1,
    ...patch
  }
}

describe('formatEpisodeNotesMarkdown（REQ-07-004）', () => {
  it('包含 front-matter、节目名、时间戳与标签', () => {
    const markdown = formatEpisodeNotesMarkdown({
      podcast,
      episode: episode('e1'),
      notes: [note('n1')],
      exportedAt: '2026-11-18T00:00:00.000Z'
    })
    expect(markdown.startsWith('---\n')).toBe(true)
    expect(markdown).toContain('title: "单集 e1"')
    expect(markdown).toContain('podcast: "科技早知道"')
    expect(markdown).toContain('note_count: 1')
    expect(markdown).toContain('## 笔记')
    expect(markdown).toContain('- [8:15](#t=495) 关于注意力的观点 #效率')
  })

  it('多条笔记按时间排序，空笔记给出占位', () => {
    const markdown = formatEpisodeNotesMarkdown({
      podcast,
      episode: episode('e1'),
      notes: [note('late', { positionSec: 900 }), note('early', { positionSec: 60 })],
      exportedAt: '2026-11-18T00:00:00.000Z'
    })
    const earlyIndex = markdown.indexOf('#t=60')
    const lateIndex = markdown.indexOf('#t=900')
    expect(earlyIndex).toBeGreaterThan(-1)
    expect(lateIndex).toBeGreaterThan(earlyIndex)
    expect(markdown).toContain('- [1:00](#t=60)')
    expect(markdown).toContain('- [15:00](#t=900)')

    const empty = formatEpisodeNotesMarkdown({
      podcast,
      episode: episode('e1'),
      notes: [],
      exportedAt: '2026-11-18T00:00:00.000Z'
    })
    expect(empty).toContain('_（没有笔记）_')
  })


  it('引用笔记在 Markdown 中以 blockquote 输出范围与原文（REQ-07-002）', () => {
    const markdown = formatEpisodeNotesMarkdown({
      podcast,
      episode: episode('e1'),
      notes: [
        note('n1', {
          positionSec: 495,
          text: '这是摘录内容',
          tags: ['摘录'],
          quoteText: '这是摘录内容',
          quoteStartSec: 495,
          quoteEndSec: 513
        })
      ],
      exportedAt: 'x'
    })
    expect(markdown).toContain('#t=495')
    expect(markdown).toContain('> 引用（8:15–8:33）：这是摘录内容')
  })

  it('标题中的引号/换行被 YAML 转义', () => {
    const weird = { ...episode('e2'), title: '他说"你好"\n第二行' }
    const markdown = formatEpisodeNotesMarkdown({ podcast, episode: weird, notes: [], exportedAt: 'x' })
    expect(markdown).toContain('title: "他说\\"你好\\" 第二行"')
  })
})

describe('formatAllNotesMarkdown（全库导出）', () => {
  it('按单集分组导出，保留来源信息', () => {
    const markdown = formatAllNotesMarkdown({
      podcasts: [podcast],
      episodes: [episode('e1'), episode('e2')],
      notes: [note('n1', { episodeId: 'e1' }), note('n2', { episodeId: 'e2', text: '第二个观点' })],
      exportedAt: '2026-11-18T00:00:00.000Z'
    })
    expect(markdown).toContain('# 拾音笔记')
    expect(markdown).toContain('## 单集 e1')
    expect(markdown).toContain('## 单集 e2')
    expect(markdown).toContain('第二个观点')
    expect(markdown).toContain('note_count: 2')
  })

  it('来源单集缺失时标注「来源不可用」并保留笔记', () => {
    const markdown = formatAllNotesMarkdown({
      podcasts: [podcast],
      episodes: [episode('e1')],
      notes: [note('orphan', { episodeId: 'gone', text: '孤儿笔记' })],
      exportedAt: 'x'
    })
    expect(markdown).toContain('## 来源不可用')
    expect(markdown).toContain('孤儿笔记')
    expect(markdown).toContain('来源单集已不存在')
  })
})

describe('Obsidian 文件夹导出文件名（REQ-07-004）', () => {
  it('包含日期、节目与单集名，并替换非法字符', () => {
    const demo = { ...episode('ep1'), title: '第 1 期: A/B "测试"?' }
    const name = obsidianFileName(demo, { ...podcast, title: '科技/早知道' }, '2026-11-18T03:00:00.000Z')
    expect(name).toBe('2026-11-18 - 科技_早知道 - 第 1 期_ A_B _测试__.md')
  })

  it('重名时追加序号', () => {
    const used = new Set<string>()
    const demo = episode('ep2')
    const first = obsidianFileName(demo, podcast, '2026-11-18T03:00:00.000Z', used)
    const second = obsidianFileName(demo, podcast, '2026-11-18T03:00:00.000Z', used)
    expect(first).not.toBe(second)
    expect(second).toMatch(/ \(2\)\.md$/)
  })

  it('日期无效时使用 unknown-date', () => {
    const name = obsidianFileName(episode('ep3'), null, 'not-a-date')
    expect(name.startsWith('unknown-date')).toBe(true)
  })
})
