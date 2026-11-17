import { describe, expect, it } from 'vitest'
import {
  EQ_FREQUENCIES,
  EQ_MAX_GAIN_DB,
  EQ_MIN_GAIN_DB,
  EQ_PRESETS,
  clampEqGainDb,
  dbToGain,
  isFlatBands,
  resolveEqBands
} from '../src/shared/equalizer'

describe('均衡器预设（REQ-04-002）', () => {
  it('预设均为 5 段，频率固定为 5 段', () => {
    expect(EQ_FREQUENCIES).toEqual([60, 230, 910, 3600, 14000])
    for (const preset of EQ_PRESETS) expect(preset.bands).toHaveLength(5)
    expect(EQ_PRESETS.map((preset) => preset.id)).toEqual(['flat', 'voice', 'night', 'podcast', 'custom'])
  })

  it('flat 全 0；其它预设与 flat 不同', () => {
    expect(isFlatBands(resolveEqBands({ preset: 'flat' }).bands)).toBe(true)
    for (const id of ['voice', 'night', 'podcast'] as const) {
      const bands = resolveEqBands({ preset: id }).bands
      expect(isFlatBands(bands)).toBe(false)
      expect(bands.every((value) => value >= EQ_MIN_GAIN_DB && value <= EQ_MAX_GAIN_DB)).toBe(true)
    }
  })

  it('custom 使用用户频段：缺省补 0、超出截断、逐段钳制', () => {
    const result = resolveEqBands({ preset: 'custom', customBands: [3, -20, 0, 99] })
    expect(result.preset).toBe('custom')
    expect(result.bands).toEqual([3, -12, 0, 12, 0])
    expect(isFlatBands(result.bands)).toBe(false)
  })

  it('非法预设回退 flat 并标记 fallback（AC：损坏配置回落平直并提示）', () => {
    for (const preset of ['unknown', '', null, 42]) {
      const result = resolveEqBands({ preset })
      expect(result).toMatchObject({ bands: [0, 0, 0, 0, 0], preset: 'flat', fallback: true })
    }
  })

  it('dB → 线性增益换算正确（0dB=1、+6dB≈2、-6dB≈0.5）', () => {
    expect(dbToGain(0)).toBe(1)
    expect(dbToGain(6)).toBeCloseTo(1.995262, 5)
    expect(dbToGain(-6)).toBeCloseTo(0.501187, 5)
    expect(dbToGain(999)).toBeCloseTo(dbToGain(EQ_MAX_GAIN_DB), 5)
  })

  it('clampEqGainDb 对非法/越界值安全钳制', () => {
    expect(clampEqGainDb(Number.NaN)).toBe(0)
    expect(clampEqGainDb(-99)).toBe(EQ_MIN_GAIN_DB)
    expect(clampEqGainDb(99)).toBe(EQ_MAX_GAIN_DB)
  })
})
