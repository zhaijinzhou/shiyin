import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { TranscriptResult } from '@shared/contracts'
import type { TranscriptService } from '../src/main/transcript-service'
import { ChapterService } from '../src/main/chapter-service'

const tempDirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'shiyin-chapters-'))
  tempDirs.push(dir)
  return dir
}
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop() as string, { recursive: true, force: true })
})

function makeTranscripts(hasCues = true): TranscriptService {
  const result: TranscriptResult = {
    episodeId: 'ep1',
    source: 'cache',
    format: 'json',
    episodeTitle: '单集',
    podcastTitle: '节目',
    cues: hasCues
      ? [
          { start: 0, end: 5, text: '开场白' },
          { start: 5, end: 10, text: '继续' },
          { start: 30, end: 35, text: '长停顿后的新话题' }
        ]
      : []
  }
  return { load: async () => result } as unknown as TranscriptService
}

describe('自动章节服务（REQ-06-008）', () => {
  it('从字幕生成章节并持久化，get 可读回', async () => {
    const dir = tempDir()
    const service = new ChapterService({ transcripts: makeTranscripts(), dir })
    const generated = await service.generate({ episodeId: 'ep1' })
    expect(generated.chapters.length).toBeGreaterThanOrEqual(2)
    const stored = service.get('ep1')
    expect(stored).toEqual(generated.chapters)
  })

  it('无字幕/空字幕时抛错且不写文件', async () => {
    const dir = tempDir()
    const service = new ChapterService({ transcripts: makeTranscripts(false), dir })
    await expect(service.generate({ episodeId: 'ep2' })).rejects.toThrow('字幕内容不足以生成章节')
    expect(service.get('ep2')).toEqual([])
  })

  it('字幕加载失败时给出可读错误', async () => {
    const dir = tempDir()
    const service = new ChapterService({
      transcripts: { load: async () => { throw new Error('no transcript') } } as unknown as TranscriptService,
      dir
    })
    await expect(service.generate({ episodeId: 'ep3' })).rejects.toThrow('没有可用字幕')
  })

  it('支持生成参数（目标长度）并忽略损坏缓存', async () => {
    const dir = tempDir()
    const service = new ChapterService({ transcripts: makeTranscripts(), dir })
    const generated = await service.generate({ episodeId: 'ep4', options: { targetSec: 5, minSec: 1, maxChapters: 2 } })
    expect(generated.chapters.length).toBeLessThanOrEqual(2)
    require('node:fs').writeFileSync(join(dir, 'ep4.json'), '{broken')
    expect(service.get('ep4')).toEqual([])
  })
})
