import type { IconName } from '../components/Icon';

/**
 * One table drives runtime badges and tiles. Adding a runtime = adding one line here
 * (colour classes use the theme tokens `rt-*` from styles.css).
 */
export interface RuntimeStyle {
  label: string;
  icon: string;
  /** Tailwind classes for the pill badge (background, text, border). */
  badge: string;
  /** Tailwind classes for the project icon tile (tinted background, glyph colour, border). */
  tile: string;
}

export const RUNTIME_STYLES: Record<string, RuntimeStyle> = {
  dotnet: { label: '.NET', icon: '◆', badge: 'bg-rt-dotnet/15 text-rt-dotnet border-rt-dotnet/35', tile: 'bg-rt-dotnet/15 text-rt-dotnet border-rt-dotnet/30' },
  node: { label: 'Node.js', icon: '⬢', badge: 'bg-rt-node/15 text-rt-node border-rt-node/35', tile: 'bg-rt-node/15 text-rt-node border-rt-node/30' },
  python: { label: 'Python', icon: '●', badge: 'bg-rt-python/15 text-rt-python border-rt-python/35', tile: 'bg-rt-python/15 text-rt-python border-rt-python/30' },
};

const FALLBACK: RuntimeStyle = {
  label: '',
  icon: '▪',
  badge: 'bg-panel2 text-muted border-line',
  tile: 'bg-panel2 text-muted border-line',
};

export function runtimeStyle(runtime: string): RuntimeStyle {
  const known = RUNTIME_STYLES[runtime.toLowerCase()];
  return known ?? { ...FALLBACK, label: runtime };
}

/** Simple original glyph for a project, chosen from runtime + frameworks (no brand logos). */
export function projectGlyph(runtime: string | undefined, frameworks: readonly string[]): IconName {
  const fw = frameworks.join(' ').toLowerCase();
  switch (runtime?.toLowerCase()) {
    case 'node':
      if (/react|next|remix|gatsby/.test(fw)) return 'atom';
      if (/express|nest|fastify|koa|hapi/.test(fw)) return 'leaf';
      return 'hex';
    case 'dotnet':
      return /asp|web|api|blazor/.test(fw) ? 'braces' : 'box';
    case 'python':
      return 'snake';
    default:
      return 'box';
  }
}
