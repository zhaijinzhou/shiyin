import { Component, type ErrorInfo, type ReactNode } from 'react'
import type { Locale } from '@shared/contracts'
import { translate } from '@shared/i18n'
import { Icon } from './Icons'

interface ErrorBoundaryProps {
  children: ReactNode
  locale: Locale
  /** 当该键变化时（例如切换路由）自动复位错误态。 */
  resetKey?: string
  /** 可选：仅静默隐藏失败的浮层宿主，不展示整页兜底。 */
  silentFallback?: boolean
  onResetHome?: () => void
}

interface ErrorBoundaryState {
  error: Error | null
}

/**
 * React 渲染错误边界：隔离单个视图或浮层的异常，防止整个应用白屏或中断播放。
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[renderer] ErrorBoundary caught error:', error, info.componentStack)
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null })
    }
  }

  private retry = (): void => {
    this.setState({ error: null })
  }

  render(): ReactNode {
    const { error } = this.state
    if (!error) return this.props.children
    if (this.props.silentFallback) return null

    const t = (key: string): string => translate(this.props.locale, key)
    return (
      <div className="view" role="alert">
        <div className="empty-state">
          <Icon name="wave" size={36} />
          <h2>{t('errorBoundary.title')}</h2>
          <p className="muted">{t('errorBoundary.hint')}</p>
          <p className="muted small">{error.message}</p>
          <div className="button-row">
            <button className="primary-button" onClick={this.retry}>
              {t('errorBoundary.retry')}
            </button>
            {this.props.onResetHome ? (
              <button
                className="ghost-button"
                onClick={() => {
                  this.setState({ error: null })
                  this.props.onResetHome?.()
                }}
              >
                {t('errorBoundary.backHome')}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    )
  }
}
