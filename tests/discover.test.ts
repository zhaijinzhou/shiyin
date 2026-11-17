import { describe, expect, it } from 'vitest'
import { extractItunesId, findFeedLinks, looksLikeHttpUrl } from '../src/main/feed/discover'

describe('findFeedLinks', () => {
  const html = `<!doctype html><html><head>
    <link rel="alternate" type="application/rss+xml" title="Feed" href="/feed.xml" />
    <link rel="alternate" type="application/atom+xml" href="https://cdn.example.com/atom.xml" />
    <link rel="stylesheet" href="/style.css" />
    <link rel="alternate" type="application/rss+xml" href="https://other.example.com/rss?x=1&amp;y=2" />
  </head><body>
    <a href="/rss/">RSS</a>
    <a href="/images/cover.jpg">cover</a>
    <a href="https://third.example.com/podcast-feed">podcast feed</a>
  </body></html>`

  it('优先提取 rss/atom link 并解析为绝对地址', () => {
    const links = findFeedLinks(html, 'https://example.com/show/')
    expect(links).toContain('https://example.com/feed.xml')
    expect(links).toContain('https://cdn.example.com/atom.xml')
    expect(links).toContain('https://other.example.com/rss?x=1&y=2')
  })

  it('排除样式表与图片链接', () => {
    const links = findFeedLinks(html, 'https://example.com/')
    expect(links.some((link) => link.endsWith('style.css'))).toBe(false)
    expect(links.some((link) => link.endsWith('cover.jpg'))).toBe(false)
  })

  it('页面没有任何 feed 时返回空数组', () => {
    expect(findFeedLinks('<html><body><a href="/about">about</a></body></html>', 'https://example.com/')).toEqual([])
  })
})

describe('extractItunesId', () => {
  it('从 Apple Podcasts 链接提取 ID', () => {
    expect(extractItunesId('https://podcasts.apple.com/cn/podcast/whats-next/id1494812579?uo=4')).toBe('1494812579')
    expect(extractItunesId('https://podcasts.apple.com/podcast/id12345')).toBe('12345')
  })

  it('普通链接返回 null', () => {
    expect(extractItunesId('https://example.com/feed.xml')).toBeNull()
    expect(extractItunesId('id12345')).toBeNull()
  })
})

describe('looksLikeHttpUrl', () => {
  it('只接受 http/https', () => {
    expect(looksLikeHttpUrl('https://example.com')).toBe(true)
    expect(looksLikeHttpUrl('http://example.com')).toBe(true)
    expect(looksLikeHttpUrl('ftp://example.com')).toBe(false)
    expect(looksLikeHttpUrl('javascript:alert(1)')).toBe(false)
    expect(looksLikeHttpUrl('example.com')).toBe(false)
  })
})
