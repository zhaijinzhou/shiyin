import type { ShiYinApi } from '@shared/contracts'

declare global {
  interface Window {
    shiyin: ShiYinApi
  }
}

/** preload 暴露的唯一 API。测试与浏览器环境缺失时给出明确错误。 */
export const api: ShiYinApi = window.shiyin

if (!api) {
  // 正常情况下不会发生：页面必须由 Electron 加载
  console.error('[renderer] 未检测到 window.shiyin，preload 可能加载失败')
}

/** 把任意异常转成可展示的文案（主进程已本地化，这里只兜底）。 */
export function errorText(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}
