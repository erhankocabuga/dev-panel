import { useEffect, useState } from 'react';
import { Icon, type IconName } from './Icon';
import { copyText } from '../actions/gitFlow';

interface CopyChipProps {
  text: string;
  /** Accessible name and tooltip, e.g. "Copy branch name". */
  label: string;
  /** Toast after copying. */
  copied: string;
  icon?: IconName;
  /** Rounded badge (branch) instead of plain inline text (commit hash). */
  pill?: boolean;
  className?: string;
}

/** Text that copies itself on click; a copy icon shows on hover/focus and turns into a check after copying. */
export function CopyChip({ text, label, copied, icon, pill = false, className = '' }: CopyChipProps) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(t);
  }, [done]);

  return (
    <button
      type="button"
      title={`${label}: ${text}`}
      aria-label={`${label}: ${text}`}
      draggable={false}
      onClick={(e) => {
        e.stopPropagation();
        void copyText(text, copied).then(setDone);
      }}
      className={`group/copy inline-flex max-w-full min-w-0 items-center gap-1 font-mono text-[12px] outline-none focus-visible:ring-2 focus-visible:ring-accent ${
        pill ? 'h-5 cursor-pointer rounded-full border border-line bg-panel2 pl-1.5 pr-1.5 text-fg/80 hover:border-accent/50 hover:text-fg' : 'cursor-pointer rounded text-accent-text hover:underline'
      } ${className}`}
    >
      {icon && <Icon name={icon} size={12} className="shrink-0 text-muted" />}
      <span className="min-w-0 truncate">{text}</span>
      <span
        aria-hidden="true"
        className={`shrink-0 overflow-hidden transition-[width,opacity] ${done ? 'w-3 opacity-100' : 'w-0 opacity-0 group-hover/copy:w-3 group-hover/copy:opacity-100 group-focus-visible/copy:w-3 group-focus-visible/copy:opacity-100'}`}
      >
        <Icon name={done ? 'check' : 'copy'} size={12} className={done ? 'text-ok' : 'text-muted'} />
      </span>
    </button>
  );
}
