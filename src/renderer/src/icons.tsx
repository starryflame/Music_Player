import type { CSSProperties } from 'react'

interface IconProps {
  size?: number
  style?: CSSProperties
}

const base = (size: number) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const
})

export const IconPlay = ({ size = 16, style }: IconProps) => (
  <svg {...base(size)} style={style} fill="currentColor" stroke="none">
    <path d="M8 5.5v13l11-6.5-11-6.5Z" />
  </svg>
)

export const IconPause = ({ size = 16, style }: IconProps) => (
  <svg {...base(size)} style={style} fill="currentColor" stroke="none">
    <rect x="7" y="5" width="3.6" height="14" rx="1.2" />
    <rect x="13.4" y="5" width="3.6" height="14" rx="1.2" />
  </svg>
)

export const IconPrev = ({ size = 16, style }: IconProps) => (
  <svg {...base(size)} style={style} fill="currentColor" stroke="none">
    <path d="M18 6.5v11L9.5 12 18 6.5Z" />
    <rect x="5" y="6" width="2.6" height="12" rx="1" />
  </svg>
)

export const IconNext = ({ size = 16, style }: IconProps) => (
  <svg {...base(size)} style={style} fill="currentColor" stroke="none">
    <path d="M6 6.5v11L14.5 12 6 6.5Z" />
    <rect x="16.4" y="6" width="2.6" height="12" rx="1" />
  </svg>
)

export const IconShuffle = ({ size = 16, style }: IconProps) => (
  <svg {...base(size)} style={style}>
    <path d="M16 4h4v4M20 4l-6 6M4 20l5-5M16 20h4v-4M20 20l-6-6M4 4l4 4" />
  </svg>
)

export const IconRepeat = ({ size = 16, style }: IconProps) => (
  <svg {...base(size)} style={style}>
    <path d="M17 3l3 3-3 3" />
    <path d="M20 6H8a4 4 0 0 0-4 4v1" />
    <path d="M7 21l-3-3 3-3" />
    <path d="M4 18h12a4 4 0 0 0 4-4v-1" />
  </svg>
)

export const IconRepeatOne = ({ size = 16, style }: IconProps) => (
  <svg {...base(size)} style={style}>
    <path d="M17 3l3 3-3 3" />
    <path d="M20 6H8a4 4 0 0 0-4 4v1" />
    <path d="M7 21l-3-3 3-3" />
    <path d="M4 18h12a4 4 0 0 0 4-4v-1" />
    <text x="12" y="15" fontSize="9" textAnchor="middle" fill="currentColor" stroke="none">
      1
    </text>
  </svg>
)

export const IconVolume = ({ size = 16, style }: IconProps) => (
  <svg {...base(size)} style={style}>
    <path d="M4 9v6h3l5 4V5L7 9H4Z" />
    <path d="M16.5 8.5a5 5 0 0 1 0 7" />
  </svg>
)

export const IconMute = ({ size = 16, style }: IconProps) => (
  <svg {...base(size)} style={style}>
    <path d="M4 9v6h3l5 4V5L7 9H4Z" />
    <path d="M16 9.5l4 5M20 9.5l-4 5" />
  </svg>
)

export const IconSearch = ({ size = 14, style }: IconProps) => (
  <svg {...base(size)} style={style}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="M16 16l4 4" />
  </svg>
)

export const IconFolder = ({ size = 15, style }: IconProps) => (
  <svg {...base(size)} style={style}>
    <path d="M3 7.5A2 2 0 0 1 5 5.5h4l2 2h8a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9Z" />
  </svg>
)

export const IconMusic = ({ size = 15, style }: IconProps) => (
  <svg {...base(size)} style={style}>
    <circle cx="7" cy="17" r="3" />
    <circle cx="18" cy="15" r="3" />
    <path d="M10 17V7l11-2v10" />
  </svg>
)

export const IconList = ({ size = 15, style }: IconProps) => (
  <svg {...base(size)} style={style}>
    <path d="M4 7h11M4 12h11M4 17h7" />
    <path d="M18 14v6M15 17h6" />
  </svg>
)

export const IconPlus = ({ size = 14, style }: IconProps) => (
  <svg {...base(size)} style={style}>
    <path d="M12 5v14M5 12h14" />
  </svg>
)

export const IconTrash = ({ size = 14, style }: IconProps) => (
  <svg {...base(size)} style={style}>
    <path d="M4 7h16M9 7V5h6v2M6 7l1 12h10l1-12" />
  </svg>
)

export const IconScissors = ({ size = 15, style }: IconProps) => (
  <svg {...base(size)} style={style}>
    <circle cx="6.5" cy="17.5" r="2.5" />
    <circle cx="6.5" cy="6.5" r="2.5" />
    <path d="M8.5 8.5L20 20M8.5 15.5L20 4" />
  </svg>
)

export const IconImport = ({ size = 14, style }: IconProps) => (
  <svg {...base(size)} style={style}>
    <path d="M12 4v11M8 11l4 4 4-4" />
    <path d="M4 18v2h16v-2" />
  </svg>
)

export const IconGrip = ({ size = 14, style }: IconProps) => (
  <svg {...base(size)} style={style} strokeWidth={2}>
    <path d="M9 6h.01M9 12h.01M9 18h.01M15 6h.01M15 12h.01M15 18h.01" />
  </svg>
)

export const IconPhone = ({ size = 14, style }: IconProps) => (
  <svg {...base(size)} style={style}>
    <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
    <path d="M11 18.5h2" />
  </svg>
)

export const IconX = ({ size = 14, style }: IconProps) => (
  <svg {...base(size)} style={style}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
)

export const IconMore = ({ size = 14, style }: IconProps) => (
  <svg {...base(size)} style={style} fill="currentColor" stroke="none">
    <circle cx="6" cy="12" r="1.6" />
    <circle cx="12" cy="12" r="1.6" />
    <circle cx="18" cy="12" r="1.6" />
  </svg>
)

export const IconArrowUp = ({ size = 12, style }: IconProps) => (
  <svg {...base(size)} style={style}>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </svg>
)

export const IconArrowDown = ({ size = 12, style }: IconProps) => (
  <svg {...base(size)} style={style}>
    <path d="M12 5v14M6 13l6 6 6-6" />
  </svg>
)

/** 小电视机 + 播放三角，用作 B 站下载入口 */
export const IconBili = ({ size = 14, style }: IconProps) => (
  <svg {...base(size)} style={style}>
    <rect x="3" y="7" width="18" height="13" rx="2.5" />
    <path d="M8 3.5 12 6.5l4-3" />
    <path d="M10.6 11.4v4.2l3.8-2.1z" fill="currentColor" stroke="none" />
  </svg>
)

export const IconDownload = ({ size = 14, style }: IconProps) => (
  <svg {...base(size)} style={style}>
    <path d="M12 4v10M8 10.5l4 4 4-4" />
    <path d="M5 19.5h14" />
  </svg>
)
