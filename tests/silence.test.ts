import { describe, expect, it } from 'vitest'
import {
  INITIAL_SILENCE_STATE,
  SILENCE_DEFAULTS,
  detectSilenceSkip,
  rmsToDb,
  type SilenceState
} from '../src/shared/silence'

function run(
  rmsDb: number,
  positionSec: number,
  state: SilenceState,
  durationSec = 20,
  options?: { thresholdDb?: number; minSilenceSec?: number; maxSkipSec?: number }
): { state: SilenceState; skipToSec: number | null } {
  return detectSilenceSkip({ rmsDb, positionSec, durationSec, state, options })
}

describe('跳过静音（REQ-04-001）', () => {
  it('RMS 转 dBFS：0/NaN → -Infinity，0.1 → -20dB', () => {
    expect(rmsToDb(0)).toBe(Number.NEGATIVE_INFINITY)
    expect(rmsToDb(Number.NaN)).toBe(Number.NEGATIVE_INFINITY)
    expect(rmsToDb(0.1)).toBeCloseTo(-20, 5)
    expect(rmsToDb(1)).toBeCloseTo(0, 5)
  })

  it('静音累计达到最短时长后快进，且单次不超过 maxSkipSec', () => {
    let state = INITIAL_SILENCE_STATE
    let position = 0
    let skipped: number | null = null
    // 每 0.25s 采样一次，累计 1.0s 后触发
    for (let index = 0; index < 5; index += 1) {
      position += 0.25
      const result = run(-60, position, state)
      state = result.state
      if (result.skipToSec !== null) skipped = result.skipToSec
    }
    expect(skipped).not.toBeNull()
    expect(skipped as number).toBeGreaterThan(1)
    expect((skipped as number) - position).toBeLessThanOrEqual(2.01)
  })

  it('高于阈值立即重置累计（有声音不跳）', () => {
    const state: SilenceState = { silentSec: 1.8, lastPositionSec: 2 }
    const result = run(-20, 2.25, state)
    expect(result.skipToSec).toBeNull()
    expect(result.state.silentSec).toBe(0)
  })

  it('阈值边界：等于/高于阈值不算静音并重置累计，低于才算', () => {
    const state: SilenceState = { silentSec: 0.9, lastPositionSec: 1 }
    const equal = run(-38, 1.25, state, 20, { thresholdDb: -38 })
    expect(equal.skipToSec).toBeNull()
    expect(equal.state.silentSec).toBe(0)
    const above = run(-37.9, 1.25, state, 20, { thresholdDb: -38 })
    expect(above.state.silentSec).toBe(0)
    const below = run(-39, 1.9, state, 20, { thresholdDb: -38 })
    // 上次位置 1 → 1.9 累计 0.9 + 原有 0.9 = 1.8 ≥ 最短 1s → 触发
    expect(below.skipToSec).not.toBeNull()
  })

  it('接近结尾（<0.5s）不再跳过；用户 seek 回退时重新累计', () => {
    let state: SilenceState = { silentSec: 3, lastPositionSec: 1 }
    const nearEnd = run(-60, 19.8, state, 20)
    expect(nearEnd.skipToSec).toBeNull()

    const seeked = run(-60, 0.5, state, 20)
    // 位置大幅回退 → silentSec 从 0 开始累计（0.5-1 = -0.5 → reset）
    expect(seeked.state.silentSec).toBe(0)
    expect(seeked.skipToSec).toBeNull()
  })

  it('默认参数可用于 UI 展示（阈值/最短静音）', () => {
    expect(SILENCE_DEFAULTS).toMatchObject({ thresholdDb: -38, minSilenceSec: 1, maxSkipSec: 2 })
  })
})
