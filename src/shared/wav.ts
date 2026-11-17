/**
 * WAV 编码（REQ-07-003 音频片段导出）。
 *
 * 16-bit PCM、可单/双声道；只做编码（渲染进程用 Web Audio 解码/切片后调用），
 * 不依赖 ffmpeg/原生模块，跨平台纯函数。
 */
export interface WavEncodeOptions {
  sampleRate: number
  channels: Float32Array[]
  /** 是否做削波保护（默认 true，钳制到 [-1,1]）。 */
  clamp?: boolean
}

/** Float32 PCM → 16-bit PCM WAV 字节（RIFF/WAVE/fmt/data）。 */
export function encodeWav(options: WavEncodeOptions): Uint8Array {
  const { sampleRate, channels } = options
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new Error('无效采样率')
  if (!Array.isArray(channels) || channels.length === 0) throw new Error('没有音频声道')
  if (channels.length > 2) throw new Error('最多支持双声道')
  const frames = Math.min(...channels.map((channel) => channel.length))
  if (!Number.isFinite(frames) || frames <= 0) throw new Error('音频为空')
  const channelCount = channels.length
  const bytesPerSample = 2
  const dataSize = frames * channelCount * bytesPerSample
  const buffer = new ArrayBuffer(44 + dataSize)
  const view = new DataView(buffer)
  const writeString = (offset: number, value: string): void => {
    for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index))
  }

  writeString(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeString(8, 'WAVE')
  writeString(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, channelCount, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * channelCount * bytesPerSample, true)
  view.setUint16(32, channelCount * bytesPerSample, true)
  view.setUint16(34, 16, true)
  writeString(36, 'data')
  view.setUint32(40, dataSize, true)

  const clampEnabled = options.clamp !== false
  let offset = 44
  for (let frame = 0; frame < frames; frame += 1) {
    for (let channel = 0; channel < channelCount; channel += 1) {
      let sample = channels[channel][frame] ?? 0
      if (clampEnabled) sample = Math.max(-1, Math.min(1, sample))
      view.setInt16(offset, sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff), true)
      offset += bytesPerSample
    }
  }
  return new Uint8Array(buffer)
}

/** 切片：按采样率从声道数组中截取 [startSec, endSec)。 */
export function sliceChannels(channels: Float32Array[], sampleRate: number, startSec: number, endSec: number): Float32Array[] {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new Error('无效采样率')
  if (!(endSec > startSec)) throw new Error('片段区间无效')
  const start = Math.max(0, Math.floor(startSec * sampleRate))
  const end = Math.max(start, Math.ceil(endSec * sampleRate))
  return channels.map((channel) => channel.subarray(start, Math.min(end, channel.length)))
}
