import logoUrl from '../assets/brand/logo.png';
import logoWhiteUrl from '../assets/brand/logo-white.png';

/**
 * The Dev Panel mark (resources/logo-source*.{webp,png}, cropped; transparent background):
 * the gradient version in the light theme, the white one in the dark theme.
 */
export function Logo({ size = 34 }: { size?: number }) {
  const img = (src: string, cls: string) => (
    <img src={src} width={size} height={size} alt="" aria-hidden="true" draggable={false} className={`shrink-0 select-none ${cls}`} />
  );
  return (
    <>
      {img(logoUrl, 'dl-logo-on-light')}
      {img(logoWhiteUrl, 'dl-logo-on-dark')}
    </>
  );
}
