import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import type { AppEvent, Episode, QueueRef } from '@shared/contracts'
import { buildPlayerBroadcast } from '@shared/broadcast'
import Hls from 'hls.js'
import { audioSrcFor, decodeRemoteMediaSrc, isHlsUrl, isRemoteMediaSrc, normalizeXimalayaAudioUrl, remoteMediaSrc } from '@shared/media'
import { buildMediaSessionMetadata, mediaSessionPlaybackState } from '@shared/media-session'
import { findAutoContinueEpisode } from '@shared/auto-continue'
import { buildFadePlan, clampVolume } from '@shared/fade'
import { EQ_FREQUENCIES, resolveEqBands } from '@shared/equalizer'
import { INITIAL_SILENCE_STATE, detectSilenceSkip, rmsToDb } from '@shared/silence'
import { resolveVoiceEnhance } from '@shared/voice-enhance'
import { translate } from '@shared/i18n'
import { formatSleepRemaining, minutesToSeconds, sleepStatusLabel, type SleepTimerMode } from '@shared/sleep'
import { api } from '../lib/api'
import { useApp } from './AppProvider'

/**
 * 播放引擎（REQ-03-001 ~ 03-013）。
 *
 * 设计：
 * - 单一 HTMLAudioElement，作为唯一的播放事实来源；
 * - 每 5 秒 + 暂停/切集/结束时把进度写回主进程（断点续播 REQ-03-012）；
 * - 播放队列语义：开始播放时把该集从队列移除，队列头部永远是「接下来」；
 * - 快捷键、托盘命令、媒体键通过同一组动作函数进入。
 */

export interface PlayerStatus {
  episodeId: string | null
  playing: boolean
  /** 播放位置（秒）。 */
  position: number
  /** 总时长（秒），元数据加载前取单集元数据值。 */
  duration: number
  buffering: boolean
  ready: boolean
  /** 当前单集是否由「智能续播」自动加入（REQ-03-007）。 */
  autoNext: boolean
  rate: number
  volume: number
  muted: boolean
  error: string | null
  /** 当前音频来源类型：local=已下载/本地（可接入 Web Audio），remote=远程直连。 */
  sourceKind: 'local' | 'remote' | null
  /** 本地音频是否已接入 Web Audio 图（均衡器/静音检测可用）。 */
  audioGraph: boolean
}

export interface SleepState {
  mode: SleepTimerMode
  /** 用户选择的预设（分钟数或 end）；off 时为 null。 */
  presetMinutes: number | 'end' | null
  remainingSec: number
  /** 供 UI 直接展示的本地化文案。 */
  label: string
}

interface PlayerContextValue {
  status: PlayerStatus
  currentEpisode: Episode | null
  sleep: SleepState
  playEpisode: (episodeId: string, options?: { autoplay?: boolean }) => void
  toggle: () => void
  seekTo: (seconds: number) => void
  skip: (delta: number) => void
  next: () => void
  previous: () => void
  setRate: (rate: number) => void
  setVolume: (volume: number) => void
  toggleMute: () => void
  stop: () => void
  setSleepTimer: (preset: number | 'end' | 'off') => void
}

const PlayerContext = createContext<PlayerContextValue | null>(null)
const SAVE_INTERVAL_MS = 5000
const COMPLETED_MARGIN_SEC = 5

