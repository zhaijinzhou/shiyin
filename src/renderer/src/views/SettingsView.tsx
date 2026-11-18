import { useEffect, useState, type ReactNode } from 'react'
import type { AsrModelProgress, AsrModelStatus, BackupEntry, BuildInfo, MigrationImportResult, Density, Locale, ThemeMode } from '@shared/contracts'
import { formatBackupBytes } from '@shared/backup'
import { useApp } from '../state/AppProvider'
import { useI18n } from '../hooks/useI18n'
import { api } from '../lib/api'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { MigrationDialog } from '../components/MigrationDialog'
import { TracesDialog } from '../components/TracesDialog'
import { Icon } from '../components/Icons'

const ACCENTS = ['#6c8cff', '#22c55e', '#f97316', '#ec4899', '#14b8a6', '#a855f7']
const SKIP_OPTIONS = [5, 10, 15, 20, 30, 45, 60]
const RATES = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.8, 2, 2.5, 3]
const THEMES: ThemeMode[] = ['system', 'light', 'dark', 'oled']

/** 设置页（REQ-11-004 / 11-005 / 11-006 / 02-007 / 05-008 / 12-003 / 12-004）。 */
export function SettingsView(): JSX.Element {
  const app = useApp()
  const { t } = useI18n()
  const settings = app.settings
  const [confirmTraces, setConfirmTraces] = useState(false)
  // 深链：?traces=1 直接打开清理痕迹对话框（截图/调试用）
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('traces') === '1') setConfirmTraces(true)
    const section = params.get('section')
    if (section) {
      window.setTimeout(() => {
        document.getElementById(section)?.scrollIntoView({ block: 'start' })
      }, 300)
    }
  }, [])
  const [confirmReset, setConfirmReset] = useState(false)
  const [migrationResult, setMigrationResult] = useState<MigrationImportResult | null>(null)
  const [asrModel, setAsrModel] = useState<AsrModelStatus | null>(null)
  const [modelProgress, setModelProgress] = useState<AsrModelProgress | null>(null)
  const [modelDownloading, setModelDownloading] = useState(false)
  const [modelError, setModelError] = useState<string | null>(null)
  const [backups, setBackups] = useState<BackupEntry[]>([])
  const [buildInfo, setBuildInfo] = useState<BuildInfo | null>(null)

  useEffect(() => {
    void api.app.buildInfo().then(setBuildInfo).catch(() => setBuildInfo(null))
  }, [])

  const refreshBackups = (): void => {
    void api.backups
      .list()
      .then(setBackups)
      .catch(() => setBackups([]))
  }

  useEffect(() => {
    refreshBackups()
  }, [])

  const restoreBackup = async (entry: BackupEntry): Promise<void> => {
    if (!window.confirm(t('backups.confirmRestore', { file: entry.fileName }))) return
    try {
      const result = await api.backups.restore({ fileName: entry.fileName })
      await refreshBackups()
      app.toast('success', t('backups.restored', { file: entry.fileName, safety: result.safetyBackup }))
    } catch {
      app.toast('error', t('backups.restoreFailed'))
    }
  }

  const refreshAsrModel = (): void => {
    void api.asr
      .modelStatus()
      .then(setAsrModel)
      .catch(() => setAsrModel(null))
  }

  useEffect(() => {
    refreshAsrModel()
    const unsubscribe = api.asr.onModelProgress((event) => {
      setModelProgress(event)
      if (event.phase === 'done' || event.phase === 'error') {
        setModelDownloading(false)
        refreshAsrModel()
      }
    })
    return unsubscribe
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const downloadAsrModel = async (): Promise<void> => {
    setModelDownloading(true)
    setModelError(null)
    try {
      const result = await api.asr.downloadModel()
      if (!result.ok) setModelError(result.message ?? t('settings.asrModelError'))
      refreshAsrModel()
    } catch (error) {
      setModelError(error instanceof Error ? error.message : String(error))
    } finally {
      setModelDownloading(false)
    }
  }

  const update = async (patch: Record<string, unknown>): Promise<void> => {
    await app.runTask(() => api.settings.update(patch as never), { silentError: true })
  }

  const exportOpml = async (): Promise<void> => {
    const result = await app.runTask(() => api.data.exportOpml(), { silentError: true })
    if (result && !result.canceled && result.path) app.toast('success', t('toast.exported', { path: result.path }))
  }

  const importOpml = async (): Promise<void> => {
    const result = await app.runTask(() => api.data.importOpml(), { silentError: true })
    if (!result || result.canceled) return
    if (result.failed.length > 0) app.toast('error', t('toast.importFailed', { n: result.failed.length }))
    else app.toast('success', t('toast.importedSkipped', { n: result.imported, skipped: result.skipped }))
  }

  const exportLibrary = async (): Promise<void> => {
    const result = await app.runTask(() => api.data.exportLibrary(), { silentError: true })
    if (result && !result.canceled && result.path) app.toast('success', t('toast.exported', { path: result.path }))
  }

  const migrateImport = async (): Promise<void> => {
    const result = await app.runTask(() => api.data.migrateImport(), { silentError: true })
    if (!result || result.canceled) return
    setMigrationResult(result)
    if ((result.imported ?? 0) > 0) app.toast('success', t('toast.migrated', { n: result.imported ?? 0 }))
  }

  const copyDiagnostics = async (): Promise<void> => {
    try {
      await api.diagnostics.copySummary()
      app.toast('success', t('settings.diagnosticsCopied'))
    } catch {
      app.toast('error', t('settings.diagnosticsCopyFailed'))
    }
  }

  const exportDiagnostics = async (): Promise<void> => {
    const result = await app.runTask(() => api.diagnostics.export(), { silentError: true })
    if (result && !result.canceled && result.path) {
      app.toast('success', t('settings.diagnosticsExported', { path: result.path }))
    }
  }

  const exportProgress = async (): Promise<void> => {
    const result = await app.runTask(() => api.data.exportProgress({}), { silentError: true })
    if (!result || result.canceled) return
    if (!result.episodeCount) {
      app.toast('info', t('toast.exportEmptyProgress'))
      return
    }
    app.toast(
      'success',
      t('toast.exportedProgress', { n: result.episodeCount, skipped: result.skipped ?? 0 })
    )
  }


  const resetSettings = async (): Promise<void> => {
    setConfirmReset(false)
    await app.runTask(() => api.settings.reset(), { successToast: t('toast.saved') })
  }

  return (
    <div className="view settings-view">
      <header className="view-header">
        <div>
          <h1 className="view-title">{t('settings.title')}</h1>
          <p className="view-subtitle">{t('app.tagline')}</p>
        </div>
      </header>

      <div className="settings-columns">
        <div className="settings-column">
          <Section title={t('settings.appearance')}>
            <Row label={t('settings.theme')}>
              <select aria-label={t('settings.theme')} value={settings.theme} onChange={(event) => void update({ theme: event.target.value })}>
                {THEMES.map((theme) => (
                  <option key={theme} value={theme}>
                    {t(`settings.theme.${theme}`)}
                  </option>
                ))}
              </select>
            </Row>
            <Row label={t('settings.accent')}>
              <div className="swatch-row">
                {ACCENTS.map((color) => (
                  <button
                    key={color}
                    className={`swatch ${settings.accent === color ? 'selected' : ''}`}
                    style={{ background: color }}
                    onClick={() => void update({ accent: color })}
                    aria-label={color}
                  />
                ))}
              </div>
            </Row>
            <Row label={t('settings.fontScale')} hint={`${Math.round(settings.fontScale * 100)}%`}>
              <input
                aria-label={t('settings.fontScale')}
                type="range"
                min={0.8}
                max={1.4}
                step={0.05}
                value={settings.fontScale}
                onChange={(event) => void update({ fontScale: Number(event.target.value) })}
              />
            </Row>
            <Row label={t('settings.density')}>
              <select aria-label={t('settings.density')} value={settings.density} onChange={(event) => void update({ density: event.target.value as Density })}>
                <option value="comfortable">{t('settings.density.comfortable')}</option>
                <option value="compact">{t('settings.density.compact')}</option>
              </select>
            </Row>
            <Row label={t('settings.language')}>
              <select aria-label={t('settings.language')} value={settings.locale} onChange={(event) => void update({ locale: event.target.value as Locale })}>
                <option value="zh-CN">简体中文</option>
                <option value="en-US">English</option>
              </select>
            </Row>
          </Section>

          <Section title={t('settings.playback')}>
            <Row label={t('settings.skipBack')}>
              <select aria-label={t('settings.skipBack')} value={String(settings.skipBackSec)} onChange={(event) => void update({ skipBackSec: Number(event.target.value) })}>
                {SKIP_OPTIONS.map((value) => (
                  <option key={value} value={value}>
                    {t('time.seconds', { n: value })}
                  </option>
                ))}
              </select>
            </Row>
            <Row label={t('settings.skipForward')}>
              <select
                aria-label={t('settings.skipForward')}
                value={String(settings.skipForwardSec)}
                onChange={(event) => void update({ skipForwardSec: Number(event.target.value) })}
              >
                {SKIP_OPTIONS.map((value) => (
                  <option key={value} value={value}>
                    {t('time.seconds', { n: value })}
                  </option>
                ))}
              </select>
            </Row>
            <Row label={t('settings.playbackRate')}>
              <select aria-label={t('settings.playbackRate')} value={String(settings.playbackRate)} onChange={(event) => void update({ playbackRate: Number(event.target.value) })}>
                {RATES.map((rate) => (
                  <option key={rate} value={rate}>
                    {rate.toFixed(1)}×
                  </option>
                ))}
              </select>
            </Row>
            <Row label={t('settings.skipSilence')} hint={t('settings.skipSilenceHint')}>
              <Toggle ariaLabel={t('settings.skipSilence')} checked={settings.skipSilence} onChange={(value) => void update({ skipSilence: value })} />
            </Row>
            {settings.skipSilence ? (
              <>
                <Row label={t('settings.skipSilenceThreshold')}>
                  <select
                    aria-label={t('settings.skipSilenceThreshold')}
                    value={String(settings.skipSilenceThresholdDb)}
                    onChange={(event) => void update({ skipSilenceThresholdDb: Number(event.target.value) })}
                  >
                    <option value="-30">-30 dB</option>
                    <option value="-38">-38 dB</option>
                    <option value="-45">-45 dB</option>
                  </select>
                </Row>
                <Row label={t('settings.skipSilenceMin')}>
                  <select
                    aria-label={t('settings.skipSilenceMin')}
                    value={String(settings.skipSilenceMinSec)}
                    onChange={(event) => void update({ skipSilenceMinSec: Number(event.target.value) })}
                  >
                    <option value="0.5">0.5s</option>
                    <option value="1">1s</option>
                    <option value="1.5">1.5s</option>
                    <option value="2">2s</option>
                  </select>
                </Row>
              </>
            ) : null}
            <Row label={t('settings.voiceEnhance')} hint={t('settings.voiceEnhanceHint')}>
              <Toggle
                ariaLabel={t('settings.voiceEnhance')}
                checked={settings.voiceEnhance}
                onChange={(value) => void update({ voiceEnhance: value })}
              />
            </Row>
            <Row label={t('settings.eqPreset')} hint={t('settings.eqPresetHint')}>
              <select
                aria-label={t('settings.eqPreset')}
                value={settings.eqPreset}
                onChange={(event) => void update({ eqPreset: event.target.value as never })}
              >
                {(['flat', 'voice', 'night', 'podcast', 'custom'] as const).map((preset) => (
                  <option key={preset} value={preset}>{t(`settings.eqPreset.${preset}`)}</option>
                ))}
              </select>
            </Row>
            {settings.eqPreset === 'custom' ? (
              <Row label={t('settings.eqBands')} hint={t('settings.eqBandsHint')} stacked>
                <div className="eq-bands">
                  {['60Hz', '230Hz', '910Hz', '3.6kHz', '14kHz'].map((label, index) => (
                    <label key={label} className="eq-band">
                      <span>{label}</span>
                      <input
                        type="range"
                        min={-12}
                        max={12}
                        step={1}
                        aria-label={`${label} ${t('settings.eqBandGain')}`}
                        value={settings.eqBands[index] ?? 0}
                        onChange={(event) => {
                          const bands = [...(settings.eqBands ?? [0, 0, 0, 0, 0])]
                          bands[index] = Number(event.target.value)
                          void update({ eqBands: bands })
                        }}
                      />
                      <span className="muted small">{settings.eqBands[index] ?? 0} dB</span>
                    </label>
                  ))}
                </div>
              </Row>
            ) : null}
            <Row label={t('settings.crossfade')} hint={t('settings.crossfadeHint')}>
              <select
                aria-label={t('settings.crossfade')}
                value={String(settings.crossfadeSec)}
                onChange={(event) => void update({ crossfadeSec: Number(event.target.value) })}
              >
                <option value="0">{t('settings.crossfadeOff')}</option>
                <option value="0.2">0.2s</option>
                <option value="0.5">0.5s</option>
                <option value="1">1s</option>
                <option value="2">2s</option>
              </select>
            </Row>
            <Row label={t('settings.autoContinueNext')} hint={t('settings.autoContinueNextHint')}>
              <Toggle checked={settings.autoContinueNext} onChange={(value) => void update({ autoContinueNext: value })} ariaLabel={t('settings.autoContinueNext')} />
            </Row>
            <Row label={t('settings.autoArchive')}>
              <Toggle checked={settings.autoArchivePlayed} onChange={(value) => void update({ autoArchivePlayed: value })} ariaLabel={t('settings.autoArchive')} />
            </Row>
          </Section>

          <Section title={t('settings.downloads')} id="downloads">
            <Row label={t('downloads.dir')} stacked>
              <div className="path-row">
                <code className="path-text" title={settings.downloadDir}>
                  {settings.downloadDir || '—'}
                </code>
                <button className="ghost-button small" onClick={() => void app.runTask(() => api.download.pickDirectory(), { silentError: true })}>
                  {t('downloads.pickDir')}
                </button>
              </div>
            </Row>
            <Row label={t('settings.maxConcurrent')}>
              <select
                aria-label={t('settings.maxConcurrent')}
                value={String(settings.maxConcurrentDownloads)}
                onChange={(event) => void update({ maxConcurrentDownloads: Number(event.target.value) })}
              >
                {[1, 2, 3, 4, 5, 6].map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </Row>
            <Row label={t('settings.speedLimit')} hint={t('settings.speedLimitHint')}>
              <select
                aria-label={t('settings.speedLimit')}
                value={String(settings.downloadSpeedLimitKbps)}
                onChange={(event) => void update({ downloadSpeedLimitKbps: Number(event.target.value) })}
              >
                <option value="0">{t('settings.unlimited')}</option>
                <option value="512">{t('settings.speedLimitOption', { value: 512 })}</option>
                <option value="1024">{t('settings.speedLimitOption', { value: 1024 })}</option>
                <option value="2048">{t('settings.speedLimitOption', { value: 2048 })}</option>
                <option value="5120">{t('settings.speedLimitOption', { value: 5120 })}</option>
                <option value="10240">{t('settings.speedLimitOption', { value: 10240 })}</option>
              </select>
            </Row>
            <Row label={t('settings.autoDownload')}>
              <Toggle checked={settings.autoDownloadNew} onChange={(value) => void update({ autoDownloadNew: value })} ariaLabel={t('settings.autoDownload')} />
            </Row>
            <Row label={t('settings.autoDeletePlayed')}>
              <Toggle checked={settings.autoDeletePlayed} onChange={(value) => void update({ autoDeletePlayed: value })} ariaLabel={t('settings.autoDeletePlayed')} />
            </Row>
            <Row label={t('settings.keepLatest')}>
              <select
                aria-label={t('settings.keepLatest')}
                value={String(settings.keepLatestDownloads)}
                onChange={(event) => void update({ keepLatestDownloads: Number(event.target.value) })}
              >
                <option value="0">{t('settings.unlimited')}</option>
                {[5, 10, 20, 50].map((count) => (
                  <option key={count} value={count}>
                    {t('settings.keepOption', { n: count })}
                  </option>
                ))}
              </select>
            </Row>
            <Row label={t('settings.downloadSchedule')}>
              <Toggle
                ariaLabel={t('settings.downloadSchedule')}
                checked={settings.downloadScheduleEnabled}
                onChange={(value) => void update({ downloadScheduleEnabled: value })}
              />
            </Row>
            {settings.downloadScheduleEnabled ? (
              <>
                <Row label={t('settings.downloadScheduleWindow')}>
                  <div className="schedule-window">
                    <select
                      aria-label={t('settings.downloadScheduleWindow')}
                      value={String(settings.downloadScheduleStartHour)}
                      onChange={(event) => void update({ downloadScheduleStartHour: Number(event.target.value) })}
                    >
                      {HOURS.map((hour) => (
                        <option key={hour} value={hour}>
                          {`${String(hour).padStart(2, '0')}:00`}
                        </option>
                      ))}
                    </select>
                    <span className="muted">–</span>
                    <select
                      aria-label={t('settings.downloadScheduleWindow')}
                      value={String(settings.downloadScheduleEndHour)}
                      onChange={(event) => void update({ downloadScheduleEndHour: Number(event.target.value) })}
                    >
                      {HOURS.map((hour) => (
                        <option key={hour} value={hour}>
                          {`${String(hour).padStart(2, '0')}:00`}
                        </option>
                      ))}
                    </select>
                  </div>
                </Row>
                <Row label={t('settings.downloadScheduleCharging')}>
                  <Toggle
                    ariaLabel={t('settings.downloadScheduleCharging')}
                    checked={settings.downloadScheduleRequireCharging}
                    onChange={(value) => void update({ downloadScheduleRequireCharging: value })}
                  />
                </Row>
                <Row label={t('settings.downloadScheduleHint')}>
                  <span className="muted small">{t('settings.downloadScheduleHintValue')}</span>
                </Row>
              </>
            ) : null}
            <Row label={t('settings.maxDownloadStorage')}>
              <select
                aria-label={t('settings.maxDownloadStorage')}
                value={String(settings.maxDownloadStorageMB)}
                onChange={(event) => void update({ maxDownloadStorageMB: Number(event.target.value) })}
              >
                <option value="0">{t('settings.unlimited')}</option>
                {[1024, 2048, 5120, 10240].map((mb) => (
                  <option key={mb} value={mb}>
                    {t('settings.storageOption', { n: mb / 1024 })}
                  </option>
                ))}
              </select>
            </Row>
          </Section>
        </div>

        <div className="settings-column">
          <Section title={t('settings.search')}>
            <Row label={t('settings.searchCountry')}>
              <select
                aria-label={t('settings.searchCountry')}
                value={settings.searchCountry}
                onChange={(event) => void update({ searchCountry: event.target.value })}
              >
                <option value="auto">{t('settings.searchCountry.auto')}</option>
                <option value="cn">{t('settings.searchCountry.cn')}</option>
                <option value="us">{t('settings.searchCountry.us')}</option>
              </select>
            </Row>
          </Section>

          <Section title={t('settings.desktop')}>
            <Row label={t('settings.notifications')}>
              <Toggle checked={settings.notifications} onChange={(value) => void update({ notifications: value })} ariaLabel={t('settings.notifications')} />
            </Row>
            {settings.notifications ? (
              <Row label={t('settings.notificationSound')} hint={t('settings.notificationSoundHint')}>
                <Toggle
                  checked={settings.notificationSound}
                  onChange={(value) => void update({ notificationSound: value })}
                  ariaLabel={t('settings.notificationSound')}
                />
              </Row>
            ) : null}
            <Row label={t('settings.closeToTray')}>
              <Toggle checked={settings.closeToTray} onChange={(value) => void update({ closeToTray: value })} ariaLabel={t('settings.closeToTray')} />
            </Row>
            <Row label={t('settings.autoBackup')} hint={t('settings.autoBackupHint')}>
              <Toggle checked={settings.autoBackup} onChange={(value) => void update({ autoBackup: value })} ariaLabel={t('settings.autoBackup')} />
            </Row>
            <Row label={t('settings.globalShortcuts')} hint={t('settings.globalShortcutsHint')}>
              <Toggle checked={settings.globalShortcuts} onChange={(value) => void update({ globalShortcuts: value })} ariaLabel={t('settings.globalShortcuts')} />
            </Row>
          </Section>

          <Section title={t('settings.asrModelTitle')}>
            <p className="settings-note">{t('settings.asrModelHint')}</p>
            <Row label={t('settings.asrModelState')}>
              <div className="button-row">
                <span className="muted small">
                  {asrModel?.state === 'ready'
                    ? t('settings.asrModelReady', { size: Math.round(asrModel.totalBytes / 1024 / 1024) })
                    : t('settings.asrModelMissing', { size: 240 })}
                </span>
                {modelDownloading ? (
                  <button className="ghost-button small" onClick={() => void api.asr.cancelModelDownload()}>
                    {t('settings.asrModelCancel')}
                  </button>
                ) : asrModel?.state !== 'ready' ? (
                  <button className="ghost-button small" onClick={() => void downloadAsrModel()}>
                    {t('settings.asrModelDownload')}
                  </button>
                ) : null}
              </div>
            </Row>
            {modelDownloading && modelProgress ? (
              <Row label={t('settings.asrModelDownloading')}>
                <div className="button-row">
                  <progress max={100} value={Math.round(modelProgress.overall * 100)} aria-label={t('settings.asrModelDownloading')} />
                  <span className="muted small">
                    {Math.round(modelProgress.overall * 100)}% · {Math.round(modelProgress.downloadedBytes / 1024 / 1024)}MB
                    {modelProgress.speedBytesPerSec ? ` · ${(modelProgress.speedBytesPerSec / 1024 / 1024).toFixed(1)}MB/s` : ''}
                  </span>
                </div>
              </Row>
            ) : null}
            {modelError ? <p className="settings-note">{modelError}</p> : null}
            {asrModel?.state === 'ready' ? <p className="settings-note"><code className="path-text">{asrModel.modelDir}</code></p> : null}
          </Section>

          <Section title={t('settings.data')}>
            <p className="settings-note">
              <Icon name="check" size={14} /> {t('settings.localOnly')}
            </p>
            <Row label={t('settings.dataDir')} stacked>
              <code className="path-text" title={app.snapshot?.paths.userData ?? ''}>
                {app.snapshot?.paths.userData ?? '—'}
              </code>
            </Row>
            <div className="button-row">
              <button className="ghost-button" onClick={() => void exportOpml()}>
                {t('settings.exportOpml')}
              </button>
              <button className="ghost-button" onClick={() => void importOpml()}>
                {t('settings.importOpml')}
              </button>
              <button className="ghost-button" onClick={() => void exportLibrary()}>
                {t('settings.exportLibrary')}
              </button>
              <button className="ghost-button" onClick={() => void exportProgress()}>
                {t('settings.exportProgress')}
              </button>
              <button className="ghost-button" onClick={() => void exportDiagnostics()}>
                {t('settings.exportDiagnostics')}
              </button>
              <button className="ghost-button" onClick={() => void copyDiagnostics()}>
                {t('settings.copyDiagnostics')}
              </button>
              <button className="ghost-button" onClick={() => void migrateImport()}>
                {t('settings.migrateImport')}
              </button>
              <button className="ghost-button" onClick={() => setConfirmTraces(true)}>
                {t('settings.clearTraces')}
              </button>
              <button className="ghost-button danger-ghost" onClick={() => setConfirmReset(true)}>
                {t('settings.reset')}
              </button>
            </div>
            <Row label={t('backups.title')} stacked>
              <div className="backup-panel">
                <div className="button-row">
                  <button className="ghost-button small" onClick={() => void api.backups.openFolder()}>
                    {t('backups.openFolder')}
                  </button>
                  <button className="ghost-button small" onClick={refreshBackups}>
                    {t('backups.refresh')}
                  </button>
                </div>
                {backups.length === 0 ? (
                  <p className="muted small">{t('backups.empty')}</p>
                ) : (
                  <ul className="backup-list">
                    {backups.slice(0, 6).map((entry) => (
                      <li key={entry.fileName} className="backup-item">
                        <div className="backup-meta">
                          <span className="backup-name">{entry.fileName}</span>
                          <span className="muted small">
                            {t(`backups.kind.${entry.kind}`)} · {formatBackupBytes(entry.size)} ·{' '}
                            {new Date(entry.mtime).toLocaleString()}
                          </span>
                        </div>
                        <button className="ghost-button small" onClick={() => void restoreBackup(entry)}>
                          {t('backups.restore')}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Row>
          </Section>

          <Section title={t('settings.keyboard')}>
            <table className="shortcut-table">
              <tbody>
                {[
                  ['settings.keys.playPause', 'Space'],
                  ['settings.keys.seek', '← / →'],
                  ['settings.keys.prevNext', 'P / N'],
                  ['settings.keys.mute', 'M'],
                  ['settings.keys.volume', '[ / ]'],
                  ['settings.keys.search', 'Ctrl + K'],
                  ['settings.keys.escape', 'Esc']
                ].map(([key, value]) => (
                  <tr key={key}>
                    <td>{t(key)}</td>
                    <td>
                      <kbd>{value}</kbd>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>

          <Section title={t('settings.about')}>
            <Row label={t('settings.version', { v: app.snapshot?.appVersion ?? '0.0.0' })}>
              <span className="muted small">{t('settings.aboutCoverage')}</span>
            </Row>
            <Row label={t('settings.buildInfo')}>
              <span className="muted small">
                {buildInfo ? `${buildInfo.buildTime.slice(0, 19)} · ${buildInfo.commit} · ${buildInfo.tag}` : '—'}
              </span>
            </Row>
            <Row label={t('settings.schemaVersion')}>
              <span className="muted small">schema v{app.snapshot?.schemaVersion ?? 1}</span>
            </Row>
            <Row label={t('settings.license')}>
              <span className="muted small">{t('settings.licenseValue')}</span>
            </Row>
          </Section>
        </div>
      </div>

      {migrationResult ? <MigrationDialog result={migrationResult} onClose={() => setMigrationResult(null)} /> : null}

      <TracesDialog open={confirmTraces} onClose={() => setConfirmTraces(false)} />

      <ConfirmDialog
        open={confirmReset}
        title={t('settings.reset')}
        message={t('settings.resetConfirm')}
        danger
        confirmLabel={t('settings.reset')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => void resetSettings()}
        onCancel={() => setConfirmReset(false)}
      />
    </div>
  )
}

const HOURS = Array.from({ length: 24 }, (_, index) => index)

function Section({ title, children, id }: { title: string; children: ReactNode; id?: string }): JSX.Element {
  return (
    <section className="settings-section" id={id}>
      <h2 className="settings-section-title">{title}</h2>
      <div className="settings-section-body">{children}</div>
    </section>
  )
}

function Row({ label, hint, stacked, children }: { label: string; hint?: string; stacked?: boolean; children: ReactNode }): JSX.Element {
  return (
    <div className={`settings-row ${stacked ? 'stacked' : ''}`}>
      <div className="settings-row-label">
        {label}
        {hint ? <span className="settings-row-hint">{hint}</span> : null}
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  )
}

function Toggle({
  checked,
  onChange,
  ariaLabel
}: {
  checked: boolean
  onChange: (value: boolean) => void
  ariaLabel?: string
}): JSX.Element {
  return (
    <button
      className={`toggle ${checked ? 'on' : ''}`}
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      type="button"
    >
      <span className="toggle-knob" />
    </button>
  )
}
