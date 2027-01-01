import { Menu, Notification, Tray, globalShortcut, nativeImage } from 'electron'
import { existsSync } from 'node:fs'
import { APP_NAME, type AppEvent } from '@shared/contracts'
import type { LibraryStore } from './store/library-store'

export function createAppTray(deps: {
  trayIconPath: string
  fallbackIcon: () => Electron.NativeImage
  onShowMain: () => void
  onCommand: (command: 'play-pause' | 'prev' | 'next') => void
  onToggleMini: () => void
  onQuit: () => void
}): Tray | null {
  const image = existsSync(deps.trayIconPath)
    ? nativeImage.createFromPath(deps.trayIconPath)
    : deps.fallbackIcon().resize({ width: 16, height: 16 })
  let tray: Tray
  try {
    tray = new Tray(image)
  } catch (error) {
    console.error('[main] 托盘创建失败', error)
    return null
  }
  tray.setToolTip(APP_NAME)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `打开 ${APP_NAME}`, click: deps.onShowMain },
      { type: 'separator' },
      { label: '播放 / 暂停', click: () => deps.onCommand('play-pause') },
      { label: '上一集', click: () => deps.onCommand('prev') },
      { label: '下一集', click: () => deps.onCommand('next') },
      { type: 'separator' },
      { label: '迷你播放器', click: deps.onToggleMini },
      { type: 'separator' },
      { label: '退出', click: deps.onQuit }
    ])
  )
  tray.on('click', deps.onShowMain)
  return tray
}

/**
 * 注册系统级媒体键（REQ-11-002）。默认关闭，开启后将媒体键转发为播放器命令。
 */
export function syncGlobalShortcuts(
  store: LibraryStore,
  emitEvent: (event: AppEvent) => void
): void {
  try {
    globalShortcut.unregisterAll()
  } catch (error) {
    console.error('[shortcut] 注销失败', error)
  }
  if (!store.getSettings().globalShortcuts) return
  const bindings: Array<[string, AppEvent & { type: 'command' }]> = [
    ['MediaPlayPause', { type: 'command', command: 'play-pause' }],
    ['MediaNextTrack', { type: 'command', command: 'next' }],
    ['MediaPreviousTrack', { type: 'command', command: 'prev' }],
    ['MediaStop', { type: 'command', command: 'play-pause' }]
  ]
  let registered = 0
  for (const [accelerator, event] of bindings) {
    try {
      const ok = globalShortcut.register(accelerator, () => emitEvent(event))
      if (ok) registered += 1
      else console.warn(`[shortcut] 注册失败（可能被占用）：${accelerator}`)
    } catch (error) {
      console.error(`[shortcut] 注册异常：${accelerator}`, error)
    }
  }
  console.log(`[shortcut] 已注册 ${registered}/${bindings.length} 个全局媒体键`)
}

export function showDesktopNotification(
  store: LibraryStore,
  iconPath: string,
  title: string,
  body: string
): void {
  if (!store.getSettings().notifications) return
  if (!Notification.isSupported()) return
  try {
    new Notification({
      title,
      body,
      icon: iconPath,
      // 默认静音：订阅刷新/下载完成可能频繁触发系统通知音
      silent: !store.getSettings().notificationSound
    }).show()
  } catch (error) {
    console.error('[main] 通知失败', error)
  }
}
