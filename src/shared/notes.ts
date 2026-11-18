import type { Episode, Note, Podcast } from './contracts'
import { formatDuration } from './media'

/**
 * 时间戳笔记的 Markdown 导出（REQ-07-004 的笔记部分）。
 *
 * - 单集导出：YAML front-matter + 单集元信息 + 按时间排序的笔记列表；
 * - 全库导出：按节目分组，每个单集一个小节。
 * 时间戳既显示为可读文本，也生成 `#t=<秒>` 链接（Media Fragments 风格），
 * 便于在知识库中点击后回到对应位置（由播放器/外部实现解析）。
 */

export interface EpisodeMarkdownInput {
  podcast?: Podcast | null
  episode: Episode
  notes: Note[]
  /** 导出时间（ISO 字符串）。 */
  exportedAt: string
}

function escapeYaml(value: string): string {
  return value.replace(/"/g, '\\"').replace(/\r?\n/g, ' ')
}

function timestampLink(seconds: number): string {
  return `#t=${Math.max(0, Math.round(seconds))}`
}

function formatFrontMatter(input: EpisodeMarkdownInput): string {
  const lines = [
    '---',
    `title: "${escapeYaml(input.episode.title)}"`,
    `podcast: "${escapeYaml(input.podcast?.title ?? '')}"`,
    `episode_id: "${input.episode.id}"`,
    `guid: "${escapeYaml(input.episode.guid)}"`,
    `published: "${new Date(input.episode.pubDate || 0).toISOString()}"`,
    `exported: "${input.exportedAt}"`,
    `note_count: ${input.notes.length}`,
    '---',
    ''
  ]
  return lines.join('\n')
}

function sortNotes(notes: Note[]): Note[] {
  return [...notes].sort((a, b) => a.positionSec - b.positionSec || a.createdAt - b.createdAt)
}

function formatNoteLine(note: Note): string {
  const time = formatDuration(note.positionSec, 'zh-CN')
  const tags = note.tags.length > 0 ? ` ${note.tags.map((tag) => `#${tag}`).join(' ')}` : ''
  const text = note.text.replace(/\n/g, ' ').trim()
  const line = `- [${time}](${timestampLink(note.positionSec)}) ${text}${tags}`
  if (note.quoteText) {
    const start = formatDuration(note.quoteStartSec ?? note.positionSec, 'zh-CN')
    const end = formatDuration(note.quoteEndSec ?? note.positionSec, 'zh-CN')
    return `${line}\n  > 引用（${start}–${end}）：${note.quoteText.replace(/\n/g, ' ').trim()}`
  }
  return line
}

/** 单集笔记导出为 Markdown（含 front-matter 与时间戳链接）。 */
export function formatEpisodeNotesMarkdown(input: EpisodeMarkdownInput): string {
  const body: string[] = [formatFrontMatter(input)]
  body.push(`# ${input.episode.title}`, '')
  if (input.podcast) body.push(`来源节目：${input.podcast.title}`, '')
  if (input.episode.link) body.push(`节目链接：${input.episode.link}`, '')
  body.push('## 笔记', '')
  const notes = sortNotes(input.notes)
  if (notes.length === 0) body.push('_（没有笔记）_')
  else for (const note of notes) body.push(formatNoteLine(note))
  body.push('')
  return body.join('\n')
}

/** 全库笔记导出为 Markdown（按节目/单集分组；缺失来源的笔记标注为「来源不可用」）。 */
export function formatAllNotesMarkdown(input: {
  podcasts: Podcast[]
  episodes: Episode[]
  notes: Note[]
  exportedAt: string
}): string {
  const podcastById = new Map(input.podcasts.map((podcast) => [podcast.id, podcast]))
  const episodeById = new Map(input.episodes.map((episode) => [episode.id, episode]))
  const lines: string[] = [
    '---',
    `title: "拾音笔记导出"`,
    `exported: "${input.exportedAt}"`,
    `note_count: ${input.notes.length}`,
    '---',
    '',
    '# 拾音笔记',
    ''
  ]
  const groups = new Map<string, Note[]>()
  for (const note of input.notes) {
    const list = groups.get(note.episodeId) ?? []
    list.push(note)
    groups.set(note.episodeId, list)
  }
  const ordered = [...groups.entries()].sort((a, b) => {
    const episodeA = episodeById.get(a[0])
    const episodeB = episodeById.get(b[0])
    return (episodeB?.pubDate ?? 0) - (episodeA?.pubDate ?? 0)
  })
  if (ordered.length === 0) lines.push('_（没有笔记）_', '')
  for (const [episodeId, notes] of ordered) {
    const episode = episodeById.get(episodeId)
    const podcast = episode ? podcastById.get(episode.podcastId) : podcastById.get(notes[0].podcastId)
    lines.push(`## ${episode ? episode.title : '来源不可用'}`, '')
    if (podcast) lines.push(`节目：${podcast.title}`)
    if (!episode) lines.push('> 来源单集已不存在（笔记保留）。')
    lines.push('')
    for (const note of sortNotes(notes)) lines.push(formatNoteLine(note))
    lines.push('')
  }
  return lines.join('\n')
}

/**
 * Obsidian 文件夹导出的文件名（REQ-07-004）：
 * `YYYY-MM-DD - 节目 - 单集.md`，去除 Windows 非法字符，限制长度；重名时追加序号。
 */
export function obsidianFileName(
  episode: Episode,
  podcast: Podcast | null | undefined,
  exportedAt: string,
  used: Set<string> = new Set()
): string {
  const date = new Date(exportedAt)
  const stamp = Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : 'unknown-date'
  const sanitize = (value: string): string =>
    value
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80)
  const parts = [stamp, podcast?.title ?? '', episode.title]
    .map(sanitize)
    .filter((part) => part.length > 0)
  const base = parts.join(' - ') || episode.id
  let candidate = `${base}.md`
  let index = 2
  while (used.has(candidate)) {
    candidate = `${base} (${index}).md`
    index += 1
  }
  used.add(candidate)
  return candidate
}
