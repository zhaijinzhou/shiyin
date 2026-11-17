import { describe, expect, it } from 'vitest'
import {
  SLEEP_PRESETS,
  formatSleepRemaining,
  minutesToSeconds,
  sleepStatusLabel
} from '../src/shared/sleep'

describe('睡眠定时纯逻辑（REQ-03-010）', () => {
  it('分钟转秒，非法值归零', () => {
    expect(minutesToSeconds(15)).toBe(900)
    expect(minutesToSeconds(0)).toBe(0)
    expect(minutesToSeconds(-5)).toBe(0)
    expect(minutesToSeconds(Number.NaN)).toBe(0)
  })

  it('倒计时文案使用 m:ss 且补零', () => {
    expect(formatSleepRemaining(90)).toBe('1:30')
    expect(formatSleepRemaining(9)).toBe('0:09')
    expect(formatSleepRemaining(3600)).toBe('60:00')
    expect(formatSleepRemaining(-3)).toBe('0:00')
  })

  it('关闭 / 本集结束 / 倒计时三种状态文案', () => {
    expect(sleepStatusLabel('off', 0, null, 'zh-CN')).toBe('关闭')
    expect(sleepStatusLabel('off', 0, null, 'en-US')).toBe('Off')
    expect(sleepStatusLabel('endOfEpisode', 0, 'end', 'zh-CN')).toBe('本集结束')
    expect(sleepStatusLabel('endOfEpisode', 0, 'end', 'en-US')).toBe('End of episode')
    expect(sleepStatusLabel('timer', 95, 30, 'zh-CN')).toBe('剩余 1:35')
    expect(sleepStatusLabel('timer', 95, 30, 'en-US')).toBe('1:35 left')
  })

  it('预设覆盖 15/30/45/60 分钟与本集结束，且不重复', () => {
    const minutes = SLEEP_PRESETS.map((preset) => preset.minutes)
    expect(minutes).toEqual([15, 30, 45, 60, 'end'])
    expect(new Set(minutes).size).toBe(minutes.length)
    for (const preset of SLEEP_PRESETS) expect(preset.labelKey).toMatch(/^sleep\./)
  })
})
