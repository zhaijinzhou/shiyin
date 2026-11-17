import { createPortal } from 'react-dom'
import type { ReactNode } from 'react'

/** 轻量确认弹层（替代 window.confirm，避免阻塞渲染进程）。 */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = '确定',
  cancelLabel = '取消',
  danger = false,
  children,
  onConfirm,
  onCancel
}: {
  open: boolean
  title: string
  message?: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  children?: ReactNode
  onConfirm: () => void
  onCancel: () => void
}): JSX.Element | null {
  if (!open) return null
  return createPortal(
    <div className="modal-backdrop" onMouseDown={onCancel} role="presentation">
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(event) => event.stopPropagation()}>
        <h3 className="modal-title">{title}</h3>
        {message ? <p className="modal-message">{message}</p> : null}
        {children ? <div className="modal-body">{children}</div> : null}
        <div className="modal-actions">
          <button className="ghost-button" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button className={danger ? 'danger-button' : 'primary-button'} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
