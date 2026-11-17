import { useState } from 'react'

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
  const label = (alt || '?').trim()
  const initial = label.slice(0, 1).toUpperCase()
  const hue = hueFor(label)
  const showImage = Boolean(src) && !failed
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
          src={src}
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
