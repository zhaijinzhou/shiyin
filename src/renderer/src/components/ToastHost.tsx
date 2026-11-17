import { useApp } from '../state/AppProvider'
import { useI18n } from '../hooks/useI18n'
import { Icon } from './Icons'

/** 顶部右下角轻提示队列。 */
export function ToastHost(): JSX.Element {
  const { toasts, dismissToast } = useApp()
  const { t } = useI18n()
  return (
    <div className="toast-host" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast toast-${toast.level}`} role="status">
          <span className="toast-message">{toast.message}</span>
          <button className="icon-button toast-close" onClick={() => dismissToast(toast.id)} aria-label={t('common.close')}>
            <Icon name="close" size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}
