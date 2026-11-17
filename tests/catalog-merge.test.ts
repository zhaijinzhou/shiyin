import { describe, expect, it } from 'vitest'
import type { CatalogPodcast } from '@shared/contracts'
import { catalogDedupeKey, mergeCatalogResults } from '../src/shared/catalog-merge'

function item(id: string, feedUrl: string, title = `节目 ${id}`): CatalogPodcast {
  return {
    itunesId: id,
    title,
    author: '作者',
    description: '',
    feedUrl,
    imageUrl: '',
    genres: [],
    genreIds: [],
    trackCount: 10,
    lastReleaseAt: 0,
    explicit: false,
    country: 'CHN'
  }
}

describe('多目录聚合（REQ-01-002）', () => {
  it('按来源优先级合并并保持稳定顺序', () => {
    const result = mergeCatalogResults([
      { source: 'itunes-cn', items: [item('1', 'https://a/feed.xml'), item('2', 'https://b/feed.xml')] },
      { source: 'itunes-us', items: [item('3', 'https://c/feed.xml')] }
    ])
    expect(result.items.map((entry) => entry.itunesId)).toEqual(['1', '2', '3'])
    expect(result.sources).toEqual(['itunes-cn', 'itunes-us'])
    expect(result.items[0].sources).toEqual(['itunes-cn'])
  })

  it('同一 feed 跨目录去重，并合并来源标注', () => {
    const result = mergeCatalogResults([
      { source: 'itunes-cn', items: [item('1', 'https://a/feed.xml', '中文标题')] },
      { source: 'itunes-us', items: [item('9', 'https://a/feed.xml', 'US title')] }
    ])
    expect(result.items).toHaveLength(1)
    expect(result.items[0].title).toBe('中文标题')
    expect(result.items[0].sources).toEqual(['itunes-cn', 'itunes-us'])
  })

  it('feed 缺失时按 itunesId 去重；都缺失时按标题+作者', () => {
    expect(catalogDedupeKey(item('42', ''))).toBe('itunes:42')
    expect(catalogDedupeKey({ ...item('', ''), title: 'A', author: 'B' })).toBe('title:a|b')
    expect(catalogDedupeKey(item('42', '  HTTPS://X/FEED.XML  '))).toBe('feed:https://x/feed.xml')
  })

  it('只有部分目录有结果时仍返回可用结果（AC：单目录可用）', () => {
    const result = mergeCatalogResults([
      { source: 'itunes-cn', items: [] },
      { source: 'itunes-us', items: [item('3', 'https://c/feed.xml')] }
    ])
    expect(result.items).toHaveLength(1)
    expect(result.items[0].sources).toEqual(['itunes-us'])
    expect(result.sources).toEqual(['itunes-us'])
  })

  it('尊重 limit 且所有目录为空时返回空列表', () => {
    const many = Array.from({ length: 10 }, (_, index) => item(String(index), `https://f/${index}.xml`))
    const limited = mergeCatalogResults([{ source: 'itunes-cn', items: many }], 3)
    expect(limited.items).toHaveLength(3)
    const empty = mergeCatalogResults([
      { source: 'itunes-cn', items: [] },
      { source: 'itunes-us', items: [] }
    ])
    expect(empty).toEqual({ items: [], sources: [] })
  })
})
