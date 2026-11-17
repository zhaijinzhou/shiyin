import { describe, expect, it } from 'vitest'
import { buildFadePlan, clampVolume } from '../src/shared/fade'

describe('音量渐变（REQ-04-004 淡入淡出）', () => {
  it('淡出：从当前音量逐步到 0，最后一步精确为 0', () => {
    const plan = buildFadePlan(0.8, 0, 300, 50)
    expect(plan.intervalMs).toBe(50)
    expect(plan.steps).toHaveLength(6)
    expect(plan.steps[0]).toBeCloseTo(0.6667, 3)
    expect(plan.steps[plan.steps.length - 1]).toBe(0)
    for (let index = 1; index < plan.steps.length; index += 1) {
      expect(plan.steps[index]).toBeLessThanOrEqual(plan.steps[index - 1] + 0.0001)
    }
  })

  it('淡入：从 0 单调上升到目标音量', () => {
    const plan = buildFadePlan(0, 1, 200, 40)
    expect(plan.steps[plan.steps.length - 1]).toBe(1)
    for (let index = 1; index < plan.steps.length; index += 1) {
      expect(plan.steps[index]).toBeGreaterThanOrEqual(plan.steps[index - 1] - 0.0001)
    }
  })

  it('时长为 0 或起点=终点时立即生效（关闭淡入淡出）', () => {
    expect(buildFadePlan(0.5, 0, 0).steps).toEqual([0])
    expect(buildFadePlan(0.5, 0.5, 1000).steps).toEqual([0.5])
  })

  it('非法输入安全钳制到 0..1，不产生越界音量', () => {
    expect(clampVolume(-1)).toBe(0)
    expect(clampVolume(2)).toBe(1)
    expect(clampVolume(Number.NaN)).toBe(0)
    const plan = buildFadePlan(2, -1, 60, 30)
    expect(plan.steps.every((value) => value >= 0 && value <= 1)).toBe(true)
    expect(plan.steps[plan.steps.length - 1]).toBe(0)
  })

  it('间隔非法时回退到最小 10ms，避免除零/过密定时器', () => {
    const plan = buildFadePlan(0, 1, 100, 0)
    expect(plan.intervalMs).toBe(10)
    expect(plan.steps.length).toBe(10)
  })
})
