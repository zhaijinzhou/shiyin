import { useCallback, useEffect, useRef, useState } from 'react'
import type { Locale } from '@shared/contracts'
import { translate } from '@shared/i18n'
import { formatSleepRemaining, minutesToSeconds, sleepStatusLabel, type SleepTimerMode } from '@shared/sleep'

export interface SleepState {
  mode: SleepTimerMode
  /** 用户选择的预设（分钟数或 end）；off 时为 null。 */
  presetMinutes: number | 'end' | null
  remainingSec: number
  /** 供 UI 直接展示的本地化文案。 */
  label: string
}

/** 睡眠定时（REQ-03-010）：倒计时或本集结束后自动暂停。 */
export function useSleepTimer(deps: {
  locale: Locale
  toast: (level: 'info' | 'success' | 'error', message: string) => void
  onSleepReached: () => void
}): {
  sleep: SleepState
  setSleepTimer: (preset: number | 'end' | 'off') => void
  consumeEndOfEpisode: () => boolean
} {
  const { locale, toast, onSleepReached } = deps
  const [sleep, setSleep] = useState<SleepState>({ mode: 'off', presetMinutes: null, remainingSec: 0, label: '' })
  const sleepRef = useRef(sleep)
  sleepRef.current = sleep

  const t = useCallback(
    (key: string, params?: Record<string, string | number>) => translate(locale, key, params),
    [locale]
  )

  const applySleepState = useCallback(
    (mode: SleepTimerMode, presetMinutes: number | 'end' | null, remainingSec: number) => {
      setSleep({
        mode,
        presetMinutes,
        remainingSec,
        label: sleepStatusLabel(mode, remainingSec, presetMinutes, locale)
      })
    },
    [locale]
  )

  const setSleepTimer = useCallback(
    (preset: number | 'end' | 'off') => {
      if (preset === 'off') {
        applySleepState('off', null, 0)
        return
      }
      if (preset === 'end') {
        applySleepState('endOfEpisode', 'end', 0)
        toast('info', t('toast.sleepSet', { t: t('sleep.endOfEpisode') }))
        return
      }
      const seconds = minutesToSeconds(preset)
      applySleepState('timer', preset, seconds)
      toast('info', t('toast.sleepSet', { t: formatSleepRemaining(seconds) }))
    },
    [applySleepState, t, toast]
  )

  const consumeEndOfEpisode = useCallback((): boolean => {
    if (sleepRef.current.mode !== 'endOfEpisode') return false
    applySleepState('off', null, 0)
    toast('info', t('toast.sleepReached'))
    return true
  }, [applySleepState, t, toast])

  useEffect(() => {
    if (sleep.mode !== 'timer') return undefined
    const timer = window.setInterval(() => {
      const current = sleepRef.current
      if (current.mode !== 'timer') return
      const remaining = Math.max(0, current.remainingSec - 1)
      if (remaining > 0) {
        applySleepState('timer', current.presetMinutes, remaining)
        return
      }
      applySleepState('off', null, 0)
      onSleepReached()
    }, 1000)
    return () => window.clearInterval(timer)
  }, [sleep.mode, applySleepState, onSleepReached])

  return { sleep, setSleepTimer, consumeEndOfEpisode }
}
