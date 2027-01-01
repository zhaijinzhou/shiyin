import { registerContentIpc } from './ipc/content'
import { registerDownloadIpc } from './ipc/downloads'
import { createIpcRegistrar, type IpcContext } from './ipc/helpers'
import { registerLibraryIpc } from './ipc/library'
import { registerSystemIpc } from './ipc/system'

export type { IpcContext }

/**
 * IPC 注册入口（ADR-004）。
 *
 * 按领域拆分为 library / content / downloads / system 四个子模块：
 * - 所有 handler 统一经过 `handle()` 包装：业务异常 → 已本地化 Error；
 * - 渲染进程只能通过这些 handler 触达文件系统与网络；
 * - 每次写操作后广播快照，渲染层始终以快照为唯一事实来源。
 */
export function registerIpcHandlers(context: IpcContext): void {
  const registrar = createIpcRegistrar(context)
  registerLibraryIpc(registrar)
  registerContentIpc(registrar)
  registerDownloadIpc(registrar)
  registerSystemIpc(registrar)
}
