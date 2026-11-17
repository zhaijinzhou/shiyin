import { describe, expect, it } from 'vitest'
import { VOICE_ENHANCE_BYPASS, VOICE_ENHANCE_ENABLED, resolveVoiceEnhance } from '../src/shared/voice-enhance'

describe('语音增强参数（REQ-04-003，轻量 DSP）', () => {
  it('启用时：高通在中低频、压缩比 >1、有少量补偿增益', () => {
    const params = resolveVoiceEnhance(true)
    expect(params.highpassHz).toBeGreaterThanOrEqual(60)
    expect(params.highpassHz).toBeLessThanOrEqual(150)
    expect(params.compressor.ratio).toBeGreaterThan(1)
    expect(params.compressor.thresholdDb).toBeLessThan(0)
    expect(params.makeupGain).toBeGreaterThan(1)
    expect(params.makeupGain).toBeLessThanOrEqual(1.3)
  })

  it('旁路时：压缩 1:1、无补偿增益，高通极低（近似全通）', () => {
    const params = resolveVoiceEnhance(false)
    expect(params.compressor.ratio).toBe(1)
    expect(params.makeupGain).toBe(1)
    expect(params.highpassHz).toBeLessThanOrEqual(20)
  })

  it('返回独立副本，修改不污染共享常量', () => {
    const params = resolveVoiceEnhance(true)
    params.compressor.ratio = 99
    params.makeupGain = 9
    expect(VOICE_ENHANCE_ENABLED.compressor.ratio).not.toBe(99)
    expect(VOICE_ENHANCE_ENABLED.makeupGain).not.toBe(9)
    expect(VOICE_ENHANCE_BYPASS.compressor.ratio).toBe(1)
  })

  it('压缩器时间常数合理（attack 快、release 慢）', () => {
    const params = resolveVoiceEnhance(true)
    expect(params.compressor.attackSec).toBeLessThanOrEqual(0.02)
    expect(params.compressor.releaseSec).toBeGreaterThanOrEqual(0.1)
    expect(params.compressor.releaseSec).toBeLessThanOrEqual(0.5)
    expect(params.compressor.kneeDb).toBeGreaterThanOrEqual(0)
  })

  it('参数均在 Web Audio 合法范围（频率/增益/比值有限）', () => {
    for (const enabled of [true, false]) {
      const params = resolveVoiceEnhance(enabled)
      expect(Number.isFinite(params.highpassHz)).toBe(true)
      expect(params.highpassHz).toBeGreaterThanOrEqual(10)
      expect(params.highpassHz).toBeLessThan(20000)
      expect(params.highpassQ).toBeGreaterThan(0)
      expect(params.compressor.ratio).toBeGreaterThanOrEqual(1)
      expect(params.compressor.ratio).toBeLessThanOrEqual(20)
      expect(params.compressor.thresholdDb).toBeLessThanOrEqual(0)
      expect(params.makeupGain).toBeGreaterThan(0)
    }
  })
})
