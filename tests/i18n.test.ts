import { describe, expect, it } from 'vitest'
import { DICTS, detectLocale, translate } from '@shared/i18n'

describe('i18n 字典完整性（REQ-11-006）', () => {
  it('中英文 key 集合完全一致', () => {
    const zhKeys = Object.keys(DICTS['zh-CN']).sort()
    const enKeys = Object.keys(DICTS['en-US']).sort()
    const missingInEn = zhKeys.filter((key) => !enKeys.includes(key))
    const missingInZh = enKeys.filter((key) => !zhKeys.includes(key))
    expect(missingInEn).toEqual([])
    expect(missingInZh).toEqual([])
  })

  it('没有空文案', () => {
    for (const [locale, dict] of Object.entries(DICTS)) {
      for (const [key, value] of Object.entries(dict)) {
        expect(value.trim(), `${locale}:${key}`).not.toBe('')
      }
    }
  })

  it('占位符在两种语言中一致', () => {
    const placeholders = (value: string): string[] => (value.match(/\{\w+\}/g) ?? []).sort()
    for (const key of Object.keys(DICTS['zh-CN'])) {
      expect(placeholders(DICTS['zh-CN'][key]), key).toEqual(placeholders(DICTS['en-US'][key]))
    }
  })
})

describe('translate', () => {
  it('替换参数', () => {
    expect(translate('zh-CN', 'toast.subscribed', { title: '播客 X' })).toBe('已订阅《播客 X》')
    expect(translate('en-US', 'toast.subscribed', { title: 'Show X' })).toBe('Subscribed to Show X')
  })

  it('缺失 key 时回退原文而不是抛错', () => {
    expect(translate('zh-CN', 'missing.key')).toBe('missing.key')
  })

  it('未知参数保留占位符', () => {
    expect(translate('zh-CN', 'common.daysAgo', {})).toBe('{n} 天前')
  })
})

describe('detectLocale', () => {
  it('中文浏览器环境使用 zh-CN', () => {
    expect(detectLocale('zh-CN')).toBe('zh-CN')
    expect(detectLocale('zh-Hans-CN')).toBe('zh-CN')
  })

  it('其他语言使用 en-US', () => {
    expect(detectLocale('en-US')).toBe('en-US')
    expect(detectLocale(undefined)).toBe('zh-CN')
  })
})
