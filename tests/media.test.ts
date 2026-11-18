import { describe, expect, it } from 'vitest'
import { sniffAudioMime } from '../src/shared/media'

describe('音频 MIME 嗅探（下载文件扩展名可能不准）', () => {
  it('识别常见容器', () => {
    expect(sniffAudioMime(new TextEncoder().encode('ID3\x04\x00'), 'application/octet-stream')).toBe('audio/mpeg')
    expect(sniffAudioMime(new Uint8Array([0xff, 0xfb, 0x90, 0x64]), 'application/octet-stream')).toBe('audio/mpeg')
    expect(sniffAudioMime(new TextEncoder().encode('\x00\x00\x00\x20ftypM4A '), 'application/octet-stream')).toBe('audio/mp4')
    expect(sniffAudioMime(new TextEncoder().encode('fLaC\x00\x00'), 'application/octet-stream')).toBe('audio/flac')
    expect(sniffAudioMime(new TextEncoder().encode('OggS\x00'), 'application/octet-stream')).toBe('audio/ogg')
    expect(sniffAudioMime(new TextEncoder().encode('RIFF\x00\x00\x00\x00WAVE'), 'application/octet-stream')).toBe('audio/wav')
  })

  it('无法识别时保留扩展名推断', () => {
    expect(sniffAudioMime(new TextEncoder().encode('<html>'), 'audio/mpeg')).toBe('audio/mpeg')
  })
})
