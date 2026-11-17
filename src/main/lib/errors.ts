import { translate } from '@shared/i18n'
import type { Locale } from '@shared/contracts'

/**
 * 统一错误模型（ADR-006）。
 *
 * 主进程内部抛出 AppError(code)，IPC 边界统一转换为「已本地化的 Error」，
 * 渲染进程只需展示 message。这样界面不必知道错误码与语言的映射关系。
 */
export type ErrorCode =
  | 'network'
  | 'timeout'
  | 'http'
  | 'invalidFeed'
  | 'feedEmpty'
  | 'invalidUrl'
  | 'noFeedFound'
  | 'pathOutside'
  | 'duplicate'
  | 'audio'
  | 'storage'
  | 'unsupported'
  | 'validation'
  | 'unknown'

export class AppError extends Error {
  readonly code: ErrorCode
  readonly detail: string

  constructor(code: ErrorCode, detail = '') {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'AppError'
    this.code = code
    this.detail = detail
  }
}

const CODE_KEYS: Record<ErrorCode, string> = {
  network: 'error.network',
  timeout: 'error.timeout',
  http: 'error.network',
  invalidFeed: 'error.invalidFeed',
  feedEmpty: 'error.feedEmpty',
  invalidUrl: 'toast.invalidUrl',
  noFeedFound: 'toast.noFeedFound',
  pathOutside: 'error.pathOutside',
  duplicate: 'error.duplicate',
  audio: 'error.audio',
  storage: 'error.unknown',
  unsupported: 'error.unknown',
  validation: 'error.validation',
  unknown: 'error.unknown'
}

/** 把任意异常转成用户可读、已本地化的消息。 */
export function localizeError(error: unknown, locale: Locale): Error {
  const appError = error instanceof AppError ? error : null
  const code: ErrorCode = appError ? appError.code : 'unknown'
  const base = translate(locale, CODE_KEYS[code])
  const detail = appError?.detail || (error instanceof Error ? error.message : '')
  const message = detail && detail !== base ? `${base}（${detail}）` : base
  return new Error(message)
}
