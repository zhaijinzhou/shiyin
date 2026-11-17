import { describe, expect, it } from 'vitest'
import { encodeWav, sliceChannels } from '../src/shared/wav'

function readHeader(bytes: Uint8Array): {
  riff: string
  wave: string
  fmt: string
  channels: number
  sampleRate: number
  bits: number
  dataSize: number
} {
  const view = new DataView(bytes.buffer)
  const str = (offset: number): string => String.fromCharCode(...bytes.subarray(offset, offset + 4))
  return {
    riff: str(0),
    wave: str(8),
    fmt: str(12),
    channels: view.getUint16(22, true),
    sampleRate: view.getUint32(24, true),
    bits: view.getUint16(34, true),
    dataSize: view.getUint32(40, true)
  }
}

describe('WAV 编码（REQ-07-003 音频片段导出）', () => {
  it('单声道 16-bit WAV 头部字段正确', () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1])
    const bytes = encodeWav({ sampleRate: 16000, channels: [samples] })
    const header = readHeader(bytes)
    expect(header).toMatchObject({ riff: 'RIFF', wave: 'WAVE', fmt: 'fmt ', channels: 1, sampleRate: 16000, bits: 16 })
    expect(header.dataSize).toBe(4 * 2)
    expect(bytes.length).toBe(44 + 8)
  })

  it('立体声交错写入（帧内 L/R 顺序）', () => {
    const left = new Float32Array([1, 0])
    const right = new Float32Array([-1, 0])
    const bytes = encodeWav({ sampleRate: 44100, channels: [left, right] })
    const view = new DataView(bytes.buffer)
    expect(view.getUint16(22, true)).toBe(2)
    expect(view.getUint32(28, true)).toBe(44100 * 2 * 2)
    expect(view.getInt16(44, true)).toBe(0x7fff)
    expect(view.getInt16(46, true)).toBe(-0x8000)
  })

  it('超出 [-1,1] 的采样被削波，避免溢出', () => {
    const bytes = encodeWav({ sampleRate: 8000, channels: [new Float32Array([2, -3])] })
    const view = new DataView(bytes.buffer)
    expect(view.getInt16(44, true)).toBe(0x7fff)
    expect(view.getInt16(46, true)).toBe(-0x8000)
  })

  it('非法输入抛错（空声道/无采样/非法采样率）', () => {
    expect(() => encodeWav({ sampleRate: 0, channels: [new Float32Array([0])] })).toThrow('无效采样率')
    expect(() => encodeWav({ sampleRate: 16000, channels: [] })).toThrow('没有音频声道')
    expect(() => encodeWav({ sampleRate: 16000, channels: [new Float32Array(0)] })).toThrow('音频为空')
    expect(() => encodeWav({ sampleRate: 16000, channels: [new Float32Array(1), new Float32Array(1), new Float32Array(1)] })).toThrow(
      '最多支持双声道'
    )
  })

  it('切片按采样率截取区间并处理边界', () => {
    const channel = new Float32Array(16000 * 3).map((_, index) => index)
    const [slice] = sliceChannels([channel], 16000, 1, 2)
    expect(slice.length).toBe(16000)
    expect(slice[0]).toBe(16000)
    expect(() => sliceChannels([channel], 16000, 2, 2)).toThrow('片段区间无效')
    const [clamped] = sliceChannels([channel], 16000, -1, 0.5)
    expect(clamped[0]).toBe(0)
  })
})
