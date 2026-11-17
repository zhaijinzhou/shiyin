/**
 * 语音增强（REQ-04-003）——轻量 DSP 基础版，非 AI 降噪。
 *
 * 仅用于本地/已下载音频的 Web Audio 图：高通滤除低频轰鸣 + 动态压缩收敛动态范围。
 * 没有神经网络降噪/去混响；UI/文档必须如实说明「轻量增强、非 AI 降噪」。
 * 开关通过参数在「启用/旁路」之间切换（节点常驻，避免重连音频图导致播放中断）。
 */
export interface VoiceEnhanceParams {
  highpassHz: number
  highpassQ: number
  compressor: {
    thresholdDb: number
    kneeDb: number
    ratio: number
    attackSec: number
    releaseSec: number
  }
  makeupGain: number
}

export const VOICE_ENHANCE_ENABLED: VoiceEnhanceParams = {
  highpassHz: 90,
  highpassQ: 0.7,
  compressor: {
    thresholdDb: -24,
    kneeDb: 20,
    ratio: 4,
    attackSec: 0.005,
    releaseSec: 0.2
  },
  makeupGain: 1.12
}

/** 旁路参数：高通趋近全通、压缩器 1:1、无补偿增益。 */
export const VOICE_ENHANCE_BYPASS: VoiceEnhanceParams = {
  highpassHz: 20,
  highpassQ: 0.7,
  compressor: {
    thresholdDb: 0,
    kneeDb: 0,
    ratio: 1,
    attackSec: 0.005,
    releaseSec: 0.2
  },
  makeupGain: 1
}

/** 根据开关返回参数副本（避免调用方修改共享常量）。 */
export function resolveVoiceEnhance(enabled: boolean): VoiceEnhanceParams {
  const source = enabled ? VOICE_ENHANCE_ENABLED : VOICE_ENHANCE_BYPASS
  return { ...source, compressor: { ...source.compressor } }
}
