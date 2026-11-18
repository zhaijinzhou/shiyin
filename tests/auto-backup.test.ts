import { describe, expect, it } from 'vitest'
import {
  classifyBackupFile,
  formatAutoBackupName,
  formatBackupBytes,
  parseAutoBackupTime,
  selectAutoBackupEvictions
} from '../src/shared/backup'

describe('自动备份命名与淘汰策略', () => {
  it('按本地时间生成可解析的文件名', () => {
    const name = formatAutoBackupName(new Date(2026, 10, 18, 20, 5, 7))
    expect(name).toBe('auto-20261118-200507.json')
    expect(parseAutoBackupTime(name)).not.toBeNull()
  })

  it('忽略非自动备份文件', () => {
    expect(parseAutoBackupTime('library-2026-11-18T00-00-00-000Z.json')).toBeNull()
  })

  it('保留最新 N 份，返回最旧需要删除的', () => {
    const files = [
      'auto-20261118-100000.json',
      'auto-20261117-100000.json',
      'auto-20261116-100000.json',
      'auto-20261115-100000.json'
    ]
    expect(selectAutoBackupEvictions(files, 2).sort()).toEqual([
      'auto-20261115-100000.json',
      'auto-20261116-100000.json'
    ])
  })

  it('数量不足时不删除', () => {
    expect(selectAutoBackupEvictions(['auto-20261118-100000.json'], 7)).toEqual([])
    expect(selectAutoBackupEvictions([], 7)).toEqual([])
  })
})

describe('备份类型与大小展示', () => {
  it('区分自动备份/迁移备份/其他文件', () => {
    expect(classifyBackupFile('auto-20261118-205153.json')).toBe('auto')
    expect(classifyBackupFile('library-2026-11-18T00-00-00-000Z.json')).toBe('migration')
    expect(classifyBackupFile('manual.json')).toBe('other')
  })

  it('按 KB/MB 展示大小', () => {
    expect(formatBackupBytes(512)).toBe('1 KB')
    expect(formatBackupBytes(72 * 1024)).toBe('72 KB')
    expect(formatBackupBytes(2.5 * 1024 * 1024)).toBe('2.5 MB')
  })
})
