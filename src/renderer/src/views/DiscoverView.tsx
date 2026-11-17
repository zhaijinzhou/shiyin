import { useCallback, useEffect, useRef, useState } from 'react'
import type { CatalogPodcast, CatalogSearchResult, FeedPreview } from '@shared/contracts'
import { PODCAST_GENRES } from '@shared/genres'
import { useApp } from '../state/AppProvider'
import { useI18n } from '../hooks/useI18n'
import { api, errorText } from '../lib/api'
import { CoverImage } from '../components/CoverImage'
import { CatalogCard } from '../components/PodcastCards'
import { Icon } from '../components/Icons'

type Mode = 'idle' | 'search' | 'genre'

/** 发现页（REQ-01-001 / 01-003 / 01-004 / 01-007）。 */
export function DiscoverView(): JSX.Element {
  const app = useApp()
  const { t } = useI18n()
  const [term, setTerm] = useState('')
  const [mode, setMode] = useState<Mode>('idle')
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<CatalogSearchResult | null>(null)
  const [activeGenreId, setActiveGenreId] = useState<string | null>(null)
  const [preview, setPreview] = useState<{ feed: FeedPreview; catalog: CatalogPodcast | null } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [featured, setFeatured] = useState<CatalogPodcast[]>([])
  const requestIdRef = useRef(0)

  const subscribedFeeds = new Set((app.snapshot?.podcasts ?? []).map((podcast) => podcast.feedUrl))

  /** 首屏「热门推荐」：静默拉取，失败就退化为纯分类入口（离线可用）。 */
  useEffect(() => {
    let cancelled = false
    void api.catalog
      .browse({ genreId: 'society', country: app.settings.searchCountry, limit: 12 })
      .then((response) => {
        if (!cancelled) setFeatured(response.items.slice(0, 6))
      })
      .catch(() => {
        if (!cancelled) setFeatured([])
      })
    return () => {
      cancelled = true
    }
  }, [])

  const normalizeInput = (value: string): string => {
    const trimmed = value.trim()
    if (/^https?:\/\//i.test(trimmed)) return trimmed
    if (/^[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(trimmed)) return `https://${trimmed}`
    return trimmed
  }

  const runSearch = useCallback(
    async (value: string) => {
      const query = value.trim()
      if (!query) return
      const requestId = requestIdRef.current + 1
      requestIdRef.current = requestId
      setLoading(true)
      setMode('search')
      setActiveGenreId(null)
      setPreview(null)
      try {
        const country = app.settings.searchCountry
        const response = await api.catalog.search({ term: query, country, limit: 30 })
        if (requestIdRef.current === requestId) setResult(response)
      } catch (error) {
        app.toast('error', errorText(error))
      } finally {
        if (requestIdRef.current === requestId) setLoading(false)
      }
    },
    [app]
  )

  const browseGenre = useCallback(
    async (genreId: string) => {
      const requestId = requestIdRef.current + 1
      requestIdRef.current = requestId
      setLoading(true)
      setMode('genre')
      setActiveGenreId(genreId)
      setTerm('')
      setPreview(null)
      try {
        const response = await api.catalog.browse({ genreId, country: app.settings.searchCountry, limit: 24 })
        if (requestIdRef.current === requestId) setResult(response)
      } catch (error) {
        app.toast('error', errorText(error))
      } finally {
        if (requestIdRef.current === requestId) setLoading(false)
      }
    },
    [app]
  )

  /** 粘贴 RSS / 节目主页 / Apple 链接：先解析出 feed，再进预览。 */
  const handlePasteFlow = useCallback(
    async (value: string) => {
      const input = normalizeInput(value)
      setLoading(true)
      try {
        const discovered = await api.feed.discover(input)
        const feed = await api.feed.preview(discovered.feedUrl)
        setPreview({ feed, catalog: null })
        setMode('search')
        setResult({ items: [], usedCountry: 'cn', total: 0 })
        app.toast('info', t('discover.detectedFeed', { url: discovered.feedUrl }))
      } catch (error) {
        app.toast('error', errorText(error))
      } finally {
        setLoading(false)
      }
    },
    [app, t]
  )

  const submit = useCallback(() => {
    const input = normalizeInput(term)
    if (!input) return
    if (/^https?:\/\//i.test(input)) void handlePasteFlow(input)
    else void runSearch(input)
  }, [handlePasteFlow, runSearch, term])

  const openCatalogItem = useCallback(
    async (item: CatalogPodcast) => {
      setBusyId(item.itunesId)
      try {
        if (!item.feedUrl) {
          app.toast('error', t('toast.noFeedFound'))
          return
        }
        const feed = await api.feed.preview(item.feedUrl)
        setPreview({ feed, catalog: item })
      } catch (error) {
        app.toast('error', errorText(error))
      } finally {
        setBusyId(null)
      }
    },
    [app, t]
  )

  const subscribeFromCatalog = useCallback(
    async (item: CatalogPodcast) => {
      setBusyId(item.itunesId)
      const result = await app.runTask(
        () => api.feed.subscribe({ feedUrl: item.feedUrl, itunesId: item.itunesId || undefined }),
        { successToast: t('toast.subscribed', { title: item.title }) }
      )
      setBusyId(null)
      if (result) setPreview(null)
    },
    [app, t]
  )

  const subscribePreview = useCallback(async () => {
    if (!preview) return
    setBusyId('preview')
    const result = await app.runTask(
      () => api.feed.subscribe({ feedUrl: preview.feed.feedUrl, itunesId: preview.catalog?.itunesId }),
      { successToast: t('toast.subscribed', { title: preview.feed.title }) }
    )
    setBusyId(null)
    if (result) {
      setPreview(null)
      app.navigate({ name: 'podcast', podcastId: result.podcast.id })
    }
  }, [app, preview, t])

  return (
    <div className="view discover-view">
      <header className="view-header discover-header">
        <div>
          <h1 className="view-title">{t('discover.title')}</h1>
          <p className="view-subtitle">{t('discover.pasteFeed')}</p>
        </div>
        <div className="search-bar">
          <Icon name="search" size={18} />
          <input
            data-search-input
            type="search"
            value={term}
            placeholder={t('discover.placeholder')}
            onChange={(event) => setTerm(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') submit()
            }}
            spellCheck={false}
          />
          <button className="primary-button small" onClick={submit} disabled={loading || !term.trim()}>
            {t('common.search')}
          </button>
        </div>
      </header>

      {loading ? (
        <div className="state-panel">
          <div className="spinner" />
          <span>{t('discover.searching')}</span>
        </div>
      ) : null}

      {!loading && preview ? (
        <section className="preview-panel">
          <div className="preview-head">
            <CoverImage src={preview.feed.imageUrl || preview.catalog?.imageUrl || ''} alt={preview.feed.title} size={92} radius={14} />
            <div className="preview-meta">
              <h2>{preview.feed.title}</h2>
              <p className="muted">{preview.feed.author || preview.catalog?.author || '—'}</p>
              <div className="chip-row">
                <span className="chip chip-static">{t('podcast.episodeCount', { n: preview.feed.episodeCount })}</span>
                {preview.feed.language ? <span className="chip chip-static">{preview.feed.language}</span> : null}
                {preview.feed.podcasting2.chapters ? <span className="chip chip-static">{t('common.chapters')}</span> : null}
                {preview.feed.podcasting2.transcripts ? <span className="chip chip-static">{t('common.transcripts')}</span> : null}
              </div>
            </div>
            <div className="preview-actions">
              <button className="primary-button" onClick={() => void subscribePreview()} disabled={busyId === 'preview'}>
                {busyId === 'preview' ? t('common.loading') : t('common.subscribe')}
              </button>
              <button className="ghost-button" onClick={() => setPreview(null)}>
                {t('common.close')}
              </button>
            </div>
          </div>
          {preview.feed.description ? <p className="preview-desc">{preview.feed.description}</p> : null}
          <ul className="preview-episodes">
            {preview.feed.episodes.map((episode, index) => (
              <li key={`${episode.title}-${index}`}>
                <span className="preview-episode-title">{episode.title}</span>
                <span className="muted small">{new Date(episode.pubDate || Date.now()).toLocaleDateString()}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {!loading && !preview && mode !== 'idle' && result ? (
        <section>
          <div className="section-head">
            <h2 className="section-title">
              {mode === 'search'
                ? t('discover.resultsFor', { term })
                : PODCAST_GENRES.find((genre) => genre.id === activeGenreId)?.['zh'] ?? t('discover.categories')}
            </h2>
            <span className="muted small">{t('discover.resultCount', { n: result.items.length })}</span>
          </div>
          {result.items.length === 0 ? (
            <div className="state-panel">
              <Icon name="search" size={28} />
              <span>{t('discover.noResults')}</span>
            </div>
          ) : (
            <div className="catalog-grid">
              {result.items.map((item) => (
                <CatalogCard
                  key={item.itunesId || item.feedUrl}
                  item={item}
                  subscribed={subscribedFeeds.has(item.feedUrl)}
                  busy={busyId === item.itunesId}
                  onOpen={() => void openCatalogItem(item)}
                  onSubscribe={() => void subscribeFromCatalog(item)}
                />
              ))}
            </div>
          )}
        </section>
      ) : null}

      {!loading && mode === 'idle' ? (
        <>
          {featured.length > 0 ? (
            <section>
              <div className="section-head">
                <h2 className="section-title">{t('discover.featured')}</h2>
                <span className="muted small">{t('discover.featuredHint')}</span>
              </div>
              <div className="catalog-grid">
                {featured.map((item) => (
                  <CatalogCard
                    key={item.itunesId || item.feedUrl}
                    item={item}
                    subscribed={subscribedFeeds.has(item.feedUrl)}
                    busy={busyId === item.itunesId}
                    onOpen={() => void openCatalogItem(item)}
                    onSubscribe={() => void subscribeFromCatalog(item)}
                  />
                ))}
              </div>
            </section>
          ) : null}
          <section>
            <div className="section-head">
              <h2 className="section-title">{t('discover.categories')}</h2>
              <span className="muted small">{t('discover.searchHint')}</span>
            </div>
            <div className="genre-grid">
              {PODCAST_GENRES.map((genre) => (
                <button key={genre.id} className="genre-card" onClick={() => void browseGenre(genre.id)}>
                  <span className="genre-icon" aria-hidden>
                    {genre.icon}
                  </span>
                  <span className="genre-name">{genre.zh}</span>
                  <span className="genre-en">{genre.en}</span>
                </button>
              ))}
            </div>
          </section>
        </>
      ) : null}
    </div>
  )
}
