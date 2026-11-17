import { describe, expect, it } from 'vitest'
import {
  TranscriptionAbortError,
  TranscriptionService,
  type RecognizedChunk,
  type VadSegment
} from '../src/main/transcribe/service'

function makeService(options: {
  segments?: VadSegment[]
  chunks?: RecognizedChunk[]
  onProgress?: (event: { phase: string; progress: number }) => void
  failOn?: number
} = {}): TranscriptionService {
  const segments = options.segments ?? [
    { startSec: 0, samples: new Float32Array(16000) },
    { startSec: 10, samples: new Float32Array(16000) }
  ]
  const chunks = options.chunks ?? [
    { tokens: ['你', '好', '。'], timestamps: [0.1, 0.4, 0.9], text: '你好。' },
    { tokens: ['再', '见', '。'], timestamps: [0.2, 0.6, 0.9], text: '再见。' }
  ]
  let calls = 0
  return new TranscriptionService({
    vad: { split: () => segments },
    recognizer: {
      recognize: () => {
        const index = calls
        calls += 1
        if (options.failOn === index) throw new Error('recognizer failed')
        return chunks[Math.min(index, chunks.length - 1)]
      }
    },
    onProgress: options.onProgress as never,
    now: () => 1000
  })
}

describe('本地转写编排（REQ-06-001/06-002）', () => {
  it('切段→识别→合并：cue 带段偏移且顺序正确', async () => {
    const result = await makeService().transcribe({ samples: new Float32Array(16000 * 20), sampleRate: 16000 })
    expect(result.segments).toBe(2)
    expect(result.durationSec).toBe(20)
    expect(result.cues.map((cue) => cue.text)).toEqual(['你好', '再见'])
    expect(result.cues[0].start).toBeCloseTo(0.1, 3)
    expect(result.cues[1].start).toBeCloseTo(10.2, 3)
    expect(result.text).toBe('你好\n再见')
  })

  it('进度事件单调递增且以 done 结束', async () => {
    const events: Array<{ phase: string; progress: number }> = []
    const service = makeService({ onProgress: (event) => events.push(event) })
    await service.transcribe({ samples: new Float32Array(16000 * 20), sampleRate: 16000 })
    expect(events[0]).toMatchObject({ phase: 'vad', progress: 0.1 })
    expect(events[events.length - 1]).toMatchObject({ phase: 'done', progress: 1 })
    for (let index = 1; index < events.length; index += 1) {
      expect(events[index].progress).toBeGreaterThanOrEqual(events[index - 1].progress)
    }
  })

  it('没有语音段时返回空 cues（不产生空文件/伪数据）', async () => {
    const result = await makeService({ segments: [] }).transcribe({ samples: new Float32Array(0), sampleRate: 16000 })
    expect(result.cues).toEqual([])
    expect(result.text).toBe('')
    expect(result.segments).toBe(0)
  })

  it('取消信号在切段/识别期间生效并抛 AbortError', async () => {
    const controller = new AbortController()
    const service = new TranscriptionService({
      vad: { split: () => [{ startSec: 0, samples: new Float32Array(16000) }] },
      recognizer: {
        recognize: () => {
          controller.abort()
          return { tokens: ['好'], timestamps: [0], text: '好' }
        }
      }
    })
    await expect(service.transcribe({ samples: new Float32Array(16000), sampleRate: 16000, signal: controller.signal })).rejects.toBeInstanceOf(
      TranscriptionAbortError
    )
  })

  it('识别器异常向上传播（调用方决定是否缓存失败结果）', async () => {
    await expect(
      makeService({ failOn: 1 }).transcribe({ samples: new Float32Array(16000 * 20), sampleRate: 16000 })
    ).rejects.toThrow('recognizer failed')
  })

  it('非法输入直接失败（invalid sampleRate/类型）', async () => {
    await expect(makeService().transcribe({ samples: new Float32Array(0), sampleRate: 0 })).rejects.toThrow('无效的音频输入')
    await expect(
      makeService().transcribe({ samples: [] as unknown as Float32Array, sampleRate: 16000 })
    ).rejects.toThrow('无效的音频输入')
  })
})
