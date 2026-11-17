import { encodeWav, sliceChannels } from '@shared/wav'
import { api } from './api'

/**
 * 音频片段导出（REQ-07-003）。
 *
 * 仅支持本地/已下载音频（`shiyin-media://`）：fetch → decodeAudioData → 按秒切片
 * → 16-bit PCM WAV（最多双声道）→ 主进程保存对话框写文件。远程流不抓取（CORS/隐私）。
 */
export async function exportAudioClip(input: {
  url: string
  startSec: number
  endSec: number
  suggestedName: string
}): Promise<{ canceled: boolean; path?: string }> {
  if (!(input.endSec > input.startSec)) throw new Error('片段区间无效')
  const response = await fetch(input.url)
  if (!response.ok) throw new Error(`音频读取失败（${response.status}）`)
  const context = new AudioContext()
  try {
    const buffer = await context.decodeAudioData((await response.arrayBuffer()).slice(0))
    const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, index) => buffer.getChannelData(index))
    const sliced = sliceChannels(channels, buffer.sampleRate, input.startSec, input.endSec)
    for (const channel of sliced) if (channel.length === 0) throw new Error('片段区间超出音频长度')
    const wav = encodeWav({ sampleRate: buffer.sampleRate, channels: sliced })
    return await api.clips.save({ data: wav, suggestedName: input.suggestedName })
  } finally {
    void context.close().catch(() => {})
  }
}
