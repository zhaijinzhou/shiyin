import { createServer, type Server } from 'node:http'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CoverCache } from '../src/main/cover-cache'

/**
 * 封面缓存（REQ-05-011）：真实 HTTP + 真实文件系统。
 */
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f6f0000000049454e44ae426082',
  'hex'
)

let server: Server
let baseUrl = ''
let requests = 0

beforeAll(async () => {
  server = createServer((req, res) => {
    const route = req.url ?? '/'
    requests += 1
    if (route.startsWith('/img.png')) {
      res.setHeader('Content-Type', 'image/png')
      res.setHeader('Content-Length', String(PNG.length))
      res.end(PNG)
      return
    }
    if (route.startsWith('/page.html')) {
      res.setHeader('Content-Type', 'text/html')
      res.end('<html></html>')
      return
    }
    res.statusCode = 404
    res.end('no')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('no port')
  baseUrl = `http://127.0.0.1:${address.port}`
})

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

function makeCache(maxBytes?: number): CoverCache {
  const dir = mkdtempSync(join(tmpdir(), 'shiyin-covers-'))
  return new CoverCache(dir, maxBytes ? { maxBytes } : {})
}

describe('CoverCache（REQ-05-011 离线封面）', () => {
  it('下载并缓存图片，返回本地协议 URL；再次解析命中缓存不重复请求', async () => {
    const cache = makeCache()
    requests = 0
    const first = await cache.resolve(`${baseUrl}/img.png`)
    expect(first).toMatch(/^shiyin-media:\/\/cover\//)
    expect(requests).toBe(1)
    expect(cache.scan()).toMatchObject({ count: 1, bytes: PNG.length })

    const second = await cache.resolve(`${baseUrl}/img.png`)
    expect(second).toBe(first)
    expect(requests).toBe(1)
  })

  it('非图片 content-type 不缓存、失败返回 null', async () => {
    const cache = makeCache()
    expect(await cache.resolve(`${baseUrl}/page.html`)).toBeNull()
    expect(await cache.resolve(`${baseUrl}/missing.png`)).toBeNull()
    expect(cache.scan().count).toBe(0)
  })

  it('非法 URL 安全返回 null', async () => {
    const cache = makeCache()
    expect(await cache.resolve('file:///etc/passwd')).toBeNull()
    expect(await cache.resolve('not a url')).toBeNull()
  })

  it('超过容量上限时按最旧文件淘汰', async () => {
    const cache = makeCache(PNG.length + 10)
    // 写入 3 个不同 URL 的同一张图（key 不同）
    await cache.resolve(`${baseUrl}/img.png?a=1`)
    await new Promise((resolve) => setTimeout(resolve, 15))
    await cache.resolve(`${baseUrl}/img.png?a=2`)
    await new Promise((resolve) => setTimeout(resolve, 15))
    await cache.resolve(`${baseUrl}/img.png?a=3`)
    const stats = cache.scan()
    expect(stats.count).toBeLessThanOrEqual(1)
    expect(stats.bytes).toBeLessThanOrEqual(PNG.length + 10)
  })

  it('clear 删除全部缓存并返回统计', async () => {
    const cache = makeCache()
    await cache.resolve(`${baseUrl}/img.png`)
    expect(cache.scan().count).toBe(1)
    const removed = cache.clear()
    expect(removed.count).toBe(1)
    expect(removed.bytes).toBe(PNG.length)
    expect(cache.scan().count).toBe(0)
    expect(existsSync(cache.dir)).toBe(true)
  })
})
