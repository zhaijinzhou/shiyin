import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { TranscriptionSession, type StreamingVad } from '../src/main/transcribe/streaming'
import { getAsrStatus, resolveAsrModelPaths } from '../src/main/transcribe/sherpa'
import type { VadSegment } from '../src/main/transcribe/service'

const tempDirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'shiyin-asr-'))
  tempDirs.push(dir)
  return dir
}
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop() as string, { recursive: true, force: true })
})

function fakeSession(options: { segmentsPerPush?: number[]; onProgress?: () => void } = {}) {
  const perPush = options.segmentsPerPush ?? [1, 1]
  let pushIndex = 0
  const vad: StreamingVad = {
    accept: (samples) => {
      const count = perPush[pushIndex] ?? 0
      pushIndex += 1
      return Array.from({ length: count }, (_, index): VadSegment => ({
        startSec: 10 * pushIndex + index,
        samples: new Float32Array(samples.length)
      }))
    },
    flush: () => [{ startSec: 100, samples: new Float32Array(16000) }]
  }
  const session = new TranscriptionSession({
    vad,
    recognizer: {
      recognize: () => ({ tokens: ['你', '好', '。'], timestamps: [0.1, 0.4, 0.9], text: '你好。' })
    },
    onProgress: options.onProgress
  })
  return session
}

describe('流式转写会话（REQ-06-001，内存有界）', () => {
  it('按块推送并立即识别闭合段，结束 flush 残余段', () => {
    const session = fakeSession({ segmentsPerPush: [1, 2] })
    session.push(new Float32Array(16000))
    session.push(new Float32Array(16000))
    const result = session.finish()
    // 1 + 2 + flush 1 = 4 段；第 2 段起点与第 3 段重叠 → cue 合并去重后 3 句
    expect(result.segments).toBe(4)
    expect(result.cues.length).toBe(3)
    expect(result.cues[0].text).toBe('你好')
    // 第 1 段起点在 10s（偏移正确传递）
    expect(result.cues[0].start).toBeCloseTo(10.1, 2)
    expect(result.cues[1].start).toBeCloseTo(20.1, 2)
    expect(result.durationSec).toBe(2)
  })

  it('进度回调包含段数与时长，且结束有最终回调', () => {
    const events: Array<{ segments: number; durationSec: number }> = []
    const session = fakeSession({ segmentsPerPush: [1, 1], onProgress: undefined })
    const withProgress = new TranscriptionSession({
      vad: { accept: () => [{ startSec: 0, samples: new Float32Array(16000) }], flush: () => [] },
      recognizer: { recognize: () => ({ tokens: ['好'], timestamps: [0], text: '好' }) },
      onProgress: (event) => events.push({ segments: event.segments, durationSec: event.durationSec })
    })
    withProgress.push(new Float32Array(16000))
    const result = withProgress.finish()
    expect(result.segments).toBe(1)
    expect(events.length).toBeGreaterThanOrEqual(2)
    expect(events[events.length - 1].segments).toBe(1)
    // 原 session 未 push，仅 flush 残余段 = 1 段
    expect(session.finish().segments).toBe(1)
  })

  it('空音频返回空结果（无段无句）', () => {
    const session = new TranscriptionSession({
      vad: { accept: () => [], flush: () => [] },
      recognizer: { recognize: () => ({ tokens: [], timestamps: [], text: '' }) }
    })
    const result = session.finish()
    expect(result.cues).toEqual([])
    expect(result.text).toBe('')
    expect(result.durationSec).toBe(0)
  })

  it('取消后拒绝继续推送/结束（避免写入半成品字幕）', () => {
    const session = fakeSession()
    session.push(new Float32Array(16000))
    session.abort()
    expect(() => session.push(new Float32Array(16000))).toThrow('转写会话已取消')
    expect(() => session.finish()).toThrow('转写会话已取消')
  })

  it('非法分块直接拒绝', () => {
    const session = fakeSession()
    expect(() => session.push([] as unknown as Float32Array)).toThrow('无效的音频分块')
  })
})

describe('模型/原生可用性（实验批，不随安装包分发）', () => {
  it('模型路径：默认 <userData>/models/sensevoice，环境变量可覆盖；缺失文件被列出', () => {
    const userData = tempDir()
    const empty = tempDir()
    const resolved = resolveAsrModelPaths({ userData, env: {} })
    expect(resolved.paths.modelDir).toBe(join(userData, 'models', 'sensevoice'))
    expect(resolved.missing.length).toBe(3)
    const overridden = resolveAsrModelPaths({ userData, env: { SHIYIN_ASR_MODEL_DIR: empty } as NodeJS.ProcessEnv })
    expect(overridden.paths.modelDir).toBe(empty)
  })

  it('模型齐全时 missing 为空', () => {
    const userData = tempDir()
    const modelDir = join(userData, 'models', 'sensevoice')
    mkdirSync(modelDir, { recursive: true })
    mkdirSync(join(modelDir, '..', 'silero'), { recursive: true })
    for (const name of ['model.int8.onnx', 'tokens.txt']) require('node:fs').writeFileSync(join(modelDir, name), 'x')
    require('node:fs').writeFileSync(join(modelDir, '..', 'silero', 'silero_vad.onnx'), 'x')
    const resolved = resolveAsrModelPaths({ userData, env: {} })
    expect(resolved.missing).toEqual([])
  })

  it('模型缺失时状态不可用且给出说明（原生模块有无都不崩溃）', () => {
    const userData = tempDir()
    const status = getAsrStatus({ userData, env: {} })
    expect(status.available).toBe(false)
    expect(status.modelDir).toContain('sensevoice')
    expect(status.message).toBeTruthy()
    expect(['model-missing', 'native-missing']).toContain(status.reason)
  })
})
