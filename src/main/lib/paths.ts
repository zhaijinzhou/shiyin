import { resolve, sep } from 'node:path'
import type { LibraryStore } from '../store/library-store'

/** 路径是否位于给定根目录内（含根目录本身）。 */
export function isInsideRoot(filePath: string, roots: string[]): boolean {
  const resolved = resolve(filePath)
  return roots.some((root) => {
    const base = resolve(root)
    return resolved === base || resolved.startsWith(base + sep)
  })
}

/**
 * 是否为本地库中记录过的下载文件（ADR-007 / KI-004）。
 *
 * 用户修改下载目录后，旧文件仍按绝对路径记录在 `episode.download.filePath`；
 * 这些文件必须继续可播放/可删除，否则「换目录」会让已下载内容失效。
 * 只信任由下载器写入过的路径记录，不接受渲染进程传入的任意路径。
 */
export function isRecordedDownloadPath(store: LibraryStore, filePath: string): boolean {
  const resolved = resolve(filePath)
  return store.raw().episodes.some((episode) => {
    const recorded = episode.download.filePath
    return typeof recorded === 'string' && recorded.length > 0 && resolve(recorded) === resolved
  })
}

/** 允许读取/删除/在资源管理器中显示的本地文件路径判定。 */
export function isAllowedLocalFile(
  store: LibraryStore,
  filePath: string,
  extraRoots: string[] = []
): boolean {
  const roots = [store.getSettings().downloadDir, ...extraRoots]
  return isInsideRoot(filePath, roots) || isRecordedDownloadPath(store, filePath)
}
