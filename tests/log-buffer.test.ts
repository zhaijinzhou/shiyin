import { describe, expect, it } from 'vitest'
import { createLogBuffer, formatLogEntries } from '../src/shared/log-buffer'

describe('日志环形缓冲', () => {
  it('超过容量丢弃最旧日志', () => {
    const buffer = createLogBuffer(3)
    for (let index = 0; index < 5; index += 1) buffer.push('info', `line-${index}`)
    const messages = buffer.snapshot().map((entry) => entry.message)
    expect(messages).toEqual(['line-2', 'line-3', 'line-4'])
    expect(buffer.size()).toBe(3)
  })

  it('格式化包含时间与级别', () => {
    const buffer = createLogBuffer(2)
    buffer.push('error', 'boom', new Date('2026-11-18T00:00:00.000Z'))
    const [line] = formatLogEntries(buffer.snapshot())
    expect(line).toBe('2026-11-18T00:00:00.000Z [error] boom')
  })
})
