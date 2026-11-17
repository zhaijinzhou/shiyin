import type { Episode, Note, Podcast } from './contracts'

/**
 * 分享卡片（REQ-07-008）：把一条笔记（通常是摘录）渲染成可分享的图片。
 *
 * 采用 SVG 而不是 Canvas：
 * - 纯字符串生成，可在主进程/测试中生成（无需 DOM 或原生画布依赖）；
 * - 保存为 `.svg` 图片（矢量、体积小），可直接拖入聊天/笔记软件；
 * - 只包含用户自己的文字与出处，不包含任何音频内容（符合授权边界）。
 */
export interface ShareCardInput {
  note: Note
  episode: Episode
  podcast?: Podcast | null
  theme?: 'dark' | 'light'
  accent?: string
  /** 导出时间（ISO）。 */
  exportedAt: string
  /** 卡片逻辑尺寸（正方形）。 */
  size?: number
}

const FONT_STACK = "'Microsoft YaHei', 'PingFang SC', 'Noto Sans CJK SC', 'Segoe UI', sans-serif"

/** XML 转义（文本节点）。 */
export function escapeXml(value: string): string {
  return (value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escapeAttr(value: string): string {
  return escapeXml(value).replace(/\n/g, ' ')
}

/**
 * 按「估算字宽」折行：中日韩字符按 1 个字号宽度，英文/数字按 0.55 估算。
 * 返回 tspan 行数组（不含 XML 标记）。
 */
export function wrapCardText(text: string, maxUnits: number, maxLines = 6): string[] {
  const lines: string[] = []
  const chars = Array.from(text.replace(/\s+/g, ' ').trim())
  let current = ''
  let units = 0
  for (const char of chars) {
    const width = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(char) ? 1 : 0.55
    if (units + width > maxUnits && current) {
      lines.push(current)
      current = ''
      units = 0
      if (lines.length >= maxLines) break
    }
    current += char
    units += width
  }
  if (current && lines.length < maxLines) lines.push(current)
  if (lines.length === maxLines && chars.length > lines.join('').length) {
    const last = lines[lines.length - 1]
    lines[lines.length - 1] = `${last.slice(0, Math.max(1, last.length - 1))}…`
  }
  return lines.length > 0 ? lines : ['']
}

function palette(theme: 'dark' | 'light'): { bg: string; text: string; dim: string; line: string } {
  if (theme === 'light') return { bg: '#f7f7f9', text: '#1b1b1f', dim: '#6b6b75', line: '#e2e2e8' }
  return { bg: '#0f1115', text: '#f2f3f5', dim: '#9aa0aa', line: '#262a31' }
}

function formatTime(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  const pad = (value: number): string => `${value}`.padStart(2, '0')
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(secs)}` : `${minutes}:${pad(secs)}`
}

/** 生成 SVG 分享卡片文本（纯函数，可直接单测）。 */
export function buildShareCardSvg(input: ShareCardInput): string {
  const size = input.size ?? 1080
  const theme = input.theme ?? 'dark'
  const accent = input.accent || '#6c8cff'
  const colors = palette(theme)
  const quote = input.note.quoteText || input.note.text
  const lines = wrapCardText(quote, 24, 6)
  const fontSize = size * 0.052
  const lineHeight = fontSize * 1.55
  const startY = size * 0.42
  const podcastTitle = input.podcast?.title ?? '来源不可用'
  const tags = input.note.tags.length > 0 ? input.note.tags.map((tag) => `#${tag}`).join('  ') : ''
  const stamp = formatTime(input.note.quoteStartSec ?? input.note.positionSec)

  const tspan = lines
    .map((line, index) => `<tspan x="${size * 0.08}" y="${Math.round(startY + index * lineHeight)}">${escapeXml(line)}</tspan>`)
    .join('')

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${escapeAttr(quote)}">
  <defs>
    <linearGradient id="cardGlow" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${escapeAttr(accent)}" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="${escapeAttr(accent)}" stop-opacity="0.02"/>
    </linearGradient>
  </defs>
  <rect width="${size}" height="${size}" rx="${Math.round(size * 0.03)}" fill="${colors.bg}"/>
  <rect width="${size}" height="${size}" rx="${Math.round(size * 0.03)}" fill="url(#cardGlow)"/>
  <rect x="${size * 0.08}" y="${size * 0.2}" width="${size * 0.045}" height="${Math.round(size * 0.012)}" fill="${escapeAttr(accent)}"/>
  <text x="${size * 0.08}" y="${size * 0.165}" font-family="${FONT_STACK}" font-size="${Math.round(size * 0.026)}" fill="${escapeAttr(accent)}" letter-spacing="2">${escapeXml('拾音 · 播客摘录')}</text>
  <text font-family="${FONT_STACK}" font-size="${Math.round(fontSize)}" fill="${colors.text}" font-weight="600">${tspan}</text>
  <line x1="${size * 0.08}" y1="${size - size * 0.2}" x2="${size * 0.92}" y2="${size - size * 0.2}" stroke="${colors.line}" stroke-width="2"/>
  <text x="${size * 0.08}" y="${size - size * 0.145}" font-family="${FONT_STACK}" font-size="${Math.round(size * 0.028)}" fill="${colors.text}">${escapeXml(podcastTitle)}</text>
  <text x="${size * 0.08}" y="${size - size * 0.105}" font-family="${FONT_STACK}" font-size="${Math.round(size * 0.024)}" fill="${colors.dim}">${escapeXml(input.episode.title)} · ${escapeXml(stamp)}</text>
  <text x="${size * 0.08}" y="${size - size * 0.065}" font-family="${FONT_STACK}" font-size="${Math.round(size * 0.022)}" fill="${escapeAttr(accent)}">${escapeXml(tags)}</text>
  <text x="${size * 0.92}" y="${size - size * 0.065}" text-anchor="end" font-family="${FONT_STACK}" font-size="${Math.round(size * 0.02)}" fill="${colors.dim}">${escapeXml(input.exportedAt.slice(0, 10))}</text>
</svg>
`
}

/** 卡片预览用的 data URI。 */
export function buildShareCardDataUri(input: ShareCardInput): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(buildShareCardSvg(input))}`
}
