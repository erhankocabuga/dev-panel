import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MenuItem } from './Menu';

interface ContextMenuProps {
  label: string;
  /** Viewport coordinates of the pointer (or of the element for keyboard opening). */
  x: number;
  y: number;
  items: MenuItem[];
  /** Called when the menu closes; focus should go back to the element that opened it. */
  onClose(): void;
}

/** Right-click menu at a point: arrow keys, Home/End, Escape, outside click and resize close it. */
export function ContextMenu({ label, x, y, items, onClose }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  // Keep the menu inside the window.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPos({ left: Math.max(4, Math.min(x, window.innerWidth - width - 4)), top: Math.max(4, Math.min(y, window.innerHeight - height - 4)) });
  }, [x, y]);

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus();
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  function onKeyDown(e: React.KeyboardEvent) {
    const els = [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])];
    const idx = els.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => {
      e.preventDefault();
      els[i]?.focus();
    };
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === 'ArrowDown') go((idx + 1) % els.length);
    else if (e.key === 'ArrowUp') go((idx - 1 + els.length) % els.length);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(els.length - 1);
    else if (e.key === 'Tab') onClose();
  }

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      style={{ position: 'fixed', left: pos.left, top: pos.top }}
      className="z-50 min-w-52 rounded-xl border border-line bg-pop p-1 shadow-pop"
    >
      {items.map((item) => (
        <Fragment key={item.label}>
          <button
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              onClose();
              item.onSelect?.();
            }}
            className={`block w-full rounded-lg px-2.5 py-1.5 text-left text-[13px] hover:bg-hover focus-visible:bg-hover disabled:opacity-45 disabled:hover:bg-transparent ${item.danger ? 'text-danger' : ''}`}
          >
            {item.label}
          </button>
          {item.separator && <div role="separator" className="my-1 h-px bg-line" />}
        </Fragment>
      ))}
    </div>
  );
}
