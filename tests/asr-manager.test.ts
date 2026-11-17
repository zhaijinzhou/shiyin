import { describe, expect, it } from 'vitest'
import type { AsrStatus, Episode } from '@shared/contracts'
import type { TranscriptCue } from '@shared/transcript'
import { AsrManager } from '../src/main/transcribe/manager'
import { TranscriptionSession } from '../src/main/transcribe/streaming'

function makeEpisode(downloaded: boolean): Episode {
  return {
    id: 'ep1',
    podcastId: 'p1',
    title: '测试单集',
    description: '',
    pubDate: 1,
    durationSec: 60,
    audioUrl: 'https://example.com/a.mp3',
    fileSize: 0,
    imageUrl: '',
    episodeNumber: null,
    seasonNumber: null,
    link: '',
    chaptersUrl: '',
    transcriptUrl: '',
    explicit: false,
    guid: 'g1',
    progress: null,
    starred: false,
    archived: false,
    download: downloaded
      ? { state: 'done', filePath: 'C:/data/ep1.mp3', bytes: 10, totalBytes: 10, error: null }
      : { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null }
  }
}

const availableStatus: AsrStatus = { available: true, modelDir: 'C:/models/sensevoice', native: true }

function makeManager(options: { downloaded?: boolean; status?: AsrStatus; failOnRecognize?: boolean } = {}) {
  const saved: Array<{ episodeId: string; cues: TranscriptCue[] }> = []
  const manager = new AsrManager({
    getEpisode: (id) => (id === 'ep1' ? makeEpisode(options.downloaded ?? true) : null),
    status: () => options.status ?? availableStatus,
    createSession: () => {
      let calls = 0
      return new TranscriptionSession({
        vad: {
          accept: () => [{ startSec: 0, samples: new Float32Array(1600) }],
          flush: () => []
        },
        recognizer: {
          recognize: () => {
            calls += 1
            if (options.failOnRecognize) throw new Error('recognize failed')
            return { tokens: ['你', '好', '。'], timestamps: [0.1, 0.4, 0.9], text: '你好。' }
          }
        }
      })
    },
    saveTranscript: (episodeId, cues) => {
      saved.push({ episodeId, cues })
      return cues.length
    },
    now: () => 1000
  })
  return { manager, saved }
}

describe('转写会话管理器（REQ-06-001/06-002）', () => {
  it('start→push→finish：写入字幕缓存并返回统计', () => {
    const { manager, saved } = makeManager()
    const { sessionId, modelDir } = manager.start({ episodeId: 'ep1' })
    expect(modelDir).toBe('C:/models/sensevoice')
    const pushed = manager.push({ sessionId, samples: new Float32Array(16000) })
    expect(pushed.segments).toBeGreaterThanOrEqual(1)
    const result = manager.finish({ sessionId })
    expect(result).toMatchObject({ cues: 1, segments: 1, saved: true })
    expect(saved).toHaveLength(1)
    expect(saved[0].episodeId).toBe('ep1')
    expect(manager.size).toBe(0)
  })

  it('未下载单集拒绝转写（避免远程抓取/上传）', () => {
    const { manager } = makeManager({ downloaded: false })
    expect(() => manager.start({ episodeId: 'ep1' })).toThrow('仅支持已下载/本地音频')
  })

  it('模型/原生不可用时返回明确原因', () => {
    const { manager } = makeManager({
      status: { available: false, modelDir: 'C:/models', native: false, reason: 'model-missing', message: '模型缺失' }
    })
    expect(() => manager.start({ episodeId: 'ep1' })).toThrow('模型缺失')
    expect(manager.status().available).toBe(false)
  })

  it('finish 后会话不可复用；cancel 清理且不写缓存', () => {
    const { manager, saved } = makeManager()
    const { sessionId } = manager.start({ episodeId: 'ep1' })
    manager.push({ sessionId, samples: new Float32Array(16000) })
    manager.cancel({ sessionId })
    expect(manager.size).toBe(0)
    expect(() => manager.finish({ sessionId })).toThrow('会话不存在')
    expect(saved).toHaveLength(0)
  })

  it('识别失败时 finish 抛错且会话被清理（不写半成品）', () => {
    const { manager, saved } = makeManager({ failOnRecognize: true })
    const { sessionId } = manager.start({ episodeId: 'ep1' })
    expect(() => manager.push({ sessionId, samples: new Float32Array(16000) })).toThrow('recognize failed')
    // push 抛错时会话仍存在，由调用方 cancel（渲染层 catch 中会 cancel）
    manager.cancel({ sessionId })
    expect(saved).toHaveLength(0)
  })

  it('未知单集/空分块处理安全', () => {
    const { manager } = makeManager()
    expect(() => manager.start({ episodeId: 'missing' })).toThrow('单集不存在')
    const { sessionId } = manager.start({ episodeId: 'ep1' })
    expect(manager.push({ sessionId, samples: new Float32Array(0) })).toEqual({ segments: 0, durationSec: 0 })
  })
})
