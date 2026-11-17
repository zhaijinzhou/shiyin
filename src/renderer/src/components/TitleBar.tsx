import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { useApp } from '../state/AppProvider'
import { useI18n } from '../hooks/useI18n'
import { Icon } from './Icons'

/** 无边框窗口的自定义标题栏：可拖拽区域 + 窗口按钮（REQ-09-002 / 11-007）。 */
export function TitleBar(): JSX.Element {
  const { snapshot } = useApp()
  const { t } = useI18n()
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    let disposed = false
    void api.window.isMaximized().then((value) => {
      if (!disposed) setMaximized(value)
    })
    return () => {
      disposed = true
    }
  }, [])

  const toggleMaximize = async (): Promise<void> => {
    const value = await api.window.toggleMaximize()
    setMaximized(value)
  }

  return (
    <header className="titlebar">
      <div className="titlebar-drag">
        <div className="brand">
          <span className="brand-mark">
            <Icon name="wave" size={16} />
          </span>
          <span className="brand-name">{t('app.name')}</span>
          {snapshot ? <span className="brand-version">v{snapshot.appVersion}</span> : null}
        </div>
      </div>
      <div className="titlebar-actions">
        <button className="window-button" onClick={() => api.window.minimize()} aria-label={t('window.minimize')} title={t('window.minimize')}>
          <Icon name="minimize" size={14} />
        </button>
        <button
          className="window-button"
          onClick={() => void toggleMaximize()}
          aria-label={maximized ? t('window.restore') : t('window.maximize')}
          title={maximized ? t('window.restore') : t('window.maximize')}
        >
          <Icon name={maximized ? 'restore' : 'maximize'} size={13} />
        </button>
        <button className="window-button window-close" onClick={() => api.window.close()} aria-label={t('window.close')} title={t('window.closeToTray')}>
          <Icon name="close" size={14} />
        </button>
      </div>
    </header>
  )
}
