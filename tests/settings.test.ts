import { describe, expect, it } from 'vitest'
import { defaultSettings, sanitizeSettingsPatch, ALLOWED_RATES, ALLOWED_SKIP } from '../src/main/store/defaults'

describe('defaultSettings', () => {
  it('返回完整设置且下载目录可注入', () => {
    const settings = defaultSettings('D:\\Podcasts')
    expect(settings.downloadDir).toBe('D:\\Podcasts')
    expect(settings.locale).toBe('zh-CN')
    expect(settings.theme).toBe('dark')
    expect(settings.globalShortcuts).toBe(false)
    expect(settings.maxConcurrentDownloads).toBeGreaterThan(0)
  })
})

describe('sanitizeSettingsPatch 白名单', () => {
  it('丢弃未知字段与非法值', () => {
    const patch = sanitizeSettingsPatch({
      theme: 'neon' as never,
      fontScale: 9,
      accent: 'not-a-color',
      unknownField: 1
    } as never)
    expect(patch.theme).toBeUndefined()
    expect(patch.fontScale).toBe(1.4)
    expect(patch.accent).toBeUndefined()
    expect((patch as Record<string, unknown>).unknownField).toBeUndefined()
  })

  it('音量、字号、并发数被夹紧到合法区间', () => {
    expect(sanitizeSettingsPatch({ volume: 2 }).volume).toBe(1)
    expect(sanitizeSettingsPatch({ volume: -1 }).volume).toBe(0)
    expect(sanitizeSettingsPatch({ fontScale: 0.1 }).fontScale).toBe(0.8)
    expect(sanitizeSettingsPatch({ maxConcurrentDownloads: 99 }).maxConcurrentDownloads).toBe(6)
  })

  it('倍速与快进快退只接受合法档位', () => {
    expect(sanitizeSettingsPatch({ playbackRate: 1.55 }).playbackRate).toBe(1.6)
    expect(sanitizeSettingsPatch({ playbackRate: 9 }).playbackRate).toBeUndefined()
    expect(sanitizeSettingsPatch({ skipBackSec: 7 }).skipBackSec).toBeUndefined()
    expect(ALLOWED_SKIP).toContain(15)
    expect(ALLOWED_RATES).toContain(2.5)
  })

  it('布尔开关与语言/主题枚举', () => {
    const patch = sanitizeSettingsPatch({
      globalShortcuts: true,
      notifications: false,
      locale: 'en-US',
      theme: 'oled',
      searchCountry: 'us',
      librarySort: 'unplayed'
    })
    expect(patch).toMatchObject({
      globalShortcuts: true,
      notifications: false,
      locale: 'en-US',
      theme: 'oled',
      searchCountry: 'us',
      librarySort: 'unplayed'
    })
  })
})

describe('音频处理与智能续播设置白名单（回归）', () => {
  it('均衡器：合法预设保留，非法预设丢弃，频段钳制到 ±12 且必须 5 段', () => {
    expect(sanitizeSettingsPatch({ eqPreset: 'voice' }).eqPreset).toBe('voice')
    expect(sanitizeSettingsPatch({ eqPreset: 'bass-boost' as never }).eqPreset).toBeUndefined()
    expect(sanitizeSettingsPatch({ eqBands: [3, 99, -99, 0, 1] }).eqBands).toEqual([3, 12, -12, 0, 1])
    expect(sanitizeSettingsPatch({ eqBands: [1, 2, 3] }).eqBands).toBeUndefined()
  })

  it('跳过静音：开关/阈值/最短静音在合法范围内生效', () => {
    expect(sanitizeSettingsPatch({ skipSilence: true }).skipSilence).toBe(true)
    expect(sanitizeSettingsPatch({ skipSilenceThresholdDb: -99 }).skipSilenceThresholdDb).toBe(-60)
    expect(sanitizeSettingsPatch({ skipSilenceMinSec: 9 }).skipSilenceMinSec).toBe(3)
    expect(sanitizeSettingsPatch({ skipSilenceMinSec: 0 }).skipSilenceMinSec).toBe(0.5)
  })

  it('淡入淡出与智能续播：范围钳制/布尔保留', () => {
    expect(sanitizeSettingsPatch({ crossfadeSec: 9 }).crossfadeSec).toBe(2)
    expect(sanitizeSettingsPatch({ crossfadeSec: -1 }).crossfadeSec).toBe(0)
    expect(sanitizeSettingsPatch({ autoContinueNext: false }).autoContinueNext).toBe(false)
  })
})

describe('通知提示音默认关闭', () => {
  it('默认设置与白名单', () => {
    expect(defaultSettings('C:/downloads').notificationSound).toBe(false)
    expect(sanitizeSettingsPatch({ notificationSound: true }).notificationSound).toBe(true)
    expect(sanitizeSettingsPatch({ notificationSound: false }).notificationSound).toBe(false)
    expect(sanitizeSettingsPatch({ notificationSound: 'yes' as never }).notificationSound).toBeUndefined()
  })
})
