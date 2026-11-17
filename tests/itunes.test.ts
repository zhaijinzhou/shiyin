import { afterEach, describe, expect, it, vi } from 'vitest'
import { ItunesCatalog, mapResult } from '../src/main/catalog/itunes'

const RAW = {
  wrapperType: 'track',
  kind: 'podcast',
  collectionId: 1494812579,
  artistName: '声动活泼',
  collectionName: "What's Next｜科技早知道",
  feedUrl: 'https://feeds.fireside.fm/guiguzaozhidao/rss',
  artworkUrl600: 'https://example.com/600.jpg',
  releaseDate: '2026-11-09T10:00:00Z',
  trackCount: 437,
  genres: ['科技', '播客'],
  genreIds: ['1318', '26'],
  collectionExplicitness: 'notExplicit',
  country: 'CHN'
}

function mockFetchSequence(responses: Array<unknown>): void {
  let cursor = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      const payload = responses[Math.min(cursor, responses.length - 1)]
      cursor += 1
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        url: 'https://itunes.apple.com/search',
        headers: new Headers({ 'content-type': 'application/json', 'content-length': JSON.stringify(payload).length.toString() }),
        body: null,
        arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(payload)).buffer
      } as unknown as Response
    })
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('mapResult', () => {
  it('映射目录字段', () => {
    const item = mapResult(RAW)
    expect(item.itunesId).toBe('1494812579')
    expect(item.title).toBe("What's Next｜科技早知道")
    expect(item.author).toBe('声动活泼')
    expect(item.feedUrl).toBe('https://feeds.fireside.fm/guiguzaozhidao/rss')
    expect(item.trackCount).toBe(437)
    expect(item.genres).toEqual(['科技', '播客'])
    expect(item.explicit).toBe(false)
    expect(item.lastReleaseAt).toBe(Date.parse('2026-11-09T10:00:00Z'))
  })
})

describe('ItunesCatalog.search', () => {
  it('有中文结果时使用 cn 目录', async () => {
    mockFetchSequence([{ resultCount: 1, results: [RAW] }])
    const catalog = new ItunesCatalog({ now: () => 1000 })
    const result = await catalog.search({ term: '科技', country: 'auto', limit: 10 })
    expect(result.usedCountry).toBe('cn')
    expect(result.items).toHaveLength(1)
    expect(result.items[0].itunesId).toBe('1494812579')
  })

  it('中文目录无结果时回退到 us 目录', async () => {
    mockFetchSequence([
      { resultCount: 0, results: [] },
      { resultCount: 1, results: [RAW] }
    ])
    const catalog = new ItunesCatalog({ now: () => 1000 })
    const result = await catalog.search({ term: 'technology', country: 'auto', limit: 10 })
    expect(result.usedCountry).toBe('us')
    expect(result.items).toHaveLength(1)
  })

  it('缓存命中后不再发起请求', async () => {
    mockFetchSequence([{ resultCount: 1, results: [RAW] }])
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>
    const catalog = new ItunesCatalog({ now: () => 1000 })
    await catalog.search({ term: 'x', country: 'cn', limit: 5 })
    await catalog.search({ term: 'x', country: 'cn', limit: 5 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('空关键词不请求网络', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const catalog = new ItunesCatalog()
    const result = await catalog.search({ term: '   ', limit: 10 })
    expect(result.items).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('网络失败时向上抛出可本地化错误', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network down')
      })
    )
    const catalog = new ItunesCatalog()
    await expect(catalog.search({ term: 'abc', country: 'cn', limit: 5 })).rejects.toThrow()
  })
})