export function PlayerProvider({ children }: { children: ReactNode }): JSX.Element {
  const app = useApp()
  const { snapshot, settings, toast, locale } = {
    ...app,
    locale: app.settings.locale
  }
  const [status, setStatus] = useState<PlayerStatus>({
    episodeId: null,
    playing: false,
    position: 0,
    duration: 0,
    buffering: false,
    ready: false,
    rate: settings.playbackRate,
    volume: settings.volume,
    muted: settings.muted,
    error: null,
    autoNext: false,
    sourceKind: null,
    audioGraph: false
  })
  const [sleep, setSleep] = useState<SleepState>({ mode: 'off', presetMinutes: null, remainingSec: 0, label: '' })

  const audioRef = useRef<HTMLAudioElement | null>(null)
  /** 远程流：绝不接入 Web Audio（跨域会静音，见 docs/19）。 */
  const plainAudioRef = useRef<HTMLAudioElement | null>(null)
  /** 本地/已下载音频：接入 Web Audio 图（均衡器/静音检测用）。 */
  const processedAudioRef = useRef<HTMLAudioElement | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const audioGraphGainRef = useRef<GainNode | null>(null)
  const eqFiltersRef = useRef<BiquadFilterNode[]>([])
  const analyserRef = useRef<AnalyserNode | null>(null)
  const voiceHighpassRef = useRef<BiquadFilterNode | null>(null)
  const voiceCompressorRef = useRef<DynamicsCompressorNode | null>(null)
  const voiceMakeupRef = useRef<GainNode | null>(null)
  const silenceStateRef = useRef(INITIAL_SILENCE_STATE)
  const attachAudioRef = useRef<(audio: HTMLAudioElement) => void>(() => {})
  const audioCleanupsRef = useRef<Array<() => void>>([])
  const statusRef = useRef(status)
  const snapshotRef = useRef(snapshot)
  const settingsRef = useRef(settings)
  const resumeRef = useRef(0)
  const autoplayRef = useRef(false)
  const lastPositionRef = useRef(0)
  const listenedAccumRef = useRef(0)
  const lastSaveAtRef = useRef(0)
  const playedStackRef = useRef<string[]>([])
  const suppressStackPushRef = useRef(false)
  const sleepRef = useRef(sleep)
  const lastPositionStateAtRef = useRef(0)
  const fadeTimerRef = useRef<number | null>(null)
  const loadEpisodeRef = useRef<(id: string, options?: { autoplay?: boolean; pushStack?: boolean; skipSwitchFade?: boolean }) => void>(() => {})
  const restoreAttemptedRef = useRef(false)
  const pendingRestoreRef = useRef(0)
  const localFallbackTriedRef = useRef<Set<string>>(new Set())
  const lastLocalSaveAtRef = useRef(0)
  const suppressPlaybackErrorRef = useRef(false)
  const hlsRef = useRef<Hls | null>(null)
  const switchFadeAtRef = useRef(0)

  statusRef.current = status
  snapshotRef.current = snapshot
  settingsRef.current = settings
  sleepRef.current = sleep

  const currentEpisode = useMemo<Episode | null>(() => {
    if (!snapshot || !status.episodeId) return null
    return snapshot.episodes.find((episode) => episode.id === status.episodeId) ?? null
  }, [snapshot, status.episodeId])

  const t = useCallback((key: string, params?: Record<string, string | number>) => translate(locale, key, params), [locale])

  /* -------------------------------------------------------------- */
  /* 进度写回                                                        */
  /* -------------------------------------------------------------- */

  const flushProgress = useCallback((override?: { position?: number; duration?: number; extraListened?: number }) => {
    const audio = audioRef.current
    const current = statusRef.current
    if (!audio || !current.episodeId) return
    const duration = override?.duration ?? (Number.isFinite(audio.duration) ? audio.duration : current.duration)
    const position = override?.position ?? audio.currentTime
    const listened = Math.round(listenedAccumRef.current + (override?.extraListened ?? 0))
    listenedAccumRef.current = 0
    lastSaveAtRef.current = Date.now()
    void api.progress
      .save({ episodeId: current.episodeId, positionSec: position, durationSec: duration, listenedSec: listened })
      .catch((error) => console.error('[player] 保存进度失败', error))
  }, [])

  /* -------------------------------------------------------------- */
  /* 媒体会话（Windows SMTC / 媒体键，能力随 Chromium 支持情况而定）   */
  /* -------------------------------------------------------------- */

  const updateMediaSession = useCallback((episode: Episode | null) => {
    if (!('mediaSession' in navigator)) return
    const metadata = buildMediaSessionMetadata({
      episode,
      podcasts: snapshotRef.current?.podcasts ?? [],
      appName: t('app.name')
    })
    if (!metadata) {
      navigator.mediaSession.metadata = null
      return
    }
    try {
      navigator.mediaSession.metadata = new MediaMetadata(metadata)
    } catch (error) {
      console.error('[player] 媒体会话元数据失败', error)
    }
  }, [t])

  /* -------------------------------------------------------------- */
  /* 核心动作                                                        */
  /* -------------------------------------------------------------- */

  const createAudioElement = useCallback((): HTMLAudioElement => {
    const audio = new Audio()
    audio.preload = 'metadata'
    audio.volume = settingsRef.current.volume
    audio.muted = settingsRef.current.muted
    audio.playbackRate = settingsRef.current.playbackRate
    return audio
  }, [])

  /** 应用当前均衡器设置（仅本地音频图存在时有效）。 */
  const applyEqualizer = useCallback((): void => {
    const filters = eqFiltersRef.current
    const context = audioContextRef.current
    if (filters.length === 0 || !context) return
    const resolved = resolveEqBands({
      preset: settingsRef.current.eqPreset,
      customBands: settingsRef.current.eqBands
    })
    const now = context.currentTime
    filters.forEach((filter, index) => {
      const target = resolved.bands[index] ?? 0
      try {
        filter.gain.setTargetAtTime(target, now, 0.02)
      } catch {
        filter.gain.value = target
      }
    })
    if (resolved.fallback) console.warn('[player] 均衡器配置非法，已回退平直')
  }, [])

  // 设置变化时实时应用（不重载音频、不重置进度）
  useEffect(() => {
    applyEqualizer()
  }, [applyEqualizer, settings.eqPreset, settings.eqBands])

  /** 语音增强（REQ-04-003）：高通 + 动态压缩；参数切换而非重连图，避免播放中断。 */
  const applyVoiceEnhance = useCallback((): void => {
    const context = audioContextRef.current
    const highpass = voiceHighpassRef.current
    const compressor = voiceCompressorRef.current
    const makeup = voiceMakeupRef.current
    if (!context || !highpass || !compressor || !makeup) return
    const params = resolveVoiceEnhance(settingsRef.current.voiceEnhance)
    const now = context.currentTime
    const smooth = (param: AudioParam, value: number): void => {
      try {
        param.setTargetAtTime(value, now, 0.02)
      } catch {
        param.value = value
      }
    }
    smooth(highpass.frequency, params.highpassHz)
    smooth(highpass.Q, params.highpassQ)
    smooth(compressor.threshold, params.compressor.thresholdDb)
    smooth(compressor.knee, params.compressor.kneeDb)
    smooth(compressor.ratio, params.compressor.ratio)
    smooth(compressor.attack, params.compressor.attackSec)
    smooth(compressor.release, params.compressor.releaseSec)
    smooth(makeup.gain, params.makeupGain)
  }, [])

  useEffect(() => {
    applyVoiceEnhance()
  }, [applyVoiceEnhance, settings.voiceEnhance])


  // 跳过静音（REQ-04-001）：仅本地音频图存在且播放中生效
  useEffect(() => {
    if (!settings.skipSilence) return
    if (status.sourceKind !== 'local' || !status.playing) return
    const timer = window.setInterval(() => {
      const analyser = analyserRef.current
      const audio = audioRef.current
      if (!analyser || !audio) return
      const data = new Float32Array(analyser.fftSize)
      analyser.getFloatTimeDomainData(data)
      let sum = 0
      for (const value of data) sum += value * value
      const rmsDb = rmsToDb(Math.sqrt(sum / Math.max(1, data.length)))
      const result = detectSilenceSkip({
        rmsDb,
        positionSec: audio.currentTime,
        durationSec: Number.isFinite(audio.duration) ? audio.duration : 0,
        state: silenceStateRef.current,
        options: {
          thresholdDb: settingsRef.current.skipSilenceThresholdDb,
          minSilenceSec: settingsRef.current.skipSilenceMinSec
        }
      })
      silenceStateRef.current = result.state
      if (result.skipToSec !== null) {
        try {
          audio.currentTime = result.skipToSec
        } catch {
          return
        }
        lastPositionRef.current = result.skipToSec
        setStatus((current) => ({ ...current, position: result.skipToSec as number }))
      }
    }, 100)
    return () => window.clearInterval(timer)
  }, [settings.skipSilence, settings.skipSilenceThresholdDb, settings.skipSilenceMinSec, status.sourceKind, status.playing, status.episodeId])

  /** 远程/默认元素：直连输出，不建 Web Audio 图。 */
  const ensurePlainAudio = useCallback((): HTMLAudioElement => {
    if (plainAudioRef.current) return plainAudioRef.current
    const audio = createAudioElement()
    plainAudioRef.current = audio
    attachAudioRef.current(audio)
    return audio
  }, [createAudioElement])

  /** 本地元素：接入 MediaElementSource → masterGain → destination（后续挂均衡器/分析器）。 */
  const ensureProcessedAudio = useCallback((): HTMLAudioElement => {
    if (processedAudioRef.current) return processedAudioRef.current
    const audio = createAudioElement()
    processedAudioRef.current = audio
    attachAudioRef.current(audio)
    try {
      const context = new AudioContext()
      const source = context.createMediaElementSource(audio)
      const gain = context.createGain()
      // 语音增强（REQ-04-003）：高通 + 压缩 + 补偿增益，默认旁路
      const highpass = context.createBiquadFilter()
      highpass.type = 'highpass'
      highpass.frequency.value = 20
      highpass.Q.value = 0.7
      const compressor = context.createDynamicsCompressor()
      compressor.threshold.value = 0
      compressor.knee.value = 0
      compressor.ratio.value = 1
      compressor.attack.value = 0.005
      compressor.release.value = 0.2
      const voiceMakeup = context.createGain()
      voiceMakeup.gain.value = 1
      // 5 段 peaking 均衡器（REQ-04-002）
      const filters = EQ_FREQUENCIES.map((frequency) => {
        const filter = context.createBiquadFilter()
        filter.type = 'peaking'
        filter.frequency.value = frequency
        filter.Q.value = 1
        filter.gain.value = 0
        return filter
      })
      source.connect(highpass)
      highpass.connect(compressor)
      compressor.connect(voiceMakeup)
      voiceMakeup.connect(filters[0])
      for (let index = 0; index < filters.length - 1; index += 1) filters[index].connect(filters[index + 1])
      const analyser = context.createAnalyser()
      analyser.fftSize = 1024
      filters[filters.length - 1].connect(analyser)
      analyser.connect(gain)
      gain.connect(context.destination)
      audioContextRef.current = context
      audioGraphGainRef.current = gain
      eqFiltersRef.current = filters
      analyserRef.current = analyser
      voiceHighpassRef.current = highpass
      voiceCompressorRef.current = compressor
      voiceMakeupRef.current = voiceMakeup
      applyEqualizer()
      applyVoiceEnhance()
    } catch (error) {
      console.error('[player] 本地音频 Web Audio 图创建失败，降级直连', error)
      audioContextRef.current = null
      audioGraphGainRef.current = null
    }
    return audio
  }, [createAudioElement])

  const ensureAudio = useCallback((): HTMLAudioElement => {
    return audioRef.current ?? ensurePlainAudio()
  }, [ensurePlainAudio])

  const cancelFade = useCallback((): void => {
    if (fadeTimerRef.current !== null) {
      window.clearInterval(fadeTimerRef.current)
      fadeTimerRef.current = null
    }
  }, [])

  /** 音量渐变（REQ-04-004）：用 setInterval 分步改 volume，避免 Web Audio 路由风险。 */
  const fadeVolumeTo = useCallback(
    (target: number, durationMs: number, onDone?: () => void): void => {
      const audio = ensureAudio()
      cancelFade()
      const plan = buildFadePlan(audio.volume, target, durationMs)
      if (plan.steps.length <= 1) {
        audio.volume = clampVolume(target)
        onDone?.()
        return
      }
      let index = 0
      fadeTimerRef.current = window.setInterval(() => {
        const next = plan.steps[index]
        if (next !== undefined) audio.volume = next
        index += 1
        if (index >= plan.steps.length) {
          cancelFade()
          onDone?.()
        }
      }, plan.intervalMs)
    },
    [cancelFade, ensureAudio]
  )

  const playAudio = useCallback(async () => {
    const audio = ensureAudio()
    if (audioContextRef.current && audioContextRef.current.state === 'suspended') {
      try {
        await audioContextRef.current.resume()
      } catch {
        /* ignore */
      }
    }
    const fadeMs = Math.round(settingsRef.current.crossfadeSec * 1000)
    if (fadeMs > 0) audio.volume = 0
    suppressPlaybackErrorRef.current = false
    try {
      await audio.play()
      setStatus((current) => ({ ...current, playing: true, error: null }))
      if (fadeMs > 0) fadeVolumeTo(settingsRef.current.volume, fadeMs)
    } catch (error) {
      const src = audio.currentSrc || audio.src || ''
      const code = audio.error?.code ?? 0
      let host = ''
      if (src) {
        try {
          host = new URL(decodeRemoteMediaSrc(src)).host
        } catch {
          host = decodeRemoteMediaSrc(src).slice(0, 80)
        }
      }
      console.error('[player] play rejected', { code, host, src, error })
      if (suppressPlaybackErrorRef.current) {
        setStatus((current) => ({ ...current, playing: false, buffering: false, error: null }))
        return
      }
      const message = src ? t('player.errorDetailed', { code: String(code), host }) : t('player.noSource')
      setStatus((current) => ({ ...current, playing: false, error: message }))
      toast('error', message)
    }
  }, [ensureAudio, fadeVolumeTo, t, toast])

  const loadEpisode = useCallback(
    (episodeId: string, options: { autoplay?: boolean; pushStack?: boolean; skipSwitchFade?: boolean } = {}) => {
      setStatus((current) => ({ ...current, autoNext: false }))
      const data = snapshotRef.current
      const episode = data?.episodes.find((item) => item.id === episodeId)
      if (!episode) return
      const src = audioSrcFor(episode)
      if (!src) {
        const message = t('player.noSource')
        setStatus((current) => ({ ...current, playing: false, buffering: false, error: message }))
        toast('error', message)
        return
      }
      const isRemote = /^https?:/i.test(src)
      const hlsSource = isRemote && isHlsUrl(src)
      const playbackSrc = isRemote ? remoteMediaSrc(src) : src
      const useProcessed = !isRemote && (/^shiyin-media:\/\//i.test(src) || src.startsWith('blob:'))
      const audio = useProcessed ? ensureProcessedAudio() : ensurePlainAudio()
      hlsRef.current?.destroy()
      hlsRef.current = null
      if (audioRef.current && audioRef.current !== audio) {
        const previous = audioRef.current
        try {
          previous.pause()
          previous.removeAttribute('src')
          previous.load()
        } catch {
          /* ignore */
        }
      }
      audioRef.current = audio
      silenceStateRef.current = INITIAL_SILENCE_STATE
      try {
        window.localStorage.setItem('shiyin:last-playback', JSON.stringify({ episodeId, position: resumeRef.current, updatedAt: Date.now() }))
      } catch {
        /* ignore */
      }
      setStatus((current) => ({
        ...current,
        sourceKind: useProcessed ? 'local' : 'remote',
        audioGraph: useProcessed && audioContextRef.current !== null
      }))

      // 切集淡出（REQ-04-004）：旧音频先降到 0 再切换，避免突兀断音；700ms 内防重复触发
      const fadeMs = Math.round(settingsRef.current.crossfadeSec * 1000)
      if (
        !options.skipSwitchFade &&
        fadeMs > 0 &&
        statusRef.current.playing &&
        statusRef.current.episodeId &&
        statusRef.current.episodeId !== episodeId &&
        Date.now() - switchFadeAtRef.current > 700
      ) {
        switchFadeAtRef.current = Date.now()
        fadeVolumeTo(0, Math.min(fadeMs, 600), () => {
          loadEpisodeRef.current(episodeId, { ...options, skipSwitchFade: true })
        })
        return
      }

      flushProgress()

      const progress = episode.progress
      const duration = progress?.durationSec || episode.durationSec || 0
      const finished = progress?.completed === true || (duration > 0 && (progress?.positionSec ?? 0) >= duration - COMPLETED_MARGIN_SEC)
      resumeRef.current = finished ? 0 : progress?.positionSec ?? 0
      autoplayRef.current = options.autoplay !== false
      lastPositionRef.current = resumeRef.current
      listenedAccumRef.current = 0
      lastSaveAtRef.current = Date.now()

      if (options.pushStack !== false) {
        if (suppressStackPushRef.current) suppressStackPushRef.current = false
        else if (playedStackRef.current[playedStackRef.current.length - 1] !== episodeId) {
          playedStackRef.current.push(episodeId)
        }
      }

      if (!hlsSource) audio.src = playbackSrc
      audio.playbackRate = settingsRef.current.playbackRate
      audio.volume = settingsRef.current.volume
      audio.muted = settingsRef.current.muted
      setStatus((current) => ({
        ...current,
        episodeId,
        playing: false,
        buffering: true,
        ready: false,
        position: resumeRef.current,
        duration,
        error: null
      }))
      updateMediaSession(episode)
      if (hlsSource) {
        try {
          if (!Hls.isSupported()) {
            const message = t('player.hlsUnsupported')
            setStatus((current) => ({ ...current, playing: false, buffering: false, error: message }))
            toast('error', message)
          } else {
            const instance = new Hls({
              enableWorker: false,
              lowLatencyMode: false,
              manifestLoadingTimeOut: 8000,
              manifestLoadingMaxRetry: 1,
              levelLoadingTimeOut: 8000,
              fragLoadingTimeOut: 8000
            })
            hlsRef.current = instance
            const debug: Array<{ event: string; detail?: unknown }> = []
            ;(window as unknown as { __hlsDebug?: typeof debug }).__hlsDebug = debug
            const track = (event: string): void => {
              ;(instance as unknown as { on: (name: string, handler: (event: unknown, data: unknown) => void) => void }).on(
                event,
                (_event: unknown, data: unknown) => {
                  const detail = (data ?? {}) as { details?: unknown; type?: unknown; url?: unknown }
                  debug.push({ event, detail: { details: String(detail.details ?? ''), type: String(detail.type ?? ''), url: String(detail.url ?? '') } })
                }
              )
            }
            for (const event of [
              Hls.Events.MEDIA_ATTACHED,
              Hls.Events.MANIFEST_LOADING,
              Hls.Events.MANIFEST_LOADED,
              Hls.Events.MANIFEST_PARSED,
              Hls.Events.LEVEL_LOADED,
              Hls.Events.FRAG_LOADED,
              Hls.Events.ERROR
            ]) {
              if (event) track(event)
            }
            instance.on(Hls.Events.ERROR, (_event, data) => {
              console.error('[player] hls event', data.fatal, data.type, data.details)
              if (!data.fatal) return
              console.error('[player] hls error', data)
              const message = `${t('player.hlsError')} (${String(data.details || data.type)})`
              setStatus((current) => ({ ...current, playing: false, buffering: false, error: message }))
              toast('error', message)
            })
            instance.loadSource(src)
            instance.attachMedia(audio)
          }
        } catch (error) {
          console.error('[player] hls init failed', error)
          const message = `${t('player.hlsError')} (${error instanceof Error ? error.message : String(error)})`
          setStatus((current) => ({ ...current, playing: false, buffering: false, error: message }))
          toast('error', message)
        }
      } else {
        audio.load()
      }

      // 队列语义：开始播放即从待播列表中移除
      if (data?.queue.some((ref) => ref.episodeId === episodeId)) {
        void api.queue.remove({ episodeId }).catch(() => undefined)
      }
    },
    [ensureAudio, flushProgress, updateMediaSession]
  )

  const playEpisode = useCallback(
    (episodeId: string) => {
      loadEpisode(episodeId, { autoplay: true })
    },
    [loadEpisode]
  )

  const toggle = useCallback(() => {
    const audio = ensureAudio()
    if (!statusRef.current.episodeId) {
      const nextEpisode = snapshotRef.current?.queue[0]
      if (nextEpisode) loadEpisode(nextEpisode.episodeId, { autoplay: true })
      return
    }
    if (audio.paused) {
      void playAudio()
      return
    }
    const fadeMs = Math.round(settingsRef.current.crossfadeSec * 1000)
    const pauseNow = (): void => {
      audio.pause()
      audio.volume = clampVolume(settingsRef.current.volume)
      setStatus((current) => ({ ...current, playing: false }))
      flushProgress()
    }
    if (fadeMs > 0) fadeVolumeTo(0, fadeMs, pauseNow)
    else pauseNow()
  }, [ensureAudio, fadeVolumeTo, flushProgress, loadEpisode, playAudio])

  const seekTo = useCallback(
    (seconds: number) => {
      const audio = ensureAudio()
      if (!statusRef.current.episodeId) return
      const duration = Number.isFinite(audio.duration) ? audio.duration : statusRef.current.duration
      const target = Math.max(0, Math.min(duration > 0 ? duration - 0.5 : seconds, seconds))
      try {
        audio.currentTime = target
      } catch (error) {
        console.error('[player] seek 失败', error)
      }
      lastPositionRef.current = target
      setStatus((current) => ({ ...current, position: target }))
      flushProgress({ position: target })
    },
    [ensureAudio, flushProgress]
  )

  const skip = useCallback(
    (delta: number) => {
      const audio = ensureAudio()
      seekTo(Math.max(0, audio.currentTime + delta))
    },
    [ensureAudio, seekTo]
  )

  const next = useCallback(() => {
    const data = snapshotRef.current
    if (!data) return
    const upcoming = data.queue[0]
    if (upcoming) {
      loadEpisode(upcoming.episodeId, { autoplay: true })
      return
    }
    // 队列空：按设置「自动续播同节目下一集」（REQ-03-007）；不循环回绕
    const current = statusRef.current.episodeId
    if (!current) return
    if (!settingsRef.current.autoContinueNext) {
      toast('info', t('player.queueEmpty'))
      return
    }
    const candidate = findAutoContinueEpisode(data.episodes, current)
    if (!candidate) {
      toast('info', t('player.noAutoContinue'))
      return
    }
    loadEpisode(candidate.id, { autoplay: true })
    setStatus((currentStatus) => ({ ...currentStatus, autoNext: true }))
  }, [loadEpisode])

  loadEpisodeRef.current = loadEpisode

  // 启动恢复上次播放（单集 + 位置）：只在首帧尝试一次；不自动播放，由用户点播放
  useEffect(() => {
    if (restoreAttemptedRef.current || !snapshot) return
    restoreAttemptedRef.current = true
    try {
      const raw = window.localStorage.getItem('shiyin:last-playback')
      if (!raw) return
      const saved = JSON.parse(raw) as { episodeId?: string; position?: number }
      if (!saved.episodeId) return
      if (!snapshot.episodes.some((episode) => episode.id === saved.episodeId)) return
      suppressPlaybackErrorRef.current = true
      loadEpisode(saved.episodeId, { autoplay: false })
      pendingRestoreRef.current = Number(saved.position) || 0
    } catch {
      /* 忽略损坏的记忆 */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot])

  // 元数据就绪后精确恢复到上次位置（progress 落盘间隔内也能恢复）
  useEffect(() => {
    if (!status.ready || !status.episodeId || pendingRestoreRef.current <= 0) return
    const target = pendingRestoreRef.current
    pendingRestoreRef.current = 0
    seekTo(target)
  }, [status.ready, status.episodeId, seekTo])

  const previous = useCallback(() => {
    const audio = ensureAudio()
    if (!statusRef.current.episodeId) return
    if (audio.currentTime > 3) {
      seekTo(0)
      return
    }
    const stack = playedStackRef.current
    if (stack.length < 2) {
      seekTo(0)
      return
    }
    stack.pop()
    const target = stack[stack.length - 1]
    suppressStackPushRef.current = true
    loadEpisode(target, { autoplay: true, pushStack: false })
  }, [ensureAudio, loadEpisode, seekTo])

  const setRate = useCallback(
    (rate: number) => {
      const audio = ensureAudio()
      const clamped = Math.max(0.5, Math.min(3, Math.round(rate * 10) / 10))
      audio.playbackRate = clamped
      setStatus((current) => ({ ...current, rate: clamped }))
      void api.settings.update({ playbackRate: clamped }).catch(() => undefined)
    },
    [ensureAudio]
  )

  const setVolume = useCallback(
    (volume: number) => {
      const audio = ensureAudio()
      const clamped = Math.max(0, Math.min(1, volume))
      audio.volume = clamped
      audio.muted = clamped === 0 ? true : false
      setStatus((current) => ({ ...current, volume: clamped, muted: audio.muted }))
      void api.settings.update({ volume: clamped, muted: audio.muted }).catch(() => undefined)
    },
    [ensureAudio]
  )

  const toggleMute = useCallback(() => {
    const audio = ensureAudio()
    audio.muted = !audio.muted
    setStatus((current) => ({ ...current, muted: audio.muted }))
    void api.settings.update({ muted: audio.muted }).catch(() => undefined)
  }, [ensureAudio])

  const stop = useCallback(() => {
    const audio = audioRef.current
    flushProgress()
    if (audio) {
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }
    setStatus((current) => ({ ...current, episodeId: null, playing: false, position: 0, duration: 0, ready: false }))
    updateMediaSession(null)
  }, [flushProgress, updateMediaSession])

  /** 明确暂停（供睡眠定时等系统动作使用，不改当前单集）。 */
  const pausePlayback = useCallback(
    (reason: 'sleep' | 'manual') => {
      const audio = audioRef.current
      if (!audio) return
      if (!audio.paused) audio.pause()
      flushProgress()
      setStatus((current) => ({ ...current, playing: false }))
      if (reason === 'sleep') toast('info', t('toast.sleepReached'))
    },
    [flushProgress, t, toast]
  )

  /* -------------------------------------------------------------- */
  /* 睡眠定时（REQ-03-010）                                          */
  /* -------------------------------------------------------------- */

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
      pausePlayback('sleep')
    }, 1000)
    return () => window.clearInterval(timer)
  }, [sleep.mode, applySleepState, pausePlayback])

  /* -------------------------------------------------------------- */
  /* 播放状态广播（迷你播放器 REQ-03-015，ADR-010）                   */
  /* -------------------------------------------------------------- */

  useEffect(() => {
    const publish = (): void => {
      const data = snapshotRef.current
      const current = statusRef.current
      const currentSettings = settingsRef.current
      const episode = current.episodeId && data ? data.episodes.find((item) => item.id === current.episodeId) ?? null : null
      const podcast = episode && data ? data.podcasts.find((item) => item.id === episode.podcastId) ?? null : null
      api.player.publish(
        buildPlayerBroadcast({
          episode,
          podcast,
          status: current,
          settings: currentSettings
        })
      )
    }
    publish()
    const timer = window.setInterval(publish, 700)
    return () => window.clearInterval(timer)
  }, [])

  /* -------------------------------------------------------------- */
  /* 音频事件绑定                                                    */
  /* -------------------------------------------------------------- */

  // 音频事件统一绑定：远程/本地两个元素共用同一组处理器；只处理当前激活元素的事件
  const attachAudioEvents = useCallback(
    (audio: HTMLAudioElement): void => {
      const isActive = (): boolean => audioRef.current === audio

    const onLoadedMetadata = (): void => {
      if (!isActive()) return
      const resume = resumeRef.current
      if (resume > 0 && Number.isFinite(audio.duration) && audio.duration > 0) {
        try {
          audio.currentTime = Math.min(resume, Math.max(0, audio.duration - 1))
        } catch (error) {
          console.error('[player] 恢复进度失败', error)
        }
      }
      const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : statusRef.current.duration
      setStatus((current) => ({ ...current, duration, ready: true, buffering: false, position: audio.currentTime }))
      if (autoplayRef.current) void playAudio()
    }

    const onTimeUpdate = (): void => {
      if (!isActive()) return
      const position = audio.currentTime
      const delta = position - lastPositionRef.current
      if (!audio.paused && delta > 0 && delta < 3) {
        listenedAccumRef.current += delta
      }
      lastPositionRef.current = position
      setStatus((current) => ({
        ...current,
        position,
        duration: Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : current.duration
      }))
      const now = Date.now()
      // 记住上次播放的单集/位置，供下次启动恢复（REQ-03-012 延伸需求）
      if (now - lastLocalSaveAtRef.current >= 2000 && statusRef.current.episodeId) {
        lastLocalSaveAtRef.current = now
        try {
          window.localStorage.setItem(
            'shiyin:last-playback',
            JSON.stringify({
              episodeId: statusRef.current.episodeId,
              position: audio.currentTime,
              updatedAt: now
            })
          )
        } catch {
          /* 忽略存储失败 */
        }
      }
      if (now - lastSaveAtRef.current >= SAVE_INTERVAL_MS) flushProgress()
      // 媒体会话进度（系统媒体面板的进度条 / 跳动位置），每秒最多更新一次
      if ('mediaSession' in navigator && Number.isFinite(audio.duration) && audio.duration > 0 && now - lastPositionStateAtRef.current > 1000) {
        lastPositionStateAtRef.current = now
        try {
          navigator.mediaSession.setPositionState({
            duration: audio.duration,
            playbackRate: audio.playbackRate,
            position: Math.min(position, audio.duration)
          })
        } catch {
          /* 部分 Chromium 版本不支持 */
        }
      }
    }

    const onWaiting = (): void => setStatus((current) => ({ ...current, buffering: true }))
    const onPlaying = (): void => setStatus((current) => ({ ...current, buffering: false, playing: true, ready: true }))
    const onPause = (): void => setStatus((current) => ({ ...current, playing: false }))
    const onPlay = (): void => setStatus((current) => ({ ...current, playing: true }))
    const onEnded = (): void => {
      if (!isActive()) return
      const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : statusRef.current.duration
      flushProgress({ position: duration, duration })
      setStatus((current) => ({ ...current, playing: false, position: duration }))
      // 「本集结束」睡眠定时：到集尾停住，不自动续播
      if (sleepRef.current.mode === 'endOfEpisode') {
        applySleepState('off', null, 0)
        toast('info', t('toast.sleepReached'))
        return
      }
      next()
    }
    const onError = (): void => {
      if (!isActive()) return
      const code = audio.error?.code ?? 0
      let host = ''
      try {
        host = new URL(decodeRemoteMediaSrc(audio.currentSrc || audio.src)).host
      } catch {
        host = (audio.currentSrc || audio.src || '').slice(0, 80)
      }
      console.error('[player] audio error', { code, host, src: audio.currentSrc || audio.src })
      if (suppressPlaybackErrorRef.current) {
        setStatus((current) => ({ ...current, playing: false, buffering: false, error: null }))
        return
      }
      const currentId = statusRef.current.episodeId
      const episode = currentId ? snapshotRef.current?.episodes.find((item) => item.id === currentId) : null
      const src = audio.currentSrc || audio.src
      const isLocal = /^shiyin-media:\/\//i.test(src) && !isRemoteMediaSrc(src)
      // 已下载文件可能被手动删除/移动：本地协议失败时回退到在线地址重试一次
      if (isLocal && episode?.audioUrl && !localFallbackTriedRef.current.has(episode.id)) {
        localFallbackTriedRef.current.add(episode.id)
        console.warn('[player] 本地文件不可用，回退在线播放', episode.id)
        try {
          audio.src = remoteMediaSrc(normalizeXimalayaAudioUrl(episode.audioUrl))
          audio.load()
          void playAudio()
          toast('info', t('player.localFallback'))
          return
        } catch (fallbackError) {
          console.error('[player] 回退在线播放失败', fallbackError)
        }
      }
      const message = t('player.errorDetailed', { code: String(code), host })
      setStatus((current) => ({ ...current, playing: false, buffering: false, error: message }))
      toast('error', message)
    }

      audio.addEventListener('loadedmetadata', onLoadedMetadata)
      audio.addEventListener('timeupdate', onTimeUpdate)
      audio.addEventListener('waiting', onWaiting)
      audio.addEventListener('playing', onPlaying)
      audio.addEventListener('pause', onPause)
      audio.addEventListener('play', onPlay)
      audio.addEventListener('ended', onEnded)
      audio.addEventListener('error', onError)
      audioCleanupsRef.current.push(() => {
        audio.removeEventListener('loadedmetadata', onLoadedMetadata)
        audio.removeEventListener('timeupdate', onTimeUpdate)
        audio.removeEventListener('waiting', onWaiting)
        audio.removeEventListener('playing', onPlaying)
        audio.removeEventListener('pause', onPause)
        audio.removeEventListener('play', onPlay)
        audio.removeEventListener('ended', onEnded)
        audio.removeEventListener('error', onError)
      })
    },
    [applySleepState, flushProgress, next, playAudio, t, toast]
  )
  attachAudioRef.current = attachAudioEvents

  useEffect(() => {
    ensurePlainAudio()
    return () => {
      hlsRef.current?.destroy()
      hlsRef.current = null
      for (const cleanup of audioCleanupsRef.current) cleanup()
      audioCleanupsRef.current = []
      try {
        void audioContextRef.current?.close()
      } catch {
        /* ignore */
      }
    }
  }, [ensurePlainAudio])

  /* 退出前尽力保存一次（主进程退出时还会 flushNow） */
  useEffect(() => {
    const handler = (): void => flushProgress()
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [flushProgress])

  /* -------------------------------------------------------------- */
  /* 快捷键与托盘命令（REQ-03-013 / 11-001）                          */
  /* -------------------------------------------------------------- */

  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null): boolean => {
      const element = target as HTMLElement | null
      if (!element) return false
      const tag = element.tagName
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || element.isContentEditable
    }

    const onKeyDown = (event: KeyboardEvent): void => {
      if (isTypingTarget(event.target)) return
      if (event.metaKey || event.ctrlKey) {
        if (event.key.toLowerCase() === 'k') {
          const search = document.querySelector<HTMLInputElement>('[data-search-input]')
          if (search) {
            event.preventDefault()
            search.focus()
          }
        }
        return
      }
      switch (event.key) {
        case ' ':
          event.preventDefault()
          toggle()
          break
        case 'ArrowLeft':
          event.preventDefault()
          skip(-settingsRef.current.skipBackSec)
          break
        case 'ArrowRight':
          event.preventDefault()
          skip(settingsRef.current.skipForwardSec)
          break
        case 'j':
        case 'J':
          skip(-settingsRef.current.skipBackSec)
          break
        case 'l':
        case 'L':
          skip(settingsRef.current.skipForwardSec)
          break
        case 'k':
        case 'K':
          toggle()
          break
        case 'm':
        case 'M':
          toggleMute()
          break
        case 'n':
        case 'N':
          next()
          break
        case 'p':
        case 'P':
          previous()
          break
        case 'f':
        case 'F':
          if (document.fullscreenElement) void document.exitFullscreen()
          else void document.documentElement.requestFullscreen().catch(() => undefined)
          break
        case '[':
          setVolume(Math.max(0, statusRef.current.volume - 0.05))
          break
        case ']':
          setVolume(Math.min(1, statusRef.current.volume + 0.05))
          break
        default: {
          if (/^[0-9]$/.test(event.key)) {
            const audio = audioRef.current
            const duration = audio && Number.isFinite(audio.duration) ? audio.duration : statusRef.current.duration
            if (duration > 0) seekTo((Number(event.key) / 10) * duration)
          }
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [next, previous, seekTo, setVolume, skip, toggle, toggleMute])

  useEffect(() => {
    const off = api.onEvent((event: AppEvent) => {
      if (event.type !== 'command') return
      switch (event.command) {
        case 'play-pause':
          toggle()
          break
        case 'next':
          next()
          break
        case 'prev':
          previous()
          break
        case 'seek-forward':
          skip(settingsRef.current.skipForwardSec)
          break
        case 'seek-back':
          skip(-settingsRef.current.skipBackSec)
          break
        case 'seek-to':
          if (typeof event.seekTo === 'number' && Number.isFinite(event.seekTo)) seekTo(event.seekTo)
          break
      }
    })
    return off
  }, [next, previous, seekTo, skip, toggle])

  // 系统媒体面板播放状态（Windows SMTC 依赖它区分 playing/paused/none）
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    try {
      navigator.mediaSession.playbackState = mediaSessionPlaybackState({
        episodeId: status.episodeId,
        playing: status.playing
      })
    } catch {
      /* 旧 Chromium 忽略 */
    }
  }, [status.episodeId, status.playing])

  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
      ['play', () => toggle()],
      ['pause', () => toggle()],
      ['nexttrack', () => next()],
      ['previoustrack', () => previous()],
      ['seekbackward', (details) => skip(-(details.seekOffset ?? settingsRef.current.skipBackSec))],
      ['seekforward', (details) => skip(details.seekOffset ?? settingsRef.current.skipForwardSec)],
      [
        'seekto',
        (details) => {
          if (typeof details.seekTime === 'number') seekTo(details.seekTime)
        }
      ]
    ]
    for (const [action, handler] of handlers) {
      try {
        navigator.mediaSession.setActionHandler(action, handler)
      } catch {
        /* 某些动作在旧 Chromium 不支持 */
      }
    }
    return () => {
      for (const [action] of handlers) {
        try {
          navigator.mediaSession.setActionHandler(action, null)
        } catch {
          /* ignore */
        }
      }
    }
  }, [next, previous, seekTo, skip, toggle])

  const value = useMemo<PlayerContextValue>(
    () => ({
      status,
      currentEpisode,
      sleep,
      playEpisode,
      toggle,
      seekTo,
      skip,
      next,
      previous,
      setRate,
      setVolume,
      toggleMute,
      stop,
      setSleepTimer
    }),
    [
      status,
      currentEpisode,
      sleep,
      playEpisode,
      toggle,
      seekTo,
      skip,
      next,
      previous,
      setRate,
      setVolume,
      toggleMute,
      stop,
      setSleepTimer
    ]
  )

  return <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>
}

export function usePlayer(): PlayerContextValue {
  const context = useContext(PlayerContext)
  if (!context) throw new Error('usePlayer 必须在 PlayerProvider 内使用')
  return context
}

/** 队列头部 + 当前播放派生信息，供各视图共享。 */
export function useUpcoming(): { current: Episode | null; upcoming: QueueRef[] } {
  const app = useApp()
  const player = usePlayer()
  return useMemo(
    () => ({
      current: player.currentEpisode,
      upcoming: app.snapshot?.queue ?? []
    }),
    [player.currentEpisode, app.snapshot]
  )
}
