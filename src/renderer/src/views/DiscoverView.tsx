import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CatalogPodcast, CatalogPeopleResult, CatalogPersonHit, CatalogSearchResult, FeedPreview } from '@shared/contracts'
import { PODCAST_GENRES } from '@shared/genres'
import {
  EMPTY_CATALOG_FILTERS,
  applyCatalogFilters,
  hasActiveFilters,
  type CatalogFilters,
  type RegionFilter
} from '@shared/catalog-filter'
import { suggestSearch } from '@shared/search-suggest'
import { useApp } from '../state/AppProvider'
import { useI18n } from '../hooks/useI18n'
import { api, errorText } from '../lib/api'
import { clearRecentSearches, loadRecentSearches, pushRecentSearch, saveRecentSearches } from '../lib/search-history'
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
  const [genreCounts, setGenreCounts] = useState<Record<string, number | null> | null>(null)
  const [genreSampleLimit, setGenreSampleLimit] = useState(50)
  const [filters, setFilters] = useState<CatalogFilters>(EMPTY_CATALOG_FILTERS)
  const [filterOpen, setFilterOpen] = useState(false)
  const [genreError, setGenreError] = useState<string | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const [preview, setPreview] = useState<{ feed: FeedPreview; catalog: CatalogPodcast | null } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [featured, setFeatured] = useState<CatalogPodcast[]>([])
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadRecentSearches())
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const [people, setPeople] = useState<CatalogPeopleResult | null>(null)
  const requestIdRef = useRef(0)

  const subscribedFeeds = new Set((app.snapshot?.podcasts ?? []).map((podcast) => podcast.feedUrl))

  // 深链：?search=关键词 预填并展开联想（截图/调试用）
  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get('search')
    if (!param) return
    setTerm(param)
    setShowSuggestions(true)
  }, [])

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

  /** 分类节目数量（目录侧估算，REQ-01-003）：失败时静默降级为「—」。 */
  useEffect(() => {
    let cancelled = false
    void api.catalog
      .genreCounts({ country: app.settings.searchCountry })
      .then((response) => {
        if (!cancelled) {
          setGenreCounts(response.counts)
          setGenreSampleLimit(response.sampleLimit)
        }
      })
      .catch(() => {
        if (!cancelled) setGenreCounts(null)
      })
    return () => {
      cancelled = true
    }
  }, [app.settings.searchCountry])

  // 深链：?region=cn|us|other 预设地区筛选并展开面板（截图/调试用）
  useEffect(() => {
    const region = new URLSearchParams(window.location.search).get('region')
    if (region !== 'cn' && region !== 'us' && region !== 'other') return
    setFilters({ regions: [region as RegionFilter], languages: [], duration: 'any' })
    setFilterOpen(true)
  }, [])

  // 深链：?scroll=genres 滚动到分类区（截图/调试用）
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('scroll') !== 'genres') return
    const timer = window.setTimeout(() => {
      document.querySelector('.genre-grid')?.scrollIntoView({ block: 'start' })
    }, 1200)
    return () => window.clearTimeout(timer)
  }, [])

  const normalizeInput = (value: string): string => {
    const trimmed = value.trim()
    if (/^https?:\/\//i.test(trimmed)) return trimmed
    if (/^[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(trimmed)) return `https://${trimmed}`
    return trimmed
  }

  const libraryTitles = useMemo(
    () => (app.snapshot?.podcasts ?? []).map((podcast) => podcast.title),
    [app.snapshot?.podcasts]
  )

  /** 联想完全本地计算，不发起网络请求（REQ-01-009）。 */
  const suggestions = useMemo(
    () =>
      showSuggestions
        ? suggestSearch({ input: term, recentSearches, libraryTitles, limit: 8 })
        : { items: [], correction: null },
    [showSuggestions, term, recentSearches, libraryTitles]
  )

  const rememberSearch = useCallback((query: string) => {
    setRecentSearches((current) => {
      const next = pushRecentSearch(current, query)
      saveRecentSearches(next)
      return next
    })
  }, [])

  const runSearch = useCallback(
    async (value: string) => {
      const query = value.trim()
      if (!query) return
      rememberSearch(query)
      setShowSuggestions(false)
      setActiveIndex(-1)
      const requestId = requestIdRef.current + 1
      requestIdRef.current = requestId
      setLoading(true)
      setMode('search')
      setActiveGenreId(null)
      setPreview(null)
      setPeople(null)
      // 按嘉宾/人名搜索（REQ-01-006）：与普通目录搜索并行，失败静默降级
      void api.catalog
        .searchPeople({ term: query, country: app.settings.searchCountry, limit: 12 })
        .then((response) => {
          if (requestIdRef.current === requestId) setPeople(response)
        })
        .catch(() => {
          if (requestIdRef.current === requestId) setPeople(null)
        })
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
    [app, rememberSearch]
  )

  // 深链：?search=关键词&run=1 直接执行搜索（截图/调试用）
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('run') !== '1') return
    const param = params.get('search')
    if (param) void runSearch(param)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const browseGenre = useCallback(
    async (genreId: string) => {
      const requestId = requestIdRef.current + 1
      requestIdRef.current = requestId
      setLoading(true)
      setMode('genre')
      setActiveGenreId(genreId)
      setGenreError(null)
      setTerm('')
      setPreview(null)
      try {
        const response = await api.catalog.browse({ genreId, country: app.settings.searchCountry, limit: 24 })
        if (requestIdRef.current === requestId) setResult(response)
      } catch (error) {
        if (requestIdRef.current === requestId) {
          setGenreError(errorText(error))
          setResult({ items: [], usedCountry: 'cn', total: 0 })
        }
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
    setShowSuggestions(false)
    setActiveIndex(-1)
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

  /** 从「单集提及」结果订阅节目：先 lookup 节目详情拿 feedUrl。 */
  const subscribeFromPeople = useCallback(
    async (hit: CatalogPersonHit) => {
      const key = `people-${hit.podcastItunesId}`
      setBusyId(key)
      try {
        const podcast = await api.catalog.lookup(hit.podcastItunesId)
        if (!podcast?.feedUrl) throw new Error(t('discover.peopleEmpty'))
        await app.runTask(
          () => api.feed.subscribe({ feedUrl: podcast.feedUrl, itunesId: podcast.itunesId || undefined }),
          { successToast: t('toast.subscribed', { title: podcast.title }) }
        )
      } catch (error) {
        app.toast('error', errorText(error))
      } finally {
        setBusyId(null)
      }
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

  const filteredResult = useMemo(
    () => applyCatalogFilters(result?.items ?? [], filters),
    [result, filters]
  )

  const toggleRegion = (region: RegionFilter): void => {
    setFilters((current) => {
      const exists = current.regions.includes(region)
      return {
        ...current,
        regions: exists ? current.regions.filter((entry) => entry !== region) : [...current.regions, region]
      }
    })
  }

  const clearFilters = (): void => setFilters(EMPTY_CATALOG_FILTERS)
  const resetDiscover = (): void => {
    setMode('idle')
    setResult(null)
    setTerm('')
    setActiveGenreId(null)
    setPreview(null)
    setPeople(null)
  }
  const showDiscoverBack = mode !== 'idle' || Boolean(preview) || Boolean(people)

  return (
    <div className="view discover-view">
      <header className="view-header discover-header">
        <div className="discover-heading">
          {showDiscoverBack ? (
            <button className="ghost-button small discover-back" onClick={resetDiscover}>
              ← {t('discover.back')}
            </button>
          ) : null}
          <h1 className="view-title">{t('discover.title')}</h1>
          <p className="view-subtitle">{t('discover.pasteFeed')}</p>
        </div>
        <div className="search-bar">
          <Icon name="search" size={18} />
          <input
            ref={searchRef}
            data-search-input
            type="search"
            value={term}
            placeholder={t('discover.placeholder')}
            onChange={(event) => {
              setTerm(event.target.value)
              setShowSuggestions(true)
              setActiveIndex(-1)
            }}
            onFocus={() => setShowSuggestions(true)}
            onBlur={() => window.setTimeout(() => setShowSuggestions(false), 120)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                if (suggestions.items.length > 0) {
                  setShowSuggestions(true)
                  setActiveIndex((current) => (current + 1) % suggestions.items.length)
                }
              } else if (event.key === 'ArrowUp') {
                event.preventDefault()
                if (suggestions.items.length > 0) {
                  setActiveIndex((current) => (current <= 0 ? suggestions.items.length - 1 : current - 1))
                }
              } else if (event.key === 'Escape') {
                setShowSuggestions(false)
                setActiveIndex(-1)
              } else if (event.key === 'Enter') {
                if (activeIndex >= 0 && suggestions.items[activeIndex]) {
                  const picked = suggestions.items[activeIndex]
                  setTerm(picked.query)
                  setShowSuggestions(false)
                  void runSearch(picked.query)
                } else {
                  submit()
                }
              }
            }}
            spellCheck={false}
          />
          <button className="primary-button small" onClick={submit} disabled={loading || !term.trim()}>
            {t('common.search')}
          </button>
          {showSuggestions && suggestions.items.length > 0 ? (
            <div className="search-suggest" role="listbox">
              {suggestions.items.map((item, index) => (
                <button
                  key={`${item.kind}-${item.query}`}
                  role="option"
                  aria-selected={index === activeIndex}
                  className={`suggest-item ${index === activeIndex ? "active" : ""}`}
                  onMouseDown={(event) => {
                    event.preventDefault()
                    setTerm(item.query)
                    setShowSuggestions(false)
                    void runSearch(item.query)
                  }}
                >
                  <span className="suggest-kind">{t(`discover.suggest.${item.kind}`)}</span>
                  <span className="suggest-query">{item.label}</span>
                </button>
              ))}
              {recentSearches.length > 0 ? (
                <button
                  className="suggest-clear"
                  onMouseDown={(event) => {
                    event.preventDefault()
                    clearRecentSearches()
                    setRecentSearches([])
                  }}
                >
                  {t('discover.suggest.clear')}
                </button>
              ) : null}
            </div>
          ) : null}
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

      {!loading && mode === 'genre' && genreError ? (
        <div className="state-panel">
          <Icon name="discover" size={30} />
          <span>{t('discover.genreErrorTitle')}</span>
          <span className="muted small">{genreError}</span>
          <div className="button-row">
            <button
              className="ghost-button small"
              onClick={() => activeGenreId && void browseGenre(activeGenreId)}
            >
              {t('discover.retry')}
            </button>
            <button className="ghost-button small" onClick={() => searchRef.current?.focus()}>
              {t('discover.searchInstead')}
            </button>
            <button
              className="ghost-button small"
              onClick={() => {
                searchRef.current?.focus()
                app.toast('info', t('discover.pasteHint'))
              }}
            >
              {t('discover.pasteInstead')}
            </button>
          </div>
        </div>
      ) : null}

      {!loading && !preview && mode !== 'idle' && result && !genreError ? (
        <section>
          <div className="section-head">
            <h2 className="section-title">
              {mode === 'search'
                ? t('discover.resultsFor', { term })
                : PODCAST_GENRES.find((genre) => genre.id === activeGenreId)?.['zh'] ?? t('discover.categories')}
            </h2>
            <span className="muted small">
              {t('discover.resultCount', { n: filteredResult.items.length })}
              {hasActiveFilters(filters) ? ` · ${t('discover.filterActiveNote')}` : ''}
            </span>
            <button className={`ghost-button small ${filterOpen ? 'is-active' : ''}`} onClick={() => setFilterOpen((value) => !value)}>
              <Icon name="search" size={14} />
              {t('discover.filter')}
            </button>
          </div>
          {filterOpen ? (
            <div className="catalog-filter-panel">
              <div className="catalog-filter-group">
                <span className="catalog-filter-label">{t('discover.filterRegions')}</span>
                {(['cn', 'us', 'other'] as RegionFilter[]).map((region) => (
                  <label key={region} className="filter-chip">
                    <input type="checkbox" checked={filters.regions.includes(region)} onChange={() => toggleRegion(region)} />
                    {t(`discover.filterRegion.${region}`)}
                  </label>
                ))}
              </div>
              <p className="muted small">{t('discover.filterUnknownNote')}</p>
              <div className="catalog-filter-group">
                <button className="ghost-button small" disabled={!hasActiveFilters(filters)} onClick={clearFilters}>
                  {t('discover.filterClear')}
                </button>
              </div>
            </div>
          ) : null}
          {filteredResult.items.length === 0 ? (
            <div className="state-panel">
              <Icon name="search" size={28} />
              <span>{hasActiveFilters(filters) ? t('discover.filterEmpty') : t('discover.noResults')}</span>
              {hasActiveFilters(filters) ? (
                <button className="ghost-button small" onClick={clearFilters}>
                  {t('discover.filterClear')}
                </button>
              ) : null}
              {suggestions.correction ? (
                <button
                  className="ghost-button small"
                  onClick={() => {
                    const corrected = suggestions.correction as string
                    setTerm(corrected)
                    void runSearch(corrected)
                  }}
                >
                  {t('discover.didYouMean')}：<strong>{suggestions.correction}</strong>
                </button>
              ) : null}
            </div>
          ) : (
            <div className="catalog-grid">
              {filteredResult.items.map((item) => (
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

      {mode === 'search' && people && people.hits.length > 0 ? (
        <section>
          <div className="section-head">
            <h2 className="section-title">{t('discover.peopleTitle', { term })}</h2>
            <span className="muted small">{t('discover.peopleHint')}</span>
          </div>
          <div className="people-grid">
            {people.hits.map((hit) => {
              const key = `people-${hit.podcastItunesId}`
              return (
                <article key={hit.podcastItunesId} className="people-card">
                  {hit.artworkUrl ? (
                    <img className="people-cover" src={hit.artworkUrl} alt="" loading="lazy" />
                  ) : (
                    <span className="people-cover people-cover-placeholder" aria-hidden>🎙</span>
                  )}
                  <div className="people-body">
                    <strong>{hit.podcastTitle}</strong>
                    <span className="muted small">{hit.artistName}</span>
                    <span className="people-episode">{hit.episodeTitle}</span>
                    <span className="muted small people-snippet">{hit.snippet}</span>
                    <div className="button-row">
                      <span className="muted small">{t('discover.peopleMatched', { n: hit.matchedEpisodes })}</span>
                      <button
                        className="primary-button small"
                        disabled={busyId === key}
                        onClick={() => void subscribeFromPeople(hit)}
                      >
                        {busyId === key ? t('discover.peopleSubscribing') : t('common.subscribe')}
                      </button>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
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
            <span className="muted small">{t('discover.genreCountHint')}</span>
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
                  <span className="genre-count">
                    {genreCounts && typeof genreCounts[genre.id] === 'number'
                      ? (genreCounts[genre.id] as number) >= genreSampleLimit
                        ? t('discover.genreCountAtLeast', { n: genreSampleLimit })
                        : t('discover.genreCount', { n: genreCounts[genre.id] as number })
                      : t('discover.genreCountUnknown')}
                  </span>
                </button>
              ))}
            </div>
          </section>
        </>
      ) : null}
    </div>
  )
}
