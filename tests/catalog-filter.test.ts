import { describe, expect, it } from 'vitest'
import type { CatalogPodcast } from '@shared/contracts'
import {
  EMPTY_CATALOG_FILTERS,
  applyCatalogFilters,
  describeCatalogFilters,
  hasActiveFilters,
  regionOf
} from '../src/shared/catalog-filter'

function item(id: string, country: string): CatalogPodcast {
  return {
    itunesId: id,
    title: `节目 ${id}`,
    author: '',
    description: '',
    feedUrl: `https://example.com/${id}.xml`,
    imageUrl: '',
    genres: [],
    genreIds: [],
    trackCount: 10,
    lastReleaseAt: 0,
    explicit: false,
    country
  }
}

const ITEMS = [item('1', 'CHN'), item('2', 'USA'), item('3', 'GBR'), item('4', '')]

describe('目录结果本地筛选（REQ-01-004）', () => {
  it('无筛选时原样返回', () => {
    const result = applyCatalogFilters(ITEMS, EMPTY_CATALOG_FILTERS)
    expect(result.items).toBe(ITEMS)
    expect(hasActiveFilters(EMPTY_CATALOG_FILTERS)).toBe(false)
  })

  it('地区归一化与多选过滤', () => {
    expect(regionOf(item('x', 'CHN'))).toBe('cn')
    expect(regionOf(item('x', 'USA'))).toBe('us')
    expect(regionOf(item('x', 'GBR'))).toBe('other')
    expect(regionOf(item('x', ''))).toBe('unknown')
    const result = applyCatalogFilters(ITEMS, { regions: ['cn'], languages: [], duration: 'any' })
    expect(result.items.map((entry) => entry.itunesId)).toEqual(['1', '4'])
    // 未知地区条目保留（异常 B：不被静默丢弃）
    expect(result.untouched).toBe(1)
    expect(result.filtered).toBe(3)
  })

  it('地区多选时命中任一即可', () => {
    const result = applyCatalogFilters(ITEMS, { regions: ['cn', 'us'], languages: [], duration: 'any' })
    expect(result.items.map((entry) => entry.itunesId)).toEqual(['1', '2', '4'])
  })

  it('语言/时长条件在目录数据缺失时不会丢弃未知条目（异常 B/D）', () => {
    const result = applyCatalogFilters(ITEMS, { regions: [], languages: ['zh'], duration: 'short' })
    expect(result.items).toHaveLength(ITEMS.length)
    expect(result.untouched).toBe(ITEMS.length)
    const notes = describeCatalogFilters({ regions: ['cn'], languages: ['zh'], duration: 'short' })
    expect(notes).toEqual(['地区', '语言（目录未提供，未知条目保留）', '时长（节目级无单集时长，未知条目保留）'])
  })

  it('筛选后 0 结果时返回空列表（UI 显示空态而非错误）', () => {
    const result = applyCatalogFilters(ITEMS, { regions: ['other'], languages: [], duration: 'any' })
    expect(result.items.map((entry) => entry.itunesId)).toEqual(['3', '4'])
    const empty = applyCatalogFilters([item('x', 'CHN')], { regions: ['us'], languages: [], duration: 'any' })
    expect(empty.items).toEqual([])
    expect(hasActiveFilters({ regions: ['us'], languages: [], duration: 'any' })).toBe(true)
  })
})
