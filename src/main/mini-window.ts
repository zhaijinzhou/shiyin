import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import { IPC, type PlayerBroadcast, type PlayerCommand } from '@shared/contracts'

/**
 * 迷你播放器窗口（REQ-03-015）。
 *
 * 架构：主窗口渲染进程是唯一持有 HTMLAudioElement 的「播放器事实来源」，
 * 它通过 `player:publish` 把状态广播给主进程；主进程缓存最新状态并推送给迷你窗口
 * （`player:push`）。迷你窗口只发命令（`mini:command`），由主进程转发给主窗口执行。
 * 这样两个窗口不会各自播放同一集，也不会出现状态双源。
 */

export interface MiniPlayerDeps {
  preloadPath: string
  rendererHtmlPath: string
  devUrl?: string
  onCommand: (command: PlayerCommand, seekTo?: number) => void
  onShowMain: () => void
}

const MINI_WIDTH = 392
const MINI_HEIGHT = 152
const MINI_MARGIN = 18

export class MiniPlayerWindow {
  private window: BrowserWindow | null = null
  private latest: PlayerBroadcast | null = null
  private readonly deps: MiniPlayerDeps

  constructor(deps: MiniPlayerDeps) {
    this.deps = deps
  }

  isOpen(): boolean {
    return Boolean(this.window && !this.window.isDestroyed())
  }

  toggle(): boolean {
    if (this.isOpen()) {
      this.close()
      return false
    }
    this.open()
    return true
  }

  open(): void {
    if (this.isOpen()) {
      this.window?.show()
      return
    }
    const display = screen.getPrimaryDisplay()
    const { x, y, width, height } = display.workArea
    const window = new BrowserWindow({
      width: MINI_WIDTH,
      height: MINI_HEIGHT,
      x: Math.round(x + width - MINI_WIDTH - MINI_MARGIN),
      y: Math.round(y + height - MINI_HEIGHT - MINI_MARGIN),
      minWidth: MINI_WIDTH,
      minHeight: MINI_HEIGHT,
      maxWidth: MINI_WIDTH * 2,
      maxHeight: MINI_HEIGHT * 2,
      resizable: false,
      frame: false,
      alwaysOnTop: true,
      skipTaskbar: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      backgroundColor: '#0b0e14',
      show: false,
      title: '拾音 · 迷你播放器',
      webPreferences: {
        preload: this.deps.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        webviewTag: false,
        spellcheck: false
      }
    })
    this.window = window
    window.setAlwaysOnTop(true, 'floating')
    window.on('ready-to-show', () => {
      window.show()
      if (this.latest) window.webContents.send(IPC.playerPush, this.latest)
    })
    window.on('closed', () => {
      this.window = null
    })
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

    const query: Record<string, string> = { mini: '1' }
    if (this.latest) {
      query.theme = this.latest.theme
      query.locale = this.latest.locale
    }
    const search = new URLSearchParams(query).toString()
    if (this.deps.devUrl) {
      void window.loadURL(`${this.deps.devUrl}?${search}`)
    } else {
      void window.loadFile(this.deps.rendererHtmlPath, { query })
    }
  }

  close(): void {
    if (!this.window || this.window.isDestroyed()) {
      this.window = null
      return
    }
    this.window.close()
    this.window = null
  }

  showMain(): void {
    this.deps.onShowMain()
  }

  /** 缓存并推送最新播放器状态（主窗口每次状态变化调用）。 */
  push(state: PlayerBroadcast): void {
    this.latest = state
    if (this.isOpen() && this.window && !this.window.isDestroyed()) {
      this.window.webContents.send(IPC.playerPush, state)
    }
  }

  getLast(): PlayerBroadcast | null {
    return this.latest
  }

  getWindow(): BrowserWindow | null {
    return this.window && !this.window.isDestroyed() ? this.window : null
  }

  /** 迷你窗口发来的命令 → 主窗口。 */
  dispatchCommand(command: PlayerCommand, seekTo?: number): void {
    this.deps.onCommand(command, seekTo)
  }

  destroy(): void {
    if (this.window && !this.window.isDestroyed()) this.window.destroy()
    this.window = null
  }
}

export function miniPreloadPath(dirname: string): string {
  return join(dirname, '../preload/index.js')
}
