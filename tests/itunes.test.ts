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

describe('ItunesCatalog.genreCounts（REQ-01-003 分类数量）', () => {
  it('对每个分类取数量并缓存 6h；失败项为 null 不阻塞其它分类', async () => {
    let calls = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls += 1
        const payload = { resultCount: 321, results: [] }
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          url: 'https://itunes.apple.com/search',
          headers: new Headers({ 'content-type': 'application/json', 'content-length': '10' }),
          body: null,
          arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(payload)).buffer
        } as unknown as Response
      })
    )
    let now = 1_000_000
    const catalog = new ItunesCatalog({ now: () => now })
    const result = await catalog.genreCounts({ country: 'cn' })
    expect(result.usedCountry).toBe('cn')
    expect(result.sampleLimit).toBe(50)
    expect(Object.keys(result.counts)).toHaveLength(16)
    expect(result.counts['tech']).toBe(321)
    expect(Object.values(result.counts).every((value) => value === 321)).toBe(true)
    expect(calls).toBe(16)
    // 同一时刻再次调用命中 6h 缓存，不再发请求
    const cached = await catalog.genreCounts({ country: 'cn' })
    expect(cached.counts['tech']).toBe(321)
    expect(calls).toBe(16)
    // 时间超过 6h 后重新获取
    now += 6 * 60 * 60 * 1000 + 1
    await catalog.genreCounts({ country: 'cn' })
    expect(calls).toBe(32)
  })

  it('单个分类请求失败时该项为 null，其它分类仍返回数量', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        if (String(input).includes(encodeURIComponent('社会'))) {
          return {
            ok: false,
            status: 500,
            statusText: 'Server Error',
            url: 'https://itunes.apple.com/search',
            headers: new Headers({ 'content-type': 'application/json', 'content-length': '0' }),
            body: null,
            arrayBuffer: async () => new ArrayBuffer(0)
          } as unknown as Response
        }
        const payload = { resultCount: 42, results: [] }
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          url: 'https://itunes.apple.com/search',
          headers: new Headers({ 'content-type': 'application/json', 'content-length': '10' }),
          body: null,
          arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(payload)).buffer
        } as unknown as Response
      })
    )
    const catalog = new ItunesCatalog({ now: () => 1_000_000 })
    const result = await catalog.genreCounts({ country: 'cn' })
    const values = Object.values(result.counts)
    expect(values.filter((value) => value === null)).toHaveLength(1)
    expect(values.filter((value) => value === 42)).toHaveLength(15)
  })
})

describe('ItunesCatalog 多目录聚合（REQ-01-002）', () => {
  it('一个目录失败时返回可用目录结果并标注 failedSources', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input)
        if (url.includes('country=us')) {
          throw new Error('network down')
        }
        const payload = { resultCount: 1, results: [RAW] }
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          url,
          headers: new Headers({ 'content-type': 'application/json', 'content-length': '10' }),
          body: null,
          arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(payload)).buffer
        } as unknown as Response
      })
    )
    const catalog = new ItunesCatalog({ now: () => 1000 })
    const result = await catalog.search({ term: '科技', country: 'auto', limit: 10 })
    expect(result.items.length).toBeGreaterThan(0)
    expect(result.items[0].sources).toEqual(['itunes-cn'])
    expect(result.sources).toEqual(['itunes-cn'])
    expect(result.failedSources).toEqual(['itunes-us'])
  })

  it('显式国家时只查询该目录并标注来源', async () => {
    mockFetchSequence([{ resultCount: 1, results: [RAW] }])
    const catalog = new ItunesCatalog({ now: () => 1000 })
    const result = await catalog.search({ term: 'technology', country: 'us', limit: 5 })
    expect(result.sources).toEqual(['itunes-us'])
    expect(result.items[0].sources).toEqual(['itunes-us'])
    expect(result.failedSources).toEqual([])
  })
})
