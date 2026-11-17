import { useEffect, useState } from 'react'
import { api } from '../lib/api'

/** 同一 URL 的缓存解析结果（避免重复 IPC）；null 表示缓存失败，回退远程 URL。 */
const coverCache = new Map<string, string | null>()

/**
 * 封面图：
 * - 正常显示远程/本地图片；
 * - 加载失败时退化为「首字母 + 稳定色相渐变」，避免破图（离线也有辨识度）。
 */
export function CoverImage({
  src,
  alt,
  size = 64,
  radius = 10,
  className = ''
}: {
  src: string
  alt: string
  size?: number
  radius?: number
  className?: string
}): JSX.Element {
  const [failed, setFailed] = useState(false)
  const [cachedSrc, setCachedSrc] = useState<string | null>(null)
  useEffect(() => {
    setFailed(false)
    if (!src || !/^https?:/i.test(src)) {
      setCachedSrc(null)
      return
    }
    if (coverCache.has(src)) {
      setCachedSrc(coverCache.get(src) ?? null)
      return
    }
    let cancelled = false
    void api.covers
      .resolve({ url: src })
      .then((resolved) => {
        coverCache.set(src, resolved)
        if (!cancelled) setCachedSrc(resolved)
      })
      .catch(() => {
        coverCache.set(src, null)
        if (!cancelled) setCachedSrc(null)
      })
    return () => {
      cancelled = true
    }
  }, [src])

  const label = (alt || '?').trim()
  const initial = label.slice(0, 1).toUpperCase()
  const hue = hueFor(label)
  const effectiveSrc = cachedSrc ?? src
  const showImage = Boolean(effectiveSrc) && !failed
  return (
    <div
      className={`cover ${className}`}
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        background: showImage ? undefined : `linear-gradient(135deg, hsl(${hue} 46% 32%), hsl(${(hue + 46) % 360} 52% 18%))`
      }}
      aria-label={alt}
      role="img"
    >
      {showImage ? (
        <img
          src={effectiveSrc}
          alt={alt}
          loading="lazy"
          draggable={false}
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="cover-fallback" style={{ fontSize: Math.max(14, size * 0.4) }}>
          {initial}
        </span>
      )}
    </div>
  )
}

function hueFor(value: string): number {
  let hash = 0
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) % 360
  }
  return hash
}
