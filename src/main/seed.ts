import { generateChapters } from '@shared/chapters'
import type { Episode, HistoryEntry, Podcast } from '@shared/contracts'
import { defaultPlaylistRules } from '@shared/contracts'
import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { LibraryStore } from './store/library-store'

/**
 * 演示数据种子（仅在 `SHIYIN_SEED=1` 且库为空时使用）。
 *
 * 用途：
 * - 自动化截图冒烟（scripts/screenshot.mjs），保证界面验证与网络无关；
 * - 新环境手工验收时快速得到可点击的界面。
 * 生产构建不会触发：需要显式环境变量。
 *
 * 封面使用内联 SVG data URL，零网络依赖。
 */

const now = Date.now()
const DAY = 24 * 60 * 60 * 1000

interface SeedPodcast {
  id: string
  title: string
  author: string
  description: string
  categories: string[]
  color: [string, string]
  glyph: string
  episodes: Array<{ title: string; daysAgo: number; durationMin: number; description: string }>
}

const SEEDS: SeedPodcast[] = [
  {
    id: 'pod_seed_tech',
    title: '科技早知道',
    author: '声动活泼',
    description: '用一杯咖啡的时间，聊清科技行业正在发生的事。每周一期，关注 AI、产品与创业。',
    categories: ['科技', '商业'],
    color: ['#2b4bff', '#7b3cff'],
    glyph: 'TECH',    episodes: [
      { title: '第 412 期｜Agent 时代的产品经理在做什么', daysAgo: 1, durationMin: 48, description: '这一期我们请到三位在一线做 Agent 产品的朋友，聊聊需求、评测和冷启动。' },
      { title: '第 411 期｜推理成本下降之后', daysAgo: 8, durationMin: 52, description: '推理价格一年降了两个数量级，应用层的形态会发生什么变化？' },
      { title: '第 410 期｜大模型创业的第二次机会', daysAgo: 15, durationMin: 45, description: '从工具到工作流，我们复盘了三个真实案例。' },
      { title: '第 409 期｜桌面端为什么又回来了', daysAgo: 22, durationMin: 39, description: '本地优先、隐私和性能，正在把用户拉回桌面。' },
      { title: '第 408 期｜播客客户端的产品设计', daysAgo: 29, durationMin: 57, description: '和两位播客重度用户聊：订阅、队列、断点续播怎么做才对。' },
      { title: '第 407 期｜开源硬件的十年', daysAgo: 36, durationMin: 44, description: '从树莓派到 RISC-V，硬件开源走到了哪一步。' }
    ]
  },
  {
    id: 'pod_seed_culture',
    title: '忽左忽右',
    author: '程衍樑',
    description: '一档关于历史、政治与观念的播客，邀请学者与写作者长谈。',
    categories: ['社会文化', '历史'],
    color: ['#0f766e', '#0ea5a4'],
    glyph: 'HIST',
    episodes: [
      { title: '246｜近代东亚的港口城市', daysAgo: 2, durationMin: 76, description: '港口如何塑造了近代东亚的商业网络与城市气质。' },
      { title: '245｜从档案看日常生活史', daysAgo: 9, durationMin: 68, description: '档案里的普通人，如何被历史书写看见。' },
      { title: '244｜货币与帝国', daysAgo: 16, durationMin: 71, description: '从银本位到金本位，货币制度如何影响国家命运。' },
      { title: '243｜口述史的方法与困境', daysAgo: 30, durationMin: 82, description: '访谈者的记忆、偏差与责任。' }
    ]
  },
  {
    id: 'pod_seed_story',
    title: '故事 FM',
    author: '寇爱哲',
    description: '用你的声音，讲述你的故事。每周两期，普通人的真实经历。',
    categories: ['社会文化', '故事'],
    color: ['#b91c1c', '#f97316'],
    glyph: 'FM',
    episodes: [
      { title: 'E795｜我在南极修设备', daysAgo: 3, durationMin: 34, description: '一名工程师在南极科考站的两个月。' },
      { title: 'E794｜深夜食堂的老板娘', daysAgo: 5, durationMin: 28, description: '一家开到凌晨四点的小店，和它的常客们。' },
      { title: 'E793｜高三那年我退学了', daysAgo: 12, durationMin: 31, description: '一个关于选择与代价的故事。' },
      { title: 'E792｜父亲的录音带', daysAgo: 19, durationMin: 36, description: '整理遗物时发现的二十盘磁带。' }
    ]
  },
  {
    id: 'pod_seed_business',
    title: '半拿铁 | 商业沉浮录',
    author: '半拿铁',
    description: '商业史上的公司与人物，讲得细、讲得久，偶尔跑题。',
    categories: ['商业', '历史'],
    color: ['#a16207', '#facc15'],
    glyph: 'BIZ',
    episodes: [
      { title: 'No.220｜一家录像带公司的四十年', daysAgo: 4, durationMin: 96, description: '从租赁柜台到流媒体时代，一家公司的四次转身。' },
      { title: 'No.219｜薯片战争', daysAgo: 11, durationMin: 88, description: '两个品牌如何在货架上打了三十年。' },
      { title: 'No.218｜便利店的中国往事', daysAgo: 25, durationMin: 92, description: '便利店密度背后的供应链与城市结构。' }
    ]
  },
  {
    id: 'pod_seed_design',
    title: '一日一设计',
    author: '设计小站',
    description: '每天十分钟，聊一个界面、一件产品、一个设计决策。',
    categories: ['艺术', '科技'],
    color: ['#7c3aed', '#ec4899'],
    glyph: 'DSGN',
    episodes: [
      { title: 'Vol.328｜播放器进度条为什么这么难做', daysAgo: 1, durationMin: 12, description: '拖动、预览、跳转、缓冲，四个状态如何不打架。' },
      { title: 'Vol.327｜深色模式不是把颜色反过来', daysAgo: 2, durationMin: 14, description: '对比度、层次和色彩空间。' },
      { title: 'Vol.326｜列表密度与阅读节奏', daysAgo: 6, durationMin: 11, description: '信息密度如何影响操作效率。' }
    ]
  },
  {
    id: 'pod_seed_sleep',
    title: '睡前冥想 · 雨声与白噪音',
    author: 'Quiet Studio',
    description: '帮助入睡的自然声音合集，建议配合睡眠定时使用。',
    categories: ['健康与健身'],
    color: ['#1e3a8a', '#0f172a'],
    glyph: 'SLEEP',
    episodes: [
      { title: '雨夜书房 · 60 分钟', daysAgo: 2, durationMin: 60, description: '持续的雨声与远处的雷声。' },
      { title: '海边篝火 · 45 分钟', daysAgo: 9, durationMin: 45, description: '潮汐、木柴噼啪声。' }
    ]
  }
]

