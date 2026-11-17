import { describe, expect, it } from 'vitest'
import { allowedDistance, editDistance, suggestSearch } from '../src/shared/search-suggest'
import {
  clearRecentSearches,
  loadRecentSearches,
  pushRecentSearch,
  saveRecentSearches,
  type StorageLike
} from '../src/renderer/src/lib/search-history'

const libraryTitles = ['科技早知道', '声动活泼', '故事 FM', '一日一设计', '半拿铁 | 商业沉浮录']

function memoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...initial }
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value
    }
  }
}

describe('editDistance / allowedDistance', () => {
  it('计算编辑距离', () => {
    expect(editDistance('abc', 'abc')).toBe(0)
    expect(editDistance('abc', 'abcd')).toBe(1)
    expect(editDistance('kitten', 'sitting')).toBe(3)
    expect(editDistance('', 'abc')).toBe(3)
  })

  it('容错阈值随长度放宽', () => {
    expect(allowedDistance(2)).toBe(0)
    expect(allowedDistance(4)).toBe(1)
    expect(allowedDistance(8)).toBe(2)
    expect(allowedDistance(12)).toBe(3)
  })
})

describe('suggestSearch（REQ-01-009）', () => {
  it('拼写错误（缺字母）给出 correction 容错建议', () => {
    const result = suggestSearch({ input: '科技知道', recentSearches: [], libraryTitles })
    expect(result.correction).toBe('科技早知道')
    expect(result.items.some((item) => item.kind === 'correction' && item.query === '科技早知道')).toBe(true)
  })

  it('拼写错误（多字母/错字母）给出建议', () => {
    expect(suggestSearch({ input: '故事 FMM', recentSearches: [], libraryTitles }).correction).toBe('故事 FM')
    expect(suggestSearch({ input: '一日一设记', recentSearches: [], libraryTitles }).correction).toBe('一日一设计')
  })

  it('前缀与包含匹配排在前，近期搜索优先', () => {
    const result = suggestSearch({
      input: '科',
      recentSearches: ['科技早知道', '科学声音'],
      libraryTitles
    })
    expect(result.items[0]).toMatchObject({ kind: 'recent', query: '科技早知道' })
    expect(result.items.some((item) => item.kind === 'library' && item.query === '科技早知道')).toBe(false)
  })

  it('空输入返回近期搜索与分类', () => {
    const result = suggestSearch({ input: '', recentSearches: ['历史搜索'], libraryTitles, categories: ['科技', '商业'] })
    expect(result.correction).toBeNull()
    expect(result.items.map((item) => item.kind)).toContain('recent')
    expect(result.items.map((item) => item.kind)).toContain('category')
  })

  it('去重且限制数量', () => {
    const many = Array.from({ length: 20 }, (_, index) => `节目 ${index}`)
    const result = suggestSearch({ input: '节目', recentSearches: [], libraryTitles: many, limit: 5 })
    expect(result.items).toHaveLength(5)
    const queries = result.items.map((item) => item.query)
    expect(new Set(queries).size).toBe(queries.length)
  })

  it('完全匹配时不重复建议、也不给无意义的 correction', () => {
    const result = suggestSearch({ input: '故事 FM', recentSearches: [], libraryTitles })
    expect(result.correction).toBeNull()
    expect(result.items.some((item) => item.query === '故事 FM')).toBe(true)
  })

  it('大小写不敏感匹配英文节目名', () => {
    const result = suggestSearch({ input: 'stor', recentSearches: [], libraryTitles: ['Stories Weekly'] })
    expect(result.items[0].query).toBe('Stories Weekly')
  })
})

describe('search-history（本地持久化）', () => {
  it('load 空/损坏数据安全降级', () => {
    expect(loadRecentSearches(memoryStorage())).toEqual([])
    expect(loadRecentSearches(memoryStorage({ 'shiyin.recent-searches': 'not-json' }))).toEqual([])
    expect(loadRecentSearches(memoryStorage({ 'shiyin.recent-searches': '[1,2]' }))).toEqual([])
  })

  it('push 去重（大小写不敏感）、最近优先、最多 10 条', () => {
    let list: string[] = []
    for (let index = 0; index < 12; index += 1) list = pushRecentSearch(list, `词 ${index}`)
    expect(list).toHaveLength(10)
    expect(list[0]).toBe('词 11')
    list = pushRecentSearch(list, '词 5')
    expect(list[0]).toBe('词 5')
    expect(list.filter((item) => item === '词 5')).toHaveLength(1)
    list = pushRecentSearch(list, '  ')
    expect(list[0]).toBe('词 5')
  })

  it('save / load / clear round-trip', () => {
    const storage = memoryStorage()
    const list = pushRecentSearch([], '科技早知道')
    saveRecentSearches(list, storage)
    expect(loadRecentSearches(storage)).toEqual(['科技早知道'])
    clearRecentSearches(storage)
    expect(loadRecentSearches(storage)).toEqual([])
  })
})
