import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { WindowBounds } from '@shared/window-state'
import { restoreMainBounds, type WorkArea } from '@shared/window-state'

/**
 * 窗口状态持久化（REQ-11-007）。
 *
 * 存 `<userData>/window-state.json`（不放进 library.json，避免 schema 变更/迁移）；
 * 读取时防御式解析；写入失败静默（窗口位置不是关键数据）。
 */
export interface SavedMainWindow extends WindowBounds {
  maximized?: boolean
}

interface SavedWindowFile {
  main?: Partial<SavedMainWindow>
  version?: number
}

export class WindowStateStore {
  constructor(private readonly filePath: string) {}

  read(): { main: SavedMainWindow | null } {
    try {
      if (!existsSync(this.filePath)) return { main: null }
      const raw = JSON.parse(readFileSync(this.filePath, 'utf8')) as SavedWindowFile
      const main = raw?.main
      if (!main || typeof main !== 'object') return { main: null }
      return { main: main as SavedMainWindow }
    } catch {
      return { main: null }
    }
  }

  saveMain(bounds: WindowBounds, maximized: boolean): void {
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const payload: SavedWindowFile = {
        version: 1,
        main: { ...bounds, maximized }
      }
      writeFileSync(this.filePath, JSON.stringify(payload, null, 2), 'utf8')
    } catch {
      /* 非关键数据，忽略写入失败 */
    }
  }
}

/** 供主进程使用：根据保存值与当前显示器计算恢复 bounds。 */
export function resolveRestoredBounds(saved: Partial<WindowBounds> | null | undefined, workAreas: WorkArea[]): WindowBounds {
  return restoreMainBounds(saved, workAreas)
}
