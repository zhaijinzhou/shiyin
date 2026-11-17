/**
 * 发现页「分类浏览」的分类定义（REQ-01-003 基础版）。
 *
 * 说明（已记录在 docs/05-ADR / 已知限制）：
 * Apple 的 search API 不提供可靠的 podcast 分类过滤参数（genreId 实测会被忽略），
 * 因此 v0.1.0 用「分类关键词 + 地区目录」近似实现分类浏览，
 * 每个分类给出中英文两组关键词，哪个地区命中就用哪个地区的结果。
 * v0.2.0 计划改为接入 Apple/第三方分类榜单接口，不改变界面契约。
 */

export interface PodcastGenre {
  id: string
  zh: string
  en: string
  /** 中文关键词（用于 cn 目录）。 */
  zhTerms: string[]
  /** 英文关键词（用于 us 目录）。 */
  enTerms: string[]
  /** 分类图标（内置 emoji，避免额外图片资源依赖）。 */
  icon: string
}

export const PODCAST_GENRES: PodcastGenre[] = [
  { id: 'society', zh: '社会文化', en: 'Society & Culture', icon: '🌏', zhTerms: ['社会', '文化'], enTerms: ['society', 'culture'] },
  { id: 'tech', zh: '科技', en: 'Technology', icon: '💡', zhTerms: ['科技', '互联网'], enTerms: ['technology'] },
  { id: 'business', zh: '商业', en: 'Business', icon: '📈', zhTerms: ['商业', '创业'], enTerms: ['business', 'startup'] },
  { id: 'news', zh: '新闻', en: 'News', icon: '📰', zhTerms: ['新闻'], enTerms: ['news'] },
  { id: 'comedy', zh: '喜剧', en: 'Comedy', icon: '🎭', zhTerms: ['喜剧', '脱口秀'], enTerms: ['comedy'] },
  { id: 'education', zh: '教育', en: 'Education', icon: '🎓', zhTerms: ['教育', '课程'], enTerms: ['education'] },
  { id: 'health', zh: '健康与健身', en: 'Health & Fitness', icon: '🏃', zhTerms: ['健康', '健身'], enTerms: ['health', 'fitness'] },
  { id: 'arts', zh: '艺术', en: 'Arts', icon: '🎨', zhTerms: ['艺术', '读书'], enTerms: ['arts', 'books'] },
  { id: 'music', zh: '音乐', en: 'Music', icon: '🎵', zhTerms: ['音乐'], enTerms: ['music'] },
  { id: 'science', zh: '科学', en: 'Science', icon: '🔬', zhTerms: ['科学'], enTerms: ['science'] },
  { id: 'history', zh: '历史', en: 'History', icon: '🏛', zhTerms: ['历史'], enTerms: ['history'] },
  { id: 'truecrime', zh: '真实犯罪', en: 'True Crime', icon: '🔍', zhTerms: ['犯罪', '悬疑'], enTerms: ['true crime'] },
  { id: 'sports', zh: '体育', en: 'Sports', icon: '⚽', zhTerms: ['体育', '足球', '篮球'], enTerms: ['sports'] },
  { id: 'tvfilm', zh: '影视', en: 'TV & Film', icon: '🎬', zhTerms: ['影视', '电影'], enTerms: ['film', 'tv'] },
  { id: 'kids', zh: '儿童与家庭', en: 'Kids & Family', icon: '🧸', zhTerms: ['儿童', '亲子'], enTerms: ['kids', 'family'] },
  { id: 'fiction', zh: '虚构故事', en: 'Fiction', icon: '📖', zhTerms: ['故事', '小说'], enTerms: ['fiction', 'stories'] }
]

export function findGenre(id: string): PodcastGenre | undefined {
  return PODCAST_GENRES.find((genre) => genre.id === id)
}
