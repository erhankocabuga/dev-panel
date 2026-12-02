import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

export interface MenuItem {
  label: string;
  onSelect?(): void;
  danger?: boolean;
  disabled?: boolean;
  /** Shows a check mark (current choice). */
  checked?: boolean;
  /** Draws a divider after this item. */
  separator?: boolean;
  /** Opens a menu to the side (hover, click, ArrowRight); ArrowLeft/Escape goes back. */
  submenu?: MenuItem[];
  /** Plain text line (not selectable), e.g. a full branch name. */
  text?: boolean;
  mono?: boolean;
  /** Small muted text at the right (a count, a shortcut). */
  hint?: string;
  /** Tooltip. */
  title?: string;
}

interface MenuProps {
  label: string;
  items: MenuItem[];
  trigger: ReactNode;
  /** Replaces the default square icon-button styling of the trigger. */
  triggerClassName?: string;
  /** Called each time the menu opens (e.g. to load fresh data for its items). */
  onOpen?(): void;
}

const ITEMS = ':scope > [data-menu-row] > [role^="menuitem"]:not([disabled])';

interface ListProps {
  label: string;
  items: MenuItem[];
  id?: string;
  style: CSSProperties;
  /** Close the whole menu tree; `refocus` returns focus to the trigger. */
  onDone(refocus: boolean): void;
  /** Submenus only: close this level and focus its parent item. */
  onBack?(): void;
  autoFocus: boolean;
  listRef?: React.Ref<HTMLDivElement>;
  /** Side this level opened on; its submenus try the same side first. */
  side?: Side;
}

type Side = 'right' | 'left';

function MenuList({ label, items, id, style, onDone, onBack, autoFocus, listRef, side = 'right' }: ListProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [open, setOpen] = useState<{ index: number; focus: boolean } | null>(null);
  const hasChecks = items.some((i) => i.checked !== undefined);

  useEffect(() => {
    if (autoFocus) ref.current?.querySelector<HTMLElement>(ITEMS)?.focus();
  }, [autoFocus]);

  function onKeyDown(e: React.KeyboardEvent) {
    // Nested lists handle their own keys.
    if ((e.target as HTMLElement).closest('[role="menu"]') !== ref.current) return;
    const els = [...(ref.current?.querySelectorAll<HTMLElement>(ITEMS) ?? [])];
    const idx = els.indexOf(document.activeElement as HTMLElement);
    const row = idx >= 0 ? rowRefs.current.indexOf(els[idx] as HTMLButtonElement) : -1;
    const go = (i: number) => {
      e.preventDefault();
      els[i]?.focus();
    };
    if (e.key === 'Escape' || (e.key === 'ArrowLeft' && onBack)) {
      e.preventDefault();
      e.stopPropagation();
      if (onBack) onBack();
      else onDone(true);
    } else if (e.key === 'ArrowRight' && row >= 0 && items[row]?.submenu) {
      e.preventDefault();
      setOpen({ index: row, focus: true });
    } else if (e.key === 'ArrowDown') go((idx + 1) % els.length);
    else if (e.key === 'ArrowUp') go((idx - 1 + els.length) % els.length);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(els.length - 1);
    else if (e.key === 'Tab') onDone(false);
  }

  return (
    <div
      ref={(el) => {
        ref.current = el;
        if (typeof listRef === 'function') listRef(el);
        else if (listRef) (listRef as React.RefObject<HTMLDivElement | null>).current = el;
      }}
      id={id}
      role="menu"
      aria-label={label}
      onKeyDown={onKeyDown}
      style={style}
      className="z-50 max-h-[75vh] min-w-48 max-w-[420px] overflow-y-auto rounded-xl border border-line bg-pop p-1 shadow-pop"
    >
      {items.map((item, i) => (
        <div key={`${i}:${item.label}`} data-menu-row="" onMouseEnter={() => !item.text && setOpen(item.submenu && !item.disabled ? { index: i, focus: false } : null)}>
          {item.text ? (
            <div role="none" title={item.title ?? item.label} className={`select-text truncate px-2.5 py-1.5 text-[13px] text-fg ${item.mono ? 'font-mono text-[12.5px]' : ''}`}>
              {item.label}
            </div>
          ) : (
            <button
              ref={(el) => {
                rowRefs.current[i] = el;
              }}
              type="button"
              role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
              aria-checked={item.checked}
              aria-haspopup={item.submenu ? 'menu' : undefined}
              aria-expanded={item.submenu ? open?.index === i : undefined}
              disabled={item.disabled}
              title={item.title}
              onClick={() => {
                if (item.submenu) {
                  setOpen({ index: i, focus: true });
                  return;
                }
                onDone(true);
                item.onSelect?.();
              }}
              className={`block w-full rounded-lg px-2.5 py-1.5 text-left text-[13px] hover:bg-hover focus-visible:bg-hover disabled:opacity-45 disabled:hover:bg-transparent ${
                open?.index === i ? 'bg-hover' : ''
              } ${item.danger ? 'text-danger' : ''}`}
            >
              <span className="flex items-center gap-2">
                {hasChecks && (
                  <span className="w-3.5 shrink-0 text-accent-text" aria-hidden="true">
                    {item.checked ? '✓' : ''}
                  </span>
                )}
                <span className={`min-w-0 flex-1 truncate ${item.mono ? 'font-mono text-[12.5px]' : ''}`}>{item.label}</span>
                {item.hint && <span className="shrink-0 text-xs text-muted">{item.hint}</span>}
                {item.submenu && (
                  <span aria-hidden="true" className="shrink-0 text-muted">
                    ›
                  </span>
                )}
              </span>
            </button>
          )}
          {open?.index === i && item.submenu && rowRefs.current[i] && (
            <SubMenu
              anchor={rowRefs.current[i]!}
              label={item.label}
              items={item.submenu}
              focus={open.focus}
              prefer={side}
              onDone={onDone}
              onBack={() => {
                setOpen(null);
                rowRefs.current[i]?.focus();
              }}
            />
          )}
          {item.separator && <div role="separator" className="my-1 h-px bg-line" />}
        </div>
      ))}
    </div>
  );
}

