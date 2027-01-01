import { app, net, protocol } from 'electron'
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { normalizeXimalayaAudioUrl, sniffAudioMime } from '@shared/media'
import type { CoverCache } from './cover-cache'
import { mediaHeaderProfiles } from './lib/media-headers'
import { isAllowedLocalFile } from './lib/paths'
import type { LibraryStore } from './store/library-store'

export const CUSTOM_SCHEME = 'shiyin-media'

/**
 * 自定义协议：
 * - `shiyin-media://remote/<url>`：转发带合适 UA/Referer 的远程音频流（兼容防盗链 CDN）；
 * - `shiyin-media://cover/<file>`：读取本地封面缓存；
 * - `shiyin-media://file/<path>`：仅允许读取下载目录或库内已记录的本地音频文件。
 */
export function registerCustomProtocol(deps: { store: LibraryStore; coverCache: CoverCache }): void {
  const { store, coverCache } = deps
  protocol.handle(CUSTOM_SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      if (url.hostname === 'remote') {
        const target = decodeURIComponent(url.pathname.replace(/^\//, ''))
        let targetUrl: URL
        try {
          targetUrl = new URL(target)
        } catch {
          return new Response('invalid url', { status: 400 })
        }
        if (targetUrl.protocol !== 'http:' && targetUrl.protocol !== 'https:') {
          return new Response('forbidden protocol', { status: 403 })
        }
        const proxiedUrl = normalizeXimalayaAudioUrl(targetUrl.toString())
        const range = request.headers.get('range')
        try {
          let upstream: Response | null = null
          for (const profile of mediaHeaderProfiles(targetUrl)) {
            const headers = new Headers(profile.headers)
            if (range) headers.set('range', range)
            const response = await net.fetch(proxiedUrl, { headers, redirect: 'follow' })
            if (response.ok || response.status === 206) {
              upstream = response
              break
            }
            try {
              await response.body?.cancel()
            } catch {
              /* ignore */
            }
            upstream = response
          }
          if (!upstream) throw new Error('no header profile succeeded')
          const responseHeaders = new Headers()
          for (const name of ['content-type', 'content-length', 'accept-ranges', 'content-range', 'last-modified', 'etag']) {
            const value = upstream.headers.get(name)
            if (value) responseHeaders.set(name, value)
          }
          responseHeaders.set('access-control-allow-origin', '*')
          responseHeaders.set('cache-control', 'no-store')
          return new Response(upstream.body, { status: upstream.status, headers: responseHeaders })
        } catch (error) {
          console.error('[media-proxy] fetch failed', targetUrl.hostname, error)
          return new Response('upstream fetch failed', { status: 502 })
        }
      }

      if (url.hostname === 'cover') {
        const encoded = url.pathname.replace(/^\//, '')
        const fileName = decodeURIComponent(encoded)
        if (!fileName || fileName !== basename(fileName)) {
          return new Response('forbidden', { status: 403 })
        }
        const coverPath = join(coverCache.dir, fileName)
        if (!existsSync(coverPath)) return new Response('not found', { status: 404 })
        return await net.fetch(pathToFileURL(coverPath).toString())
      }

      const encodedPath = url.pathname.replace(/^\//, '')
      const filePath = decodeURIComponent(encodedPath)
      if (!filePath) return new Response('missing path', { status: 400 })
      if (!isAllowedLocalFile(store, filePath, [app.getPath('userData')])) {
        return new Response('forbidden', { status: 403 })
      }
      const resolved = resolve(filePath)
      if (!existsSync(resolved)) return new Response('not found', { status: 404 })

      const stats = statSync(resolved)
      const ext = resolved.toLowerCase().split('.').pop() ?? ''
      const mime =
        ext === 'mp3'
          ? 'audio/mpeg'
          : ext === 'm4a' || ext === 'mp4' || ext === 'm4b'
            ? 'audio/mp4'
            : ext === 'flac'
              ? 'audio/flac'
              : ext === 'ogg' || ext === 'opus'
                ? 'audio/ogg'
                : ext === 'wav'
                  ? 'audio/wav'
                  : 'application/octet-stream'

      let sniffedMime = mime
      try {
        const fd = openSync(resolved, 'r')
        const head = Buffer.alloc(16)
        const read = readSync(fd, head, 0, 16, 0)
        closeSync(fd)
        sniffedMime = sniffAudioMime(head.subarray(0, read), mime)
      } catch {
        /* ignore */
      }
      const response = await net.fetch(pathToFileURL(resolved).toString())
      const headers = new Headers(response.headers)
      headers.set('Content-Type', sniffedMime)
      headers.set('Content-Length', String(stats.size))
      headers.set('Accept-Ranges', 'bytes')
      headers.set('Access-Control-Allow-Origin', '*')
      return new Response(response.body, { status: response.status, headers })
    } catch (error) {
      console.error('[protocol] shiyin-media 失败', error)
      return new Response('bad request', { status: 400 })
    }
  })
}