function coverSvg(title: string, glyph: string, colors: [string, string]): string {
  const label = escapeXml(title.length > 9 ? `${title.slice(0, 8)}…` : title)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${colors[0]}"/><stop offset="1" stop-color="${colors[1]}"/>
    </linearGradient>
  </defs>
  <rect width="600" height="600" fill="url(#g)"/>
  <circle cx="520" cy="70" r="190" fill="rgba(255,255,255,0.10)"/>
  <circle cx="70" cy="550" r="230" fill="rgba(0,0,0,0.16)"/>
  <circle cx="300" cy="300" r="205" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="2"/>
  <circle cx="300" cy="300" r="150" fill="none" stroke="rgba(255,255,255,0.10)" stroke-width="2"/>
  <text x="300" y="352" text-anchor="middle" font-family="Segoe UI, Arial" font-size="168" font-weight="800" fill="rgba(255,255,255,0.22)" letter-spacing="4">${escapeXml(glyph)}</text>
  <text x="300" y="512" text-anchor="middle" font-family="Segoe UI, Microsoft YaHei, Arial" font-size="58" font-weight="700" fill="rgba(255,255,255,0.96)">${label}</text>
</svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

function escapeXml(value: string): string {
  return value.replace(/[<>&'"]/g, (char) => {
    switch (char) {
      case '<':
        return '&lt;'
      case '>':
        return '&gt;'
      case '&':
        return '&amp;'
      case "'":
        return '&apos;'
      default:
        return '&quot;'
    }
  })
}

/** 截图/演示用字幕缓存（仅 SHIYIN_SEED_TRANSCRIPT=1 时写入，非生产路径）。 */
export function seedDemoTranscript(store: LibraryStore): void {
  if (process.env.SHIYIN_SEED_TRANSCRIPT !== '1') return
  const episode = store.getEpisodesOf('pod_seed_tech')[0]
  if (!episode) return
  const cues = [
    { start: 0, end: 6.5, text: '欢迎收听科技早知道，这一期我们聊聊 Agent 时代的产品经理在做什么。' },
    { start: 6.5, end: 14, text: '过去一年，模型能力提升很快，产品经理的工作重心从写需求文档转向定义评测与工作流。' },
    { start: 14, end: 22, text: '我们先从一个真实的案例说起：一个只有三个人的团队，如何用 Agent 做出可用的内部工具。' },
    { start: 22, end: 30, text: '第一个经验是，把「可验证」放在「可演示」之前，评测集比 Demo 更能说明问题。' },
    { start: 30, end: 38, text: '第二个经验是，工作流要能回滚：Agent 的每一步都要有可恢复的中间状态。' },
    { start: 38, end: 46, text: '第三个经验是冷启动：先把高频、低风险的环节自动化，再逐步扩展到核心流程。' },
    { start: 46, end: 54, text: '聊到最后，我们都同意：这一轮不是「AI 取代产品经理」，而是产品经理要重新定义自己的产出。' },
    { start: 54, end: 60, text: '感谢收听，我们下期见。' }
  ]
  // 注意：不要放在 <userData>/cache 下——Chromium 会管理同名 Cache 目录并可能清空
  const dir = join(store.dataDir, 'data', 'transcripts')
  mkdirSync(dir, { recursive: true })
  const target = join(dir, `${episode.id.replace(/[^\w-]/g, '_')}.json`)
  writeFileSync(
    target,
    JSON.stringify({ format: 'vtt', cues, updatedAt: Date.now(), source: 'network' }),
    'utf8'
  )
  // 截图/演示：自动章节（SHIYIN_SEED_CHAPTERS=1）
  if (process.env.SHIYIN_SEED_CHAPTERS === '1') {
    const chaptersDir = join(store.dataDir, 'data', 'chapters')
    mkdirSync(chaptersDir, { recursive: true })
    const chapters = generateChapters(cues)
    writeFileSync(
      join(chaptersDir, `${episode.id.replace(/[^\w-]/g, '_')}.json`),
      JSON.stringify({ chapters, updatedAt: Date.now(), source: 'generated' }),
      'utf8'
    )
  }
}

export function shouldSeed(): boolean {
  return process.env.SHIYIN_SEED === '1'
}

export function seedDemoLibrary(store: LibraryStore): void {
  if (store.getPodcasts().length > 0) return
  // E2E 播放冒烟：把所有种子单集的音频地址指向本地测试 WAV（仅测试环境设置）
  const testAudioUrl = process.env.SHIYIN_TEST_AUDIO_URL

  SEEDS.forEach((seed, podcastIndex) => {
    const podcast: Podcast = {
      id: seed.id,
      title: seed.title,
      author: seed.author,
      description: seed.description,
      imageUrl: coverSvg(seed.title, seed.glyph, seed.color),
      feedUrl: `https://example.com/feeds/${seed.id}.xml`,
      siteUrl: `https://example.com/${seed.id}`,
      language: 'zh-CN',
      categories: seed.categories,
      explicit: false,
      itunesId: null,
      subscribedAt: now - (SEEDS.length - podcastIndex) * DAY,
      lastFetchedAt: now - (podcastIndex + 1) * 3600_000,
      lastEpisodeAt: now - seed.episodes[0].daysAgo * DAY,
      sortIndex: podcastIndex + 1,
      folderId: null,
      tags: seed.categories.slice(0, 1),
      podcasting2: { chapters: podcastIndex % 2 === 0, transcripts: podcastIndex % 3 === 0, funding: false },
      fetchIntervalMin: 0,
      autoDownload: false,
      autoDownloadLimit: 1,
      lastError: null,
      failureCount: 0,
      episodeCount: seed.episodes.length
    }
    store.addPodcast(podcast)
    const episodes: Episode[] = seed.episodes.map((episode, index) => ({
      id: `${seed.id}_ep${index}`,
      podcastId: seed.id,
      title: episode.title,
      description: episode.description,
      pubDate: now - episode.daysAgo * DAY,
      durationSec: episode.durationMin * 60,
      audioUrl: testAudioUrl ?? `https://example.com/audio/${seed.id}-${index}.mp3`,
      fileSize: episode.durationMin * 60 * 16000,
      imageUrl: podcast.imageUrl,
      episodeNumber: seed.episodes.length - index,
      seasonNumber: null,
      link: `https://example.com/${seed.id}/${index}`,
      chaptersUrl: '',
      transcriptUrl: '',
      explicit: false,
      guid: `${seed.id}-guid-${index}`,
      progress: null,
      starred: false,
      archived: false,
      download: { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null }
    }))
    store.mergeEpisodes(seed.id, episodes)
  })

  // 进度、收藏、归档、下载状态：让首屏统计与列表状态都有真实内容
  const techEpisodes = store.getEpisodesOf('pod_seed_tech')
  if (techEpisodes[0]) store.saveProgress({ episodeId: techEpisodes[0].id, positionSec: 1340, durationSec: techEpisodes[0].durationSec, listenedSec: 1340 })
  if (techEpisodes[1]) store.saveProgress({ episodeId: techEpisodes[1].id, positionSec: techEpisodes[1].durationSec, durationSec: techEpisodes[1].durationSec, listenedSec: 900 })
  if (techEpisodes[2]) store.setStarred(techEpisodes[2].id, true)
  if (techEpisodes[3]) store.setDownload(techEpisodes[3].id, { state: 'done', filePath: 'demo-download.mp3', bytes: 26_400_000, totalBytes: 26_400_000 })
  // 已听完但未归档：用于演示「归档已听」批量操作（REQ-02-012 AC-4）
  if (techEpisodes[4]) {
    store.saveProgress({ episodeId: techEpisodes[4].id, positionSec: techEpisodes[4].durationSec, durationSec: techEpisodes[4].durationSec })
    store.setArchived(techEpisodes[4].id, false)
  }
  const cultureEpisode = store.getEpisodesOf('pod_seed_culture')[0]
  if (cultureEpisode) store.saveProgress({ episodeId: cultureEpisode.id, positionSec: 900, durationSec: cultureEpisode.durationSec, listenedSec: 900 })
  const storyEpisode = store.getEpisodesOf('pod_seed_story')[0]
  if (storyEpisode) store.setStarred(storyEpisode.id, true)

  const queue = store
    .getEpisodesOf('pod_seed_tech')
    .slice(0, 2)
    .concat(store.getEpisodesOf('pod_seed_design').slice(0, 1))
    .map((episode) => episode.id)
  store.addToQueue(queue)

  store.updateSettings({ theme: 'dark', locale: 'zh-CN' })

  // 演示分组（REQ-02-002）：两级结构，便于验证折叠与统计
  const techFolder = store.addFolder({ name: '科技与商业', parentId: null })
  const cultureFolder = store.addFolder({ name: '人文与故事', parentId: null })
  const lifeFolder = store.addFolder({ name: '生活放松', parentId: null })
  const weeklyFolder = store.addFolder({ name: '每周更新', parentId: techFolder.id })
  for (const id of ['pod_seed_tech', 'pod_seed_business']) store.assignPodcastFolder(id, weeklyFolder.id)
  store.assignPodcastFolder('pod_seed_design', techFolder.id)
  for (const id of ['pod_seed_culture', 'pod_seed_story']) store.assignPodcastFolder(id, cultureFolder.id)
  store.assignPodcastFolder('pod_seed_sleep', lifeFolder.id)

  // 演示智能播放列表（REQ-02-010）
  store.createPlaylist({
    name: '通勤精选',
    rules: {
      ...defaultPlaylistRules(),
      unplayedOnly: true,
      maxDurationSec: 30 * 60,
      limit: 20,
      sortBy: 'published',
      sortDesc: true
    }
  })
  store.createPlaylist({
    name: 'AI 与科技',
    rules: {
      ...defaultPlaylistRules(),
      tags: ['科技'],
      publishedWithinDays: 30,
      sortBy: 'published',
      sortDesc: true
    }
  })

  const manual = store.createPlaylist({ name: '稍后听', kind: 'manual', episodeIds: [] })
  const manualIds = [
    store.getEpisodesOf('pod_seed_tech')[1]?.id,
    store.getEpisodesOf('pod_seed_culture')[1]?.id,
    store.getEpisodesOf('pod_seed_story')[0]?.id,
    store.getEpisodesOf('pod_seed_design')[0]?.id,
    store.getEpisodesOf('pod_seed_business')[0]?.id
  ].filter((id): id is string => Boolean(id))
  store.addEpisodesToPlaylist(manual.id, manualIds)

  // 演示收听历史（REQ-14-001 统计页）：跨最近 6 个月、不同时段与节目
  const historySeeds: Array<[string, number, number, number]> = [
    ['pod_seed_tech', 1, 8, 1800],
    ['pod_seed_tech', 2, 21, 2400],
    ['pod_seed_story', 3, 22, 1500],
    ['pod_seed_design', 5, 12, 1200],
    ['pod_seed_business', 8, 19, 2100],
    ['pod_seed_tech', 12, 7, 900],
    ['pod_seed_story', 20, 20, 2700],
    ['pod_seed_design', 33, 13, 600],
    ['pod_seed_sleep', 45, 23, 3000],
    ['pod_seed_tech', 60, 9, 1500],
    ['pod_seed_business', 90, 18, 1800],
    ['pod_seed_story', 120, 21, 1200],
    ['pod_seed_design', 150, 11, 900],
    ['pod_seed_tech', 175, 8, 2100]
  ]
  const nowMs = Date.now()
  const historyEntries: HistoryEntry[] = []
  historySeeds.forEach(([podcastId, daysAgo, hour, listenedSec], index) => {
    const episode = store.getEpisodesOf(podcastId)[index % 3]
    if (!episode) return
    const date = new Date(nowMs - daysAgo * 24 * 60 * 60 * 1000)
    date.setHours(hour, 0, 0, 0)
    historyEntries.push({
      id: `his_demo_${index}`,
      episodeId: episode.id,
      podcastId,
      startedAt: date.getTime(),
      listenedSec
    })
  })
  store.seedHistoryEntries(historyEntries)

  // 演示时间戳笔记（REQ-07-001）
  const noteEpisode = store.getEpisodesOf('pod_seed_tech')[0]
  if (noteEpisode) {
    store.createNote({
      episodeId: noteEpisode.id,
      positionSec: 45,
      text: '开场提到：Agent 时代的产品经理要把「可验证」放在「可演示」之前。',
      tags: ['产品', 'AI']
    })
    store.createNote({
      episodeId: noteEpisode.id,
      positionSec: 300,
      text: '评测集比 Demo 更能说明问题 —— 这一点值得在自己的项目里试点。',
      tags: ['产品']
    })
    store.createNote({
      episodeId: store.getEpisodesOf('pod_seed_story')[0]?.id ?? noteEpisode.id,
      positionSec: 595,
      text: '关于「冷启动」的三个经验，回头整理成检查清单。',
      tags: ['方法']
    })
  }


  // E2E：把测试 WAV 复制为已下载本地单集，用于验证本地音频 Web Audio 路径
  const localWav = process.env.SHIYIN_TEST_LOCAL_WAV
  const userDataRoot = process.env.SHIYIN_USER_DATA
  if (localWav && userDataRoot && existsSync(localWav)) {
    // 仅 E2E：下载目录指向临时 userData，避免在真实下载目录写测试文件
    store.updateSettings({ downloadDir: join(userDataRoot, 'downloads') })
    const targetName = 'e2e-local-audio.wav'
    const targetPath = join(store.getSettings().downloadDir, targetName)
    mkdirSync(store.getSettings().downloadDir, { recursive: true })
    copyFileSync(localWav, targetPath)
    const episodes = store.raw().episodes
    const target = episodes[0]
    if (target) {
      store.setDownload(target.id, {
        state: 'done',
        filePath: targetPath,
        bytes: statSync(targetPath).size,
        totalBytes: statSync(targetPath).size,
        error: null
      })
      store.clearProgress(target.id)
    }
  }

  store.flushNow()
}
