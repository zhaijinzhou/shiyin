import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { GeneratedChapter } from '@shared/chapters'
import { generateChapters, type ChapterOptions } from '@shared/chapters'
import { AppError } from './lib/errors'
import type { TranscriptService } from './transcript-service'

/**
 * 自动章节服务（REQ-06-008）。
 *
 * 章节由字幕时间轴启发式生成（见 shared/chapters），保存为
 * `<userData>/data/chapters/<episodeId>.json`（可选/可重建数据，不写 library.json）。
 * 复用字幕缓存/导入/网络字幕，所以任何有字幕的单集都能生成。
 */
export interface ChapterServiceDeps {
  transcripts: TranscriptService
  dir: string
}

interface ChapterFile {
  chapters: GeneratedChapter[]
  updatedAt: number
  source: 'generated'
}

export class ChapterService {
  private readonly deps: ChapterServiceDeps

  constructor(deps: ChapterServiceDeps) {
    this.deps = deps
    mkdirSync(deps.dir, { recursive: true })
  }

  async generate(input: { episodeId: string; options?: ChapterOptions }): Promise<{ chapters: GeneratedChapter[] }> {
    let transcript
    try {
      transcript = await this.deps.transcripts.load(input.episodeId)
    } catch (error) {
      throw new AppError('validation', '没有可用字幕，无法生成章节')
    }
    const chapters = generateChapters(transcript.cues, input.options)
    if (chapters.length === 0) throw new AppError('validation', '字幕内容不足以生成章节')
    const payload: ChapterFile = { chapters, updatedAt: Date.now(), source: 'generated' }
    writeFileSync(this.pathFor(input.episodeId), JSON.stringify(payload, null, 2), 'utf8')
    return { chapters }
  }

  get(episodeId: string): GeneratedChapter[] {
    const path = this.pathFor(episodeId)
    if (!existsSync(path)) return []
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as { chapters?: GeneratedChapter[] }
      if (!Array.isArray(parsed.chapters)) return []
      return parsed.chapters.filter(
        (chapter) => Number.isFinite(chapter.start) && Number.isFinite(chapter.end) && chapter.end > chapter.start
      )
    } catch {
      return []
    }
  }

  private pathFor(episodeId: string): string {
    return join(this.deps.dir, `${episodeId.replace(/[^\w-]/g, '_')}.json`)
  }
}
