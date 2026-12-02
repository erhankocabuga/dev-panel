import type { ReactNode } from 'react';

/** Outline icons by default (stroke = currentColor); `filled` fills them. */
const solid = { fill: 'currentColor', stroke: 'none' } as const;

const paths = {
  star: <path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9 6.8 19.6l1-5.8-4.3-4.1 5.9-.9z" />,
  play: <path d="M8 5.5v13l11-6.5z" {...solid} />,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="1.5" {...solid} />,
  more: (
    <g {...solid}>
      <circle cx="5.5" cy="12" r="1.7" />
      <circle cx="12" cy="12" r="1.7" />
      <circle cx="18.5" cy="12" r="1.7" />
    </g>
  ),
  refresh: <path d="M19 12a7 7 0 1 1-2.2-5.1M19 4v4.5h-4.5" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  folder: <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />,
  terminal: <path d="M4 6.5h16v11H4zM7.5 10l2.5 2-2.5 2M12.5 14.5h4" />,
  external: <path d="M14 4h6v6M20 4l-8.5 8.5M18 13.5V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5.5" />,
  gear: (
    <path d="M12 8.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4zM19.4 13.5l1.6 1.2-1.6 2.8-1.9-.6a7 7 0 0 1-1.6.9l-.4 2h-3.2l-.4-2a7 7 0 0 1-1.6-.9l-1.9.6-1.6-2.8 1.6-1.2a7 7 0 0 1 0-1.9L5.9 10.4l1.6-2.8 1.9.6a7 7 0 0 1 1.6-.9l.4-2h3.2l.4 2a7 7 0 0 1 1.6.9l1.9-.6 1.6 2.8-1.6 1.2a7 7 0 0 1 0 1.9z" />
  ),
  code: <path d="M9 7l-5 5 5 5M15 7l5 5-5 5" />,
  spinner: <path d="M12 4a8 8 0 1 0 8 8" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  plus: <path d="M12 5v14M5 12h14" />,
  trash: <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10 11v5M14 11v5" />,
  github: (
    <path
      {...solid}
      d="M12 .3a12 12 0 0 0-3.8 23.4c.6.1.8-.3.8-.6v-2c-3.3.7-4-1.6-4-1.6-.6-1.4-1.4-1.8-1.4-1.8-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1.1 1.8 2.8 1.3 3.5 1 0-.8.4-1.3.7-1.6-2.7-.3-5.5-1.3-5.5-5.9 0-1.3.5-2.4 1.2-3.2-.1-.3-.5-1.5.1-3.2 0 0 1-.3 3.3 1.2a11.5 11.5 0 0 1 6 0C17.3 4.7 18.3 5 18.3 5c.6 1.7.2 2.9.1 3.2.8.8 1.2 1.9 1.2 3.2 0 4.6-2.8 5.6-5.5 5.9.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A12 12 0 0 0 12 .3"
    />
  ),
  warn: <path d="M12 4l9 16H3zM12 10v4M12 17v.01" />,
  chevronDown: <path d="M6.5 9.5l5.5 5.5 5.5-5.5" />,
  search: <path d="M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L20 20" />,
  sun: <path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4" />,
  moon: <path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z" />,
  grid: <path d="M4.5 4.5h6v6h-6zM13.5 4.5h6v6h-6zM4.5 13.5h6v6h-6zM13.5 13.5h6v6h-6z" />,
  list: <path d="M4 6.5h16M4 12h16M4 17.5h16" />,
  atom: (
    <g>
      <ellipse cx="12" cy="12" rx="9" ry="3.6" />
      <ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(60 12 12)" />
      <ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(120 12 12)" />
      <circle cx="12" cy="12" r="1.4" {...solid} />
    </g>
  ),
  braces: <path d="M9 4.5C7 4.5 6.5 5.5 6.5 7v2c0 1.2-.8 2.2-2 3 1.2.8 2 1.8 2 3v2c0 1.5.5 2.5 2.5 2.5M15 4.5c2 0 2.5 1 2.5 2.5v2c0 1.2.8 2.2 2 3-1.2.8-2 1.8-2 3v2c0 1.5-.5 2.5-2.5 2.5" />,
  leaf: <path d="M19.5 4.5C9 4.5 4.5 9.5 4.5 15c0 2 1 4 3 4.5 5.5 0 12-3 12-15zM4.5 19.5L13 11" />,
  box: <path d="M12 3.5l8 4.2v8.6l-8 4.2-8-4.2V7.7zM4 7.7l8 4.3 8-4.3M12 12v8.5" />,
  hex: <path d="M12 3.5l7.5 4.3v8.4L12 20.5l-7.5-4.3V7.8z" />,
  snake: <path d="M8 8.5h7a2.5 2.5 0 0 1 0 5H9a2.5 2.5 0 0 0 0 5h8M8 8.5V6.5A2.5 2.5 0 0 1 10.5 4H11" />,
  branch: <path d="M7 4.5v10M7 14.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM17 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM17 9.5c0 4-4 4.5-10 5" />,
  copy: <path d="M9 9h10.5v10.5H9zM15 9V4.5H4.5V15H9" />,
  move: <path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof paths;

export function Icon({ name, size = 16, filled = false, className = '' }: { name: IconName; size?: number; filled?: boolean; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className={className}
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}
