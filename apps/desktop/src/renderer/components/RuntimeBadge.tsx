import type { FolderView } from '@devpanel/shared';
import { projectGlyph, runtimeStyle } from '../theme/runtimes';
import { projectLogo, type Logo } from '../theme/logos';
import { Icon } from './Icon';

export function RuntimeBadge({ runtime }: { runtime: string }) {
  const s = runtimeStyle(runtime);
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-px text-[11px] font-semibold ${s.badge}`}>
      <span aria-hidden="true" className="text-[9px]">
        {s.icon}
      </span>
      {s.label}
    </span>
  );
}

export function Tag({ children }: { children: string }) {
  return <span className="rounded-md bg-panel2 px-1.5 py-px text-[11px] text-muted">{children}</span>;
}

/** Rounded tile with a runtime-tinted glyph. */
export function ProjectTile({ primary, size = 40 }: { primary: FolderView['primary']; size?: number }) {
  const logo = projectLogo(primary?.runtime, primary?.frameworks ?? []);
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className="inline-flex shrink-0 items-center justify-center rounded-xl border border-line bg-panel text-muted"
    >
      {logo ? <LogoImg logo={logo} size={Math.round(size * 0.58)} /> : <Icon name={projectGlyph(primary?.runtime, primary?.frameworks ?? [])} size={Math.round(size * 0.5)} />}
    </span>
  );
}

/** A technology or editor logo; dark-ink logos are inverted in the dark theme. */
export function LogoImg({ logo, size }: { logo: Logo; size: number }) {
  return <img src={logo.src} alt="" width={size} height={size} draggable={false} className={`shrink-0 ${logo.mono ? 'dl-logo-mono' : ''} ${logo.lift ? 'dl-logo-lift' : ''}`} />;
}
