import { editorLogo } from '../theme/logos';
import { LogoImg } from './RuntimeBadge';

/** First letters of the name, for editors without a logo. */
export function monogram(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0]!)
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

/** An editor's logo, or a neutral monogram tile when it has none. */
export function EditorIcon({ id, name, size }: { id: string; name: string; size: number }) {
  const logo = editorLogo(id);
  if (logo) return <LogoImg logo={logo} size={size} />;
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className="inline-flex shrink-0 items-center justify-center rounded-md border border-line bg-panel2 text-[10px] font-semibold text-muted"
    >
      {monogram(name)}
    </span>
  );
}
