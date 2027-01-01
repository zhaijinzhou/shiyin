import { EQ_FREQUENCIES, resolveEqBands } from '@shared/equalizer'
import { rmsToDb } from '@shared/silence'
import { resolveVoiceEnhance } from '@shared/voice-enhance'

/**
 * 本地音频 Web Audio 处理链（ADR-042 / ADR-054）：
 * `MediaElementSource → highpass → compressor → makeupGain → 5-band EQ → analyser → gain → destination`
 * 仅用于本地/已下载音频（远程无 CORS 流绝不接入，避免静音）。
 */
export class LocalAudioGraph {
  private context: AudioContext | null = null
  private eqFilters: BiquadFilterNode[] = []
  private analyser: AnalyserNode | null = null
  private voiceHighpass: BiquadFilterNode | null = null
  private voiceCompressor: DynamicsCompressorNode | null = null
  private voiceMakeup: GainNode | null = null
  private sampleBuffer: Float32Array<ArrayBuffer> | null = null

  get active(): boolean {
    return this.context !== null
  }

  attach(
    audio: HTMLAudioElement,
    initial: { eqPreset: string; eqBands: number[]; voiceEnhance: boolean }
  ): boolean {
    if (this.context) return true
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
      for (let index = 0; index < filters.length - 1; index += 1) {
        filters[index].connect(filters[index + 1])
      }
      const analyser = context.createAnalyser()
      analyser.fftSize = 1024
      filters[filters.length - 1].connect(analyser)
      analyser.connect(gain)
      gain.connect(context.destination)

      this.context = context
      this.eqFilters = filters
      this.analyser = analyser
      this.voiceHighpass = highpass
      this.voiceCompressor = compressor
      this.voiceMakeup = voiceMakeup
      this.sampleBuffer = new Float32Array(new ArrayBuffer(analyser.fftSize * 4))

      this.applyEqualizer(initial.eqPreset, initial.eqBands)
      this.applyVoiceEnhance(initial.voiceEnhance)
      return true
    } catch (error) {
      console.error('[player] 本地音频 Web Audio 图创建失败，降级直连', error)
      this.context = null
      return false
    }
  }

  async resumeIfSuspended(): Promise<void> {
    if (this.context && this.context.state === 'suspended') {
      try {
        await this.context.resume()
      } catch {
        /* ignore */
      }
    }
  }

  applyEqualizer(preset: string, customBands: number[]): void {
    if (this.eqFilters.length === 0 || !this.context) return
    const resolved = resolveEqBands({ preset, customBands })
    const now = this.context.currentTime
    this.eqFilters.forEach((filter, index) => {
      const target = resolved.bands[index] ?? 0
      try {
        filter.gain.setTargetAtTime(target, now, 0.02)
      } catch {
        filter.gain.value = target
      }
    })
    if (resolved.fallback) console.warn('[player] 均衡器配置非法，已回退平直')
  }

  applyVoiceEnhance(enabled: boolean): void {
    if (!this.context || !this.voiceHighpass || !this.voiceCompressor || !this.voiceMakeup) return
    const params = resolveVoiceEnhance(enabled)
    const now = this.context.currentTime
    const smooth = (param: AudioParam, value: number): void => {
      try {
        param.setTargetAtTime(value, now, 0.02)
      } catch {
        param.value = value
      }
    }
    smooth(this.voiceHighpass.frequency, params.highpassHz)
    smooth(this.voiceHighpass.Q, params.highpassQ)
    smooth(this.voiceCompressor.threshold, params.compressor.thresholdDb)
    smooth(this.voiceCompressor.knee, params.compressor.kneeDb)
    smooth(this.voiceCompressor.ratio, params.compressor.ratio)
    smooth(this.voiceCompressor.attack, params.compressor.attackSec)
    smooth(this.voiceCompressor.release, params.compressor.releaseSec)
    smooth(this.voiceMakeup.gain, params.makeupGain)
  }

  /** 读取当前本地音频帧的 RMS dB（用于跳过静音检测）。 */
  measureRmsDb(): number | null {
    if (!this.analyser || !this.sampleBuffer) return null
    this.analyser.getFloatTimeDomainData(this.sampleBuffer)
    let sum = 0
    for (let index = 0; index < this.sampleBuffer.length; index += 1) {
      const value = this.sampleBuffer[index]
      sum += value * value
    }
    return rmsToDb(Math.sqrt(sum / Math.max(1, this.sampleBuffer.length)))
  }

  dispose(): void {
    try {
      void this.context?.close()
    } catch {
      /* ignore */
    }
    this.context = null
    this.eqFilters = []
    this.analyser = null
    this.voiceHighpass = null
    this.voiceCompressor = null
    this.voiceMakeup = null
    this.sampleBuffer = null
  }
}
