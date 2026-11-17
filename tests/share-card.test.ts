import { describe, expect, it } from 'vitest'
import type { Episode, Note, Podcast } from '@shared/contracts'
import { buildShareCardDataUri, buildShareCardSvg, escapeXml, wrapCardText } from '../src/shared/share-card'

function note(patch: Partial<Note> = {}): Note {
  return {
    id: 'n1',
    episodeId: 'e1',
    podcastId: 'p1',
    positionSec: 495,
    text: '这是摘录内容',
    tags: ['效率'],
    quoteText: '这是摘录内容',
    quoteStartSec: 495,
    quoteEndSec: 512,
    createdAt: 1,
    updatedAt: 1,
    ...patch
  }
}

const episode = { id: 'e1', podcastId: 'p1', title: '第 1 期 · 注意力' } as Episode
const podcast = { id: 'p1', title: '科技早知道' } as Podcast

describe('buildShareCardSvg（REQ-07-008）', () => {
  it('包含引用文本、节目名、单集名、时间戳与标签', () => {
    const svg = buildShareCardSvg({
      note: note(),
      episode,
      podcast,
      theme: 'dark',
      exportedAt: '2026-11-18T00:00:00.000Z'
    })
    expect(svg.startsWith('<svg')).toBe(true)
    expect(svg).toContain('科技早知道')
    expect(svg).toContain('第 1 期 · 注意力')
    expect(svg).toContain('8:15')
    expect(svg).toContain('#效率')
    expect(svg).toContain('这是摘录内容')
    expect(svg).toContain('2026-11-18')
    // 不含音频 URL / 完整音频内容
    expect(svg).not.toContain('mp3')
    expect(svg).not.toContain('audio')
  })

  it('浅色主题使用亮背景，深色主题使用暗背景', () => {
    const dark = buildShareCardSvg({ note: note(), episode, podcast, theme: 'dark', exportedAt: 'x' })
    const light = buildShareCardSvg({ note: note(), episode, podcast, theme: 'light', exportedAt: 'x' })
    expect(dark).toContain('fill="#0f1115"')
    expect(light).toContain('fill="#f7f7f9"')
  })

  it('文本中的 XML 特殊字符被转义，不破坏 SVG', () => {
    const svg = buildShareCardSvg({
      note: note({ quoteText: 'A<B & "C" > D', text: 'A<B & "C" > D' }),
      episode,
      podcast,
      exportedAt: 'x'
    })
    expect(svg).toContain('A&lt;B &amp; &quot;C&quot; &gt; D')
    expect(escapeXml('<>&"\'')).toBe('&lt;&gt;&amp;&quot;&#39;')
  })

  it('长文本按字宽折行并截断，最多 6 行', () => {
    const long = '这是一个很长的摘录内容'.repeat(20)
    const lines = wrapCardText(long, 24, 6)
    expect(lines.length).toBeLessThanOrEqual(6)
    expect(lines.join('')).toContain('这是一个很长的摘录内容')
    const svg = buildShareCardSvg({ note: note({ quoteText: long, text: long }), episode, podcast, exportedAt: 'x' })
    const tspanCount = (svg.match(/<tspan /g) ?? []).length
    expect(tspanCount).toBeLessThanOrEqual(6)
    expect(svg).toContain('…')
  })

  it('没有引用文本时回退笔记正文；没有节目时显示来源不可用', () => {
    const svg = buildShareCardSvg({
      note: note({ quoteText: undefined, text: '普通笔记内容' }),
      episode,
      podcast: null,
      exportedAt: 'x'
    })
    expect(svg).toContain('普通笔记内容')
    expect(svg).toContain('来源不可用')
  })

  it('data URI 可被 <img> 直接使用', () => {
    const uri = buildShareCardDataUri({ note: note(), episode, podcast, exportedAt: 'x' })
    expect(uri.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true)
    expect(decodeURIComponent(uri.split(',')[1])).toContain('<svg')
  })
})
