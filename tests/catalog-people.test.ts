import { describe, expect, it } from 'vitest'
import { buildCatalogPeople } from '../src/shared/catalog-people'

function raw(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    collectionId: 100,
    collectionName: '科技早知道',
    trackName: '第 1 期｜Agent 产品经理',
    artistName: '声动活泼',
    releaseDate: '2026-01-01T00:00:00Z',
    description: '本期邀请产品经理张三聊聊 Agent 落地。',
    ...overrides
  } as never
}

describe('按嘉宾/人名搜节目（REQ-01-006）', () => {
  it('关键词命中单集标题/简介并聚合到节目', () => {
    const result = buildCatalogPeople({
      term: '张三',
      results: [raw({}), raw({ collectionId: 100, trackName: '第 2 期｜张三返场', releaseDate: '2026-02-01T00:00:00Z' })]
    })
    expect(result.hits).toHaveLength(1)
    expect(result.hits[0]).toMatchObject({ podcastItunesId: '100', podcastTitle: '科技早知道', matchedEpisodes: 2 })
    expect(result.hits[0].snippet).toContain('张三')
  })

  it('未命中的单集被过滤（防止目录松匹配）', () => {
    const result = buildCatalogPeople({ term: '李四', results: [raw({})] })
    expect(result.hits).toEqual([])
  })

  it('大小写不敏感、多关键词 AND、CJK 子串匹配', () => {
    const results = [raw({ description: 'AI 与播客的结合' }), raw({ collectionId: 2, trackName: 'AI 技术', description: '无关' })]
    expect(buildCatalogPeople({ term: 'ai 播客', results }).hits.map((hit) => hit.podcastItunesId)).toEqual(['100'])
    expect(buildCatalogPeople({ term: 'AI 技术', results }).hits.map((hit) => hit.podcastItunesId)).toEqual(['2'])
  })

  it('同一节目按匹配单集数、再按最新日期排序；保留最新单集信息', () => {
    const result = buildCatalogPeople({
      term: 'Agent',
      results: [
        raw({ collectionId: 1, collectionName: 'A', trackName: '旧', releaseDate: '2025-01-01T00:00:00Z' }),
        raw({ collectionId: 2, collectionName: 'B', trackName: '新', releaseDate: '2026-03-01T00:00:00Z' }),
        raw({ collectionId: 2, collectionName: 'B', trackName: '新2', releaseDate: '2026-04-01T00:00:00Z' })
      ]
    })
    expect(result.hits.map((hit) => hit.podcastItunesId)).toEqual(['2', '1'])
    expect(result.hits[0].episodeTitle).toBe('新2')
    expect(result.hits[0].matchedEpisodes).toBe(2)
  })

  it('缺少 collectionId 或标题的结果被丢弃，空查询返回空', () => {
    expect(buildCatalogPeople({ term: 'Agent', results: [raw({ collectionId: undefined }), raw({ trackName: '' })] }).hits).toEqual([])
    expect(buildCatalogPeople({ term: '   ', results: [raw({})] }).hits).toEqual([])
  })

  it('limit 截断且 total 保留真实分组数', () => {
    const results = Array.from({ length: 5 }, (_, index) =>
      raw({ collectionId: index + 1, collectionName: `节目 ${index}`, trackName: `Agent ${index}` })
    )
    const result = buildCatalogPeople({ term: 'Agent', results, limit: 2 })
    expect(result.hits).toHaveLength(2)
    expect(result.total).toBe(5)
  })
})
