/** 构建元信息（由 electron.vite.config.ts 在打包时注入）。 */
declare const __BUILD_TIME__: string | undefined
declare const __GIT_COMMIT__: string | undefined
declare const __GIT_TAG__: string | undefined

export interface BuildInfo {
  buildTime: string
  commit: string
  tag: string
}

function readDefine(value: string | undefined, fallback: string): string {
  return typeof value === 'string' && value.length > 0 ? value : fallback
}

export const BUILD_INFO: BuildInfo = {
  buildTime: readDefine(typeof __BUILD_TIME__ === 'string' ? __BUILD_TIME__ : undefined, 'dev'),
  commit: readDefine(typeof __GIT_COMMIT__ === 'string' ? __GIT_COMMIT__ : undefined, 'dev'),
  tag: readDefine(typeof __GIT_TAG__ === 'string' ? __GIT_TAG__ : undefined, 'dev')
}
