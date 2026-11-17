import type { SVGProps } from 'react'

export type IconName =
  | 'play'
  | 'pause'
  | 'skip-back'
  | 'skip-forward'
  | 'back-10'
  | 'forward-30'
  | 'discover'
  | 'library'
  | 'queue'
  | 'history'
  | 'downloads'
  | 'settings'
  | 'search'
  | 'plus'
  | 'check'
  | 'close'
  | 'star'
  | 'star-filled'
  | 'archive'
  | 'trash'
  | 'volume'
  | 'volume-mute'
  | 'chevron-left'
  | 'chevron-down'
  | 'refresh'
  | 'external'
  | 'folder'
  | 'more'
  | 'minimize'
  | 'maximize'
  | 'restore'
  | 'moon'
  | 'mini'
  | 'clock'
  | 'note'
  | 'chart'
  | 'playlist'
  | 'wave'

const PATHS: Record<IconName, JSX.Element> = {
  play: <path d="M7 4.5v15l13-7.5-13-7.5Z" fill="currentColor" stroke="none" />,
  pause: (
    <>
      <rect x="6" y="4" width="4" height="16" rx="1.2" fill="currentColor" stroke="none" />
      <rect x="14" y="4" width="4" height="16" rx="1.2" fill="currentColor" stroke="none" />
    </>
  ),
  'skip-back': (
    <>
      <path d="M18 5v14L8 12l10-7Z" fill="currentColor" stroke="none" />
      <path d="M5 5v14" />
    </>
  ),
  'skip-forward': (
    <>
      <path d="M6 5v14l10-7L6 5Z" fill="currentColor" stroke="none" />
      <path d="M19 5v14" />
    </>
  ),
  'back-10': (
    <>
      <path d="M11 5 4 12l7 7" />
      <path d="M20 12a8 8 0 1 1-2.34-5.66" />
      <text x="9" y="16" fontSize="7" fill="currentColor" stroke="none" fontFamily="Segoe UI, Arial">10</text>
    </>
  ),
  'forward-30': (
    <>
      <path d="m13 5 7 7-7 7" />
      <path d="M4 12a8 8 0 1 0 2.34-5.66" />
      <text x="8" y="16" fontSize="7" fill="currentColor" stroke="none" fontFamily="Segoe UI, Arial">30</text>
    </>
  ),
  discover: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m15.5 8.5-2 5-5 2 2-5 5-2Z" />
    </>
  ),
  library: (
    <>
      <path d="M5 4.5h5v15H5zM12.5 4.5h5v15h-5z" />
      <path d="m20 6 2 13" />
    </>
  ),
  queue: (
    <>
      <path d="M4 6h11M4 12h11M4 18h7" />
      <path d="m17 14 4 3-4 3v-6Z" fill="currentColor" stroke="none" />
    </>
  ),
  history: (
    <>
      <path d="M3.5 12a8.5 8.5 0 1 0 2.9-6.4" />
      <path d="M3.5 4.5V9H8" />
      <path d="M12 8v4.5l3 1.8" />
    </>
  ),
  downloads: (
    <>
      <path d="M12 4v11" />
      <path d="m7.5 10.5 4.5 4.5 4.5-4.5" />
      <path d="M4.5 19.5h15" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  check: <path d="m4.5 12.5 5 5 10-11" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  star: <path d="m12 3.8 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.6 9.9l5.8-.8L12 3.8Z" />,
  'star-filled': (
    <path
      d="m12 3.8 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.6 9.9l5.8-.8L12 3.8Z"
      fill="currentColor"
    />
  ),
  archive: (
    <>
      <path d="M4 5h16v4H4zM5.5 9v10.5h13V9" />
      <path d="M10 13h4" />
    </>
  ),
  trash: (
    <>
      <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13" />
      <path d="M10 11v5M14 11v5" />
    </>
  ),
  volume: (
    <>
      <path d="M4 9.5h3l4-3.5v12l-4-3.5H4z" />
      <path d="M14.5 8.8a4.5 4.5 0 0 1 0 6.4M17.5 6a8 8 0 0 1 0 12" />
    </>
  ),
  'volume-mute': (
    <>
      <path d="M4 9.5h3l4-3.5v12l-4-3.5H4z" />
      <path d="m15 9.5 4.5 5M19.5 9.5l-4.5 5" />
    </>
  ),
  'chevron-left': <path d="m14.5 5-6 7 6 7" />,
  'chevron-down': <path d="m5 9 7 6 7-6" />,
  refresh: (
    <>
      <path d="M20 12a8 8 0 1 1-2.3-5.6" />
      <path d="M20 4v5h-5" />
    </>
  ),
  external: (
    <>
      <path d="M14 4h6v6" />
      <path d="M20 4 11 13" />
      <path d="M18 14v5.5H4.5V6H10" />
    </>
  ),
  folder: (
    <>
      <path d="M3.5 6.5h6l2 2.5h9v10h-17z" />
      <path d="M3.5 6.5V4.5h5l2 2" />
    </>
  ),
  more: (
    <>
      <circle cx="6" cy="12" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="18" cy="12" r="1.5" fill="currentColor" stroke="none" />
    </>
  ),
  minimize: <path d="M5 12h14" />,
  maximize: <rect x="5.5" y="5.5" width="13" height="13" rx="1.5" />,
  restore: (
    <>
      <rect x="4.5" y="8.5" width="11" height="11" rx="1.5" />
      <path d="M8.5 8.5v-4h11v11h-4" />
    </>
  ),
  wave: (
    <>
      <path d="M3 12h2M7 8v8M11 5v14M15 8v8M19 10v4M21 12h0.01" />
    </>
  ),
  moon: (
    <>
      <path d="M20 14.5A8.2 8.2 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" />
    </>
  ),
  chart: (
    <>
      <path d="M4 20V10M9 20V4M14 20v-7M19 20V8" />
    </>
  ),
  note: (
    <>
      <path d="M6 3.5h9l4 4V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z" />
      <path d="M15 3.5V8h4M9 12h6M9 16h6" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  mini: (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
      <path d="M8 10.5v3l3-1.5-3-1.5Z" fill="currentColor" stroke="none" />
      <path d="M13.5 11h4M13.5 13.5h3" />
    </>
  ),
  playlist: (
    <>
      <path d="M4 6h10M4 11h10M4 16h6" />
      <circle cx="17.5" cy="15.5" r="2.5" />
      <path d="M20 15.5V7l-3.5 1" />
    </>
  )
}

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  name: IconName
  size?: number
}

export function Icon({ name, size = 18, ...rest }: IconProps): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {PATHS[name]}
    </svg>
  )
}
