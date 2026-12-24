/** Line icons in one style, drawn on a 24 × 24 grid. */
const PATHS = {
  track: 'M8 3 5 21M16 3l3 18M7.4 7h9.2M6.7 12h10.6M5.9 17h12.2',
  box: 'M12 3 4 7v10l8 4 8-4V7zM4 7l8 4 8-4M12 11v10',
  routes: 'M4 18h6c5 0 4-12 10-12M4 6h5M15 18h5M17 3l3 3-3 3M17 15l3 3-3 3',
  room: 'M4 4h16v16H4zM4 9h4M4 14h4M9 4v4M14 4v4',
  folder: 'M3 6h6l2 2h10v11H3z',
  contrast: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 3v18M12 8h7M12 12h9M12 16h7',
  close: 'M6 6l12 12M18 6 6 18',
  left: 'M15 5l-7 7 7 7',
  menu: 'M4 7h16M4 12h16M4 17h16',
  move: 'M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  undo: 'M9 7 4 12l5 5M4 12h10a6 6 0 0 1 6 6',
  redo: 'M15 7l5 5-5 5M20 12H10a6 6 0 0 0-6 6',
  more: 'M12 5.5v.01M12 12v.01M12 18.5v.01',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  flip: 'M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4',
  rotate: 'M19 12a7 7 0 1 1-2-5M17 3v4h-4',
  back: 'M9 5h11v14H9l-6-7zM12 9l5 6M17 9l-5 6',
  wand: 'M4 20 14 10M17 3v4M15 5h4M19 11v3M17.5 12.5h3M9 4v3M7.5 5.5h3',
  link: 'M3 12h5M16 12h5M8 8v8M16 8v8M11 12h2',
  widen: 'M12 5v14M8 12H2M5 9l-3 3 3 3M16 12h6M19 9l3 3-3 3',
  copy: 'M8 8h12v12H8zM4 16V4h12',
  section: 'M4 4h4M12 4h0M16 4h4v4M20 12v0M20 16v4h-4M12 20h0M8 20H4v-4M4 12v0M4 8V4M8 12h8',
  save: 'M12 4v11M8 11l4 4 4-4M4 19h16',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9v.01',
  print: 'M7 9V4h10v5M7 17H4V9h16v8h-3M7 14h10v6H7z',
  train: 'M7 4h10v11H7zM7 10h10M9 18l-2 3M15 18l2 3M7 15l2 3h6l2-3M10 7h4',
  switch: 'M4 18h16M4 18C12 18 12 7 20 7',
} as const

export type IconName = keyof typeof PATHS

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path d={PATHS[name]} fill="none" stroke="currentColor" strokeWidth={name === 'more' ? 2.6 : 1.8} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
