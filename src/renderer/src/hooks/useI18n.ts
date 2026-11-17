import { useCallback } from 'react'
import type { Locale } from '@shared/contracts'
import { translate, type TranslateParams } from '@shared/i18n'
import { useApp } from '../state/AppProvider'

export function useI18n(): {
  locale: Locale
  t: (key: string, params?: TranslateParams) => string
} {
  const { snapshot } = useApp()
  const locale: Locale = snapshot?.settings.locale ?? 'zh-CN'
  const t = useCallback((key: string, params?: TranslateParams) => translate(locale, key, params), [locale])
  return { locale, t }
}