/** A nested list placed beside its parent item, flipped to the left when there is no room. */
function SubMenu({
  anchor,
  label,
  items,
  focus,
  prefer,
  onDone,
  onBack,
}: {
  anchor: HTMLElement;
  label: string;
  items: MenuItem[];
  focus: boolean;
  prefer: Side;
  onDone(r: boolean): void;
  onBack(): void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const r = anchor.getBoundingClientRect();
  const [pos, setPos] = useState({ left: r.right + 2, top: r.top - 5, side: prefer, visibility: 'hidden' as 'hidden' | 'visible' });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // The anchor's list is the parent menu: place beside it, not over it.
    const parent = (anchor.closest('[role="menu"]') ?? anchor).getBoundingClientRect();
    const a = anchor.getBoundingClientRect();
    const { width, height } = el.getBoundingClientRect();
    const fitsRight = parent.right + 2 + width <= window.innerWidth - 4;
    const fitsLeft = parent.left - 2 - width >= 4;
    const side: Side = prefer === 'left' ? (fitsLeft || !fitsRight ? 'left' : 'right') : fitsRight || !fitsLeft ? 'right' : 'left';
    const left = side === 'right' ? Math.min(parent.right + 2, window.innerWidth - width - 4) : Math.max(4, parent.left - width - 2);
    const top = Math.max(4, Math.min(a.top - 5, window.innerHeight - height - 4));
    setPos({ left, top, side, visibility: 'visible' });
  }, [anchor, items.length, prefer]);

  return (
    <MenuList
      label={label}
      items={items}
      listRef={ref}
      style={{ position: 'fixed', left: pos.left, top: pos.top, visibility: pos.visibility }}
      onDone={onDone}
      onBack={onBack}
      autoFocus={focus && pos.visibility === 'visible'}
      side={pos.side}
    />
  );
}

/** Overflow menu: arrow keys, Home/End, Escape, submenus, focus returns to the trigger. */
export function Menu({ label, items, trigger, triggerClassName, onOpen }: MenuProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, right: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const id = useId();

  function toggle() {
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      const menuHeight = items.length * 30 + 12;
      const top = r.bottom + menuHeight > window.innerHeight ? Math.max(4, r.top - menuHeight) : r.bottom + 4;
      setPos({ top, right: window.innerWidth - r.right });
      onOpen?.();
    }
    setOpen(!open);
  }

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!listRef.current?.contains(e.target as Node) && !btnRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  function close(refocus: boolean) {
    setOpen(false);
    if (refocus) btnRef.current?.focus();
  }

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={toggle}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            toggle();
          }
        }}
        className={triggerClassName ?? 'inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-fg'}
      >
        {trigger}
      </button>
      {open && <MenuList id={id} label={label} items={items} listRef={listRef} style={{ position: 'fixed', top: pos.top, right: pos.right }} onDone={close} autoFocus />}
    </>
  );
}
