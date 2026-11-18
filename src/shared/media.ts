import type { Episode } from './contracts'
import { translate } from './i18n'

/**
 * 本地音频播放地址（ADR-004）。
 *
 * 已完成下载的单集走主进程注册的 `shiyin-media://` 自定义协议
 * （只允许读取下载目录内的文件），未下载的走原始 https 地址。
 */
export function audioSrcFor(episode: Episode): string {
  if (episode.download.state === 'done' && episode.download.filePath) {
    return `shiyin-media://local/${encodeURIComponent(episode.download.filePath)}`
  }
  return normalizeXimalayaAudioUrl(episode.audioUrl)
}

/** 界面展示用时长/大小格式化。 */
/**
 * 按文件头嗅探音频 MIME：下载文件扩展名可能与真实容器不一致
 * （例如 CDN 返回 m4a/FLAC 但 URL 无扩展名被存成 .mp3），导致 <audio> 解码失败（错误码 3）。
 */
export function sniffAudioMime(head: Uint8Array, fallback: string): string {
  const bytes = head.subarray(0, 12)
  const ascii = (start: number, length: number): string =>
    String.fromCharCode(...bytes.subarray(start, start + length))
  if (ascii(0, 3) === 'ID3') return 'audio/mpeg'
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return 'audio/mpeg'
  if (ascii(4, 4) === 'ftyp') return 'audio/mp4'
  if (ascii(0, 4) === 'fLaC') return 'audio/flac'
  if (ascii(0, 4) === 'OggS') return 'audio/ogg'
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WAVE') return 'audio/wav'
  return fallback
}

export function formatDuration(seconds: number, _locale: 'zh-CN' | 'en-US' = 'zh-CN'): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '--:--'
  const total = Math.round(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  const pad = (value: number): string => `${value}`.padStart(2, '0')
  if (hours > 0) return `${hours}:${pad(minutes)}:${pad(secs)}`
  return `${minutes}:${pad(secs)}`
}

/** 收听时长的人话格式：1 小时 12 分 / 3 分钟（按语言本地化）。 */
export function formatListened(seconds: number, locale: 'zh-CN' | 'en-US' = 'zh-CN'): string {
  const total = Math.max(0, Math.round(seconds))
  if (total < 60) return translate(locale, 'time.seconds', { n: total })
  const hours = Math.floor(total / 3600)
  const minutes = Math.round((total % 3600) / 60)
  if (hours > 0) return translate(locale, 'time.hoursMinutes', { h: hours, m: minutes })
  return translate(locale, 'time.minutes', { n: minutes })
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / Math.pow(1024, index)
  return `${value >= 100 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`
}

/** 相对时间：今天 / 昨天 / N 天前 / 日期。 */
export function formatRelativeDate(timestamp: number, now = Date.now(), locale: 'zh-CN' | 'en-US' = 'zh-CN'): string {
  if (!timestamp) return ''
  const diff = now - timestamp
  const day = 24 * 60 * 60 * 1000
  const startOfToday = new Date(now).setHours(0, 0, 0, 0)
  const date = new Date(timestamp)
  if (timestamp >= startOfToday) {
    return locale === 'zh-CN' ? '今天' : 'Today'
  }
  if (timestamp >= startOfToday - day) return locale === 'zh-CN' ? '昨天' : 'Yesterday'
  if (diff < 30 * day) {
    const days = Math.floor((now - timestamp) / day)
    return locale === 'zh-CN' ? `${days} 天前` : `${days} days ago`
  }
  return `${date.getFullYear()}/${`${date.getMonth() + 1}`.padStart(2, '0')}/${`${date.getDate()}`.padStart(2, '0')}`
}

/** 远程音频代理（主进程转发，附带浏览器 UA/Referer；避免源站 403 → 错误码 4）。 */
export const REMOTE_MEDIA_PREFIX = 'shiyin-media://remote/'

export function remoteMediaSrc(originalUrl: string): string {
  if (!originalUrl) return ''
  return `${REMOTE_MEDIA_PREFIX}${encodeURIComponent(originalUrl)}`
}

export function isRemoteMediaSrc(src: string): boolean {
  return src.startsWith(REMOTE_MEDIA_PREFIX)
}

export function decodeRemoteMediaSrc(src: string): string {
  return isRemoteMediaSrc(src) ? decodeURIComponent(src.slice(REMOTE_MEDIA_PREFIX.length)) : src
}

/**
 * 喜马拉雅 RSS enclosure 兼容：
 * - URL 常形如 `https://jt.ximalaya.com//<file>.m4a?...&jt=<CDN直链>`；
 * - 网关路径可能因双斜杠/防盗链返回 403，优先使用 `jt` 参数中的直链；
 * - 无 `jt` 时折叠路径中的重复斜杠。
 */
export function normalizeXimalayaAudioUrl(raw: string): string {
  if (!raw) return raw
  try {
    const url = new URL(raw)
    if (!/(^|\.)(ximalaya|xmcdn)\.com$/i.test(url.hostname)) return raw
    const direct = url.searchParams.get('jt') || url.searchParams.get('url')
    if (direct) {
      try {
        const directUrl = new URL(direct)
        if (directUrl.protocol === 'http:' || directUrl.protocol === 'https:') return directUrl.toString()
      } catch {
        /* ignore invalid direct url */
      }
    }
    url.pathname = url.pathname.replace(/\/{2,}/g, '/')
    return url.toString()
  } catch {
    return raw
  }
}

/** 是否为 HLS 流（.m3u8 / type|format=m3u8）；当前版本不支持播放，仅用于明确提示。 */
export function isHlsUrl(raw: string): boolean {
  if (!raw) return false
  try {
    const url = new URL(raw)
    return /\.m3u8$/i.test(url.pathname) || /(^|[?&])(type|format)=m3u8/i.test(url.search)
  } catch {
    return /\.m3u8(\?|$)/i.test(raw)
  }
}
