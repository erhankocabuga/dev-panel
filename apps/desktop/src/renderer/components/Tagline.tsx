import { useEffect, useState } from 'react';
import { BRAND } from '@devpanel/shared';

/** How long each phase stays on screen once it is fully shown. */
export const SLOGAN_HOLD_MS = 10_000;
export const TAGLINE_HOLD_MS = 10_000;
const CHAR_MS = 55;
const WORD_PAUSE_MS = 320;
const FADE_MS = 300;

type Phase = { kind: 'slogan'; typed: number } | { kind: 'tagline' };

const sloganText = BRAND.slogan.join(' ');

/** Characters typed so far → delay before the next one (a short pause after each word). */
function nextDelay(typed: number): number {
  return sloganText[typed - 1] === '.' ? WORD_PAUSE_MS : CHAR_MS;
}

function reducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Under the product name: types the slogan ("Open. Run. Develop."), holds it, then shows the
 * tagline ("Local Project Launcher"), and repeats. Screen readers get the tagline only.
 */
export function Tagline() {
  const [phase, setPhase] = useState<Phase>(() => ({ kind: 'slogan', typed: reducedMotion() ? sloganText.length : 0 }));
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    if (phase.kind === 'slogan' && phase.typed < sloganText.length) {
      t = setTimeout(() => setPhase({ kind: 'slogan', typed: phase.typed + 1 }), phase.typed === 0 ? 400 : nextDelay(phase.typed));
    } else {
      const hold = phase.kind === 'slogan' ? SLOGAN_HOLD_MS : TAGLINE_HOLD_MS;
      t = setTimeout(() => {
        setVisible(false);
        t = setTimeout(() => {
          setPhase(phase.kind === 'slogan' ? { kind: 'tagline' } : { kind: 'slogan', typed: reducedMotion() ? sloganText.length : 0 });
          setVisible(true);
        }, FADE_MS);
      }, hold);
    }
    return () => clearTimeout(t);
  }, [phase]);

  const typing = phase.kind === 'slogan' && phase.typed < sloganText.length;
  return (
    <div className="relative h-4 truncate text-xs text-muted">
      <span className="sr-only">{BRAND.tagline}</span>
      <span aria-hidden="true" data-testid="tagline" className="block truncate transition-opacity ease-out" style={{ opacity: visible ? 1 : 0, transitionDuration: `${FADE_MS}ms` }}>
        {phase.kind === 'tagline' ? (
          BRAND.tagline
        ) : (
          <>
            <span className="font-medium text-accent-text">{sloganText.slice(0, phase.typed)}</span>
            {typing && <span className="dl-caret ml-px inline-block h-3 w-px translate-y-0.5 bg-accent-text" />}
          </>
        )}
      </span>
    </div>
  );
}
