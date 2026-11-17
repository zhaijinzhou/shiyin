import { useMemo } from 'react'
import { computeListeningDashboard, formatListenedHours } from '@shared/listening-stats'
import { useApp } from '../state/AppProvider'
import { useI18n } from '../hooks/useI18n'
import { Icon } from '../components/Icons'

/**
 * 收听统计与年度回顾（REQ-14-001 基础版）。
 * 全部数据来自本地播放历史，不上传；口径见 docs/11 D-046。
 */
export function StatsView(): JSX.Element {
  const app = useApp()
  const { t } = useI18n()
  const snapshot = app.snapshot

  const dashboard = useMemo(
    () =>
      computeListeningDashboard({
        history: snapshot?.history ?? [],
        episodes: snapshot?.episodes ?? [],
        podcasts: snapshot?.podcasts ?? [],
        now: Date.now()
      }),
    [snapshot?.history, snapshot?.episodes, snapshot?.podcasts]
  )

  const maxHour = Math.max(1, ...dashboard.byHour)
  const maxMonth = Math.max(1, ...dashboard.byMonth.map((month) => month.seconds))
  const totalPodcastSeconds = Math.max(1, dashboard.topPodcasts.reduce((sum, item) => sum + item.seconds, 0))

  return (
    <div className="view stats-view">
      <header className="view-header">
        <div>
          <h1 className="view-title">{t('stats.title')}</h1>
          <p className="view-subtitle">{t('stats.subtitle', { year: dashboard.year.year })}</p>
        </div>
        <div className="stats-year-card">
          <span className="stats-year">{dashboard.year.year}</span>
          <span className="stats-year-line">
            {t('stats.yearLine', {
              time: formatListenedHours(dashboard.year.seconds),
              shows: dashboard.year.shows,
              sessions: dashboard.year.sessions
            })}
          </span>
        </div>
      </header>

      {dashboard.totalListenedSec === 0 ? (
        <div className="empty-state">
          <Icon name="history" size={40} />
          <p>{t('stats.empty')}</p>
        </div>
      ) : (
        <>
          <div className="stat-grid stats-cards">
            <div className="stat-card">
              <span className="stat-value">{formatListenedHours(dashboard.totalListenedSec)}</span>
              <span className="stat-label">{t('stats.total')}</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{dashboard.sessionCount}</span>
              <span className="stat-label">{t('stats.sessions')}</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{dashboard.uniqueDays}</span>
              <span className="stat-label">{t('stats.days')}</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{dashboard.streakDays}</span>
              <span className="stat-label">{t('stats.streak')}</span>
            </div>
          </div>

          <section className="stats-section">
            <div className="section-head">
              <h2 className="section-title">{t('stats.byHour')}</h2>
              <span className="muted small">{t('stats.byHourHint')}</span>
            </div>
            <div className="hour-chart">
              {dashboard.byHour.map((seconds, hour) => (
                <div key={hour} className="hour-bar-wrap" title={`${hour}:00 · ${formatListenedHours(seconds)}`}>
                  <div className="hour-bar" style={{ height: `${Math.round((seconds / maxHour) * 100)}%` }} />
                  <span className="hour-label">{hour % 3 === 0 ? hour : ''}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="stats-section">
            <div className="section-head">
              <h2 className="section-title">{t('stats.byMonth')}</h2>
            </div>
            <div className="month-chart">
              {dashboard.byMonth.map((month) => (
                <div key={month.key} className="month-row">
                  <span className="month-label">{month.key}</span>
                  <div className="month-track">
                    <div className="month-fill" style={{ width: `${Math.round((month.seconds / maxMonth) * 100)}%` }} />
                  </div>
                  <span className="month-value">{formatListenedHours(month.seconds)}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="stats-section">
            <div className="section-head">
              <h2 className="section-title">{t('stats.topShows')}</h2>
            </div>
            {dashboard.topPodcasts.length === 0 ? (
              <p className="muted small">{t('stats.noShows')}</p>
            ) : (
              <div className="top-shows">
                {dashboard.topPodcasts.map((item) => (
                  <div key={item.podcastId} className="top-show-row">
                    <span className="top-show-title">{item.title}</span>
                    <div className="month-track">
                      <div
                        className="month-fill"
                        style={{ width: `${Math.round((item.seconds / totalPodcastSeconds) * 100)}%` }}
                      />
                    </div>
                    <span className="month-value">{formatListenedHours(item.seconds)}</span>
                    <span className="muted small">{t('stats.sessionsCount', { n: item.sessions })}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <p className="muted small stats-footnote">{t('stats.footnote')}</p>
        </>
      )}
    </div>
  )
}
