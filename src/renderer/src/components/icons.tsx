import type { JSX } from 'react'

const base = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

export const IconGrid = (): JSX.Element => (
  <svg {...base}>
    <rect x="3" y="3" width="7" height="7" rx="1.5" />
    <rect x="14" y="3" width="7" height="7" rx="1.5" />
    <rect x="3" y="14" width="7" height="7" rx="1.5" />
    <rect x="14" y="14" width="7" height="7" rx="1.5" />
  </svg>
)

/** 行尾的「•••」：点开是操作菜单，Unity Hub 同款 */
export const IconDots = (): JSX.Element => (
  <svg {...base} stroke="none">
    <circle cx="4.2" cy="12" r="2.1" fill="currentColor" />
    <circle cx="12" cy="12" r="2.1" fill="currentColor" />
    <circle cx="19.8" cy="12" r="2.1" fill="currentColor" />
  </svg>
)

export const IconCheck = (): JSX.Element => (
  <svg {...base}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
)

export const IconChevronRight = (): JSX.Element => (
  <svg {...base}>
    <path d="M9 5l7 7-7 7" />
  </svg>
)

export const IconCube = (): JSX.Element => (  <svg {...base}>
    <path d="M12 3 4 7v10l8 4 8-4V7l-8-4Z" />
    <path d="M4 7l8 4 8-4M12 11v10" />
  </svg>
)

export const IconWrench = (): JSX.Element => (
  <svg {...base}>
    <path d="M14.7 6.3a4 4 0 0 0 5 5l-2.4 2.4-2.6-2.6-9.4 9.4a2 2 0 0 1-2.8-2.8l9.4-9.4-2.6-2.6L14.7 6.3Z" />
  </svg>
)

export const IconGear = (): JSX.Element => (
  <svg {...base}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 4.6 3a1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
  </svg>
)

export const IconDownload = (): JSX.Element => (
  <svg {...base}>
    <path d="M12 3v12m0 0-4-4m4 4 4-4" />
    <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
  </svg>
)

export const IconRefresh = (): JSX.Element => (
  <svg {...base}>
    <path d="M21 12a9 9 0 1 1-3-6.7" />
    <path d="M21 4v5h-5" />
  </svg>
)

export const IconFolder = (): JSX.Element => (
  <svg {...base}>
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
  </svg>
)

export const IconPlay = (): JSX.Element => (
  <svg {...base}>
    <path d="M7 4.5v15l13-7.5-13-7.5Z" />
  </svg>
)

export const IconEdit = (): JSX.Element => (
  <svg {...base}>
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5Z" />
  </svg>
)

export const IconTerminal = (): JSX.Element => (
  <svg {...base}>
    <path d="M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z" />
    <path d="m7 9 2 3-2 3M13 15h4" />
  </svg>
)

export const IconX = (): JSX.Element => (
  <svg {...base}>
    <path d="M6 6l12 12M18 6l-12 12" />
  </svg>
)

export const IconStar = ({ filled }: { filled?: boolean }): JSX.Element => (
  <svg {...base} fill={filled ? 'currentColor' : 'none'}>
    <path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z" />
  </svg>
)

export const IconTrash = (): JSX.Element => (
  <svg {...base}>
    <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
  </svg>
)

export const IconPlus = (): JSX.Element => (
  <svg {...base}>
    <path d="M12 5v14M5 12h14" />
  </svg>
)

export const IconSearch = (): JSX.Element => (
  <svg {...base} width={14} height={14}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-4-4" />
  </svg>
)
