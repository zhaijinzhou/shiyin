/**
 * 媒体请求头组合（主进程）。
 *
 * 部分源站/CDN 对 UA/Referer/Origin/Sec-Fetch 的组合有 WAF 策略，单一组合可能一直 403。
 * 这里给出从「最像浏览器」到「最简」的多组候选，代理与下载器依次尝试，诊断接口报告每组的
 * HTTP 状态，便于定位到底哪组可用。
 */

export const MEDIA_BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

const MEDIA_MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'

export interface MediaHeaderProfile {
  id: string
  headers: Record<string, string>
}

export function mediaRefererFor(target: URL): string {
  return /(^|\.)(ximalaya|xmcdn)\.com$/i.test(target.hostname)
    ? 'https://www.ximalaya.com/'
    : `${target.protocol}//${target.host}/`
}

export function mediaHeaderProfiles(target: URL): MediaHeaderProfile[] {
  const referer = mediaRefererFor(target)
  const common = {
    accept: '*/*',
    'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8'
  }
  const profiles: MediaHeaderProfile[] = [
    {
      id: 'browser+referer+sec-fetch',
      headers: {
        ...common,
        'user-agent': MEDIA_BROWSER_UA,
        referer,
        'sec-fetch-dest': 'audio',
        'sec-fetch-mode': 'no-cors',
        'sec-fetch-site': 'cross-site'
      }
    },
    {
      id: 'browser+referer',
      headers: { ...common, 'user-agent': MEDIA_BROWSER_UA, referer }
    },
    {
      id: 'browser-no-referer',
      headers: { ...common, 'user-agent': MEDIA_BROWSER_UA }
    },
    {
      id: 'mobile-no-referer',
      headers: { ...common, 'user-agent': MEDIA_MOBILE_UA }
    },
    {
      id: 'ios-no-reference',
      headers: {
        accept: '*/*',
        'user-agent': 'AppleCoreMedia/1.0.0.21A329 (iPhone; U; CPU OS 17_0 like Mac OS X; zh_cn)'
      }
    },
    { id: 'minimal', headers: { accept: '*/*' } }
  ]
  // 实测（2026-11-18）：喜马拉雅 CDN 对桌面 Chrome UA/Sec-Fetch 返回 403，
  // 对移动端 Safari / AppleCoreMedia 返回 206 audio/mp4；优先使用可用组合，避免每次都先 3 次 403。
  if (/(^|\.)(ximalaya|xmcdn)\.com$/i.test(target.hostname)) {
    const preferred = ['mobile-no-referer', 'ios-no-reference']
    return [
      ...preferred.map((id) => profiles.find((profile) => profile.id === id)).filter((profile): profile is MediaHeaderProfile => Boolean(profile)),
      ...profiles.filter((profile) => !preferred.includes(profile.id))
    ]
  }
  return profiles
}
