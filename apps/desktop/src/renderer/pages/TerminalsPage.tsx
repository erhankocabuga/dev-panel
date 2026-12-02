import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import type { SessionView } from '@devpanel/shared';
import { en } from '../i18n/en';
import { Button } from '../components/Button';
import { ContextMenu } from '../components/ContextMenu';
import { Icon } from '../components/Icon';
import { ProjectTile } from '../components/RuntimeBadge';
import { closeSession, rerunSession, stopSession } from '../actions/runFlow';
import { isLive, sortSessions } from '../lib/sessions';
import { useFolders } from '../stores/folders';
import { useSessions } from '../stores/sessions';
import { useUi } from '../stores/ui';
import { terminalRegistry } from '../terminal/registry';
import { TerminalView } from '../terminal/TerminalView';

export function sessionStateLabel(s: SessionView): string {
  const t = en.terminals.state;
  if (s.connection === 'reconnecting') return t.reconnecting;
  switch (s.state) {
    case 'starting':
      return t.starting;
    case 'stopping':
      return t.stopping;
    case 'running':
      return s.activity === 'busy' ? t.busy : t.running;
    case 'exited':
      return t.exited(s.exitCode);
    case 'interrupted':
      return t.interrupted;
  }
}

export function StateIcon({ session }: { session: SessionView }) {
  const label = sessionStateLabel(session);
  let icon: React.ReactNode;
  if (session.connection === 'reconnecting' || session.state === 'starting' || session.state === 'stopping') {
    icon = <Icon name="spinner" size={12} className="dl-spin text-warn" />;
  } else if (session.state === 'running') {
    icon = session.activity === 'busy' ? <Icon name="spinner" size={12} className="dl-spin text-ok" /> : <span className="block h-2 w-2 rounded-full bg-ok" />;
  } else if (session.state === 'interrupted') {
    icon = <Icon name="warn" size={12} className="text-warn" />;
  } else {
    icon = <span className={`block h-2 w-2 rounded-full ${session.exitCode && session.exitCode !== 0 ? 'bg-danger' : 'bg-muted'}`} />;
  }
  return (
    <span role="img" aria-label={label} title={label} className="inline-flex w-3 justify-center">
      {icon}
    </span>
  );
}

export function TerminalsPage({ visible }: { visible: boolean }) {
  const t = en.terminals;
  const sessions = useSessions((s) => s.sessions);
  const activeId = useUi((s) => s.activeTerminalId);
  const folders = useFolders((s) => s.folders);
  const ordered = sortSessions(sessions);
  const active = ordered.find((s) => s.id === activeId) ?? ordered[0] ?? null;

  // Keep the active id valid when the active session disappears.
  useEffect(() => {
    if (active && active.id !== activeId) useUi.getState().setActiveTerminal(active.id);
  }, [active, activeId]);

  // When the last terminal is closed while this page is open, go back to Projects.
  const prevCount = useRef(ordered.length);
  useEffect(() => {
    if (visible && prevCount.current > 0 && ordered.length === 0) useUi.getState().setPage('projects');
    prevCount.current = ordered.length;
  }, [ordered.length, visible]);

  const [tabMenu, setTabMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const closeTabMenu = useCallback(() => {
    setTabMenu((m) => {
      if (m) requestAnimationFrame(() => document.getElementById(`tab-${m.id}`)?.focus());
      return null;
    });
  }, []);

  function openTabMenu(e: MouseEvent, s: SessionView) {
    e.preventDefault();
    setTabMenu({ x: e.clientX, y: e.clientY, id: s.id });
  }

  /** Closes several tabs; one confirmation when any of them is still running. */
  function closeMany(list: SessionView[]) {
    if (list.length === 0) return;
    if (list.length === 1) return requestClose(list[0]!);
    const live = list.filter(isLive).length;
    const run = () => Promise.all(list.map((s) => closeSession(s))).then(() => undefined);
    if (live === 0) return void run();
    useUi.getState().askConfirm({
      title: t.closeManyConfirmTitle(list.length),
      body: t.closeManyConfirmBody(live),
      confirmLabel: t.closeConfirmAction,
      danger: true,
      onConfirm: run,
    });
  }

  function tabMenuItems(id: string) {
    const idx = ordered.findIndex((s) => s.id === id);
    const s = ordered[idx];
    if (!s) return [];
    return [
      { label: t.menu.close, onSelect: () => requestClose(s) },
      { label: t.menu.closeOthers, disabled: ordered.length < 2, onSelect: () => closeMany(ordered.filter((x) => x.id !== id)) },
      { label: t.menu.closeRight, disabled: idx === ordered.length - 1, onSelect: () => closeMany(ordered.slice(idx + 1)), separator: true },
      { label: t.menu.closeAll, danger: true, onSelect: () => closeMany(ordered) },
    ];
  }

  function onTabKeyDown(e: KeyboardEvent, idx: number) {
    // Context-menu key or Shift+F10 opens the tab menu from the keyboard.
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setTabMenu({ x: r.left, y: r.bottom, id: ordered[idx]!.id });
      return;
    }
    let next = -1;
    if (e.key === 'ArrowRight') next = (idx + 1) % ordered.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + ordered.length) % ordered.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = ordered.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const s = ordered[next]!;
    useUi.getState().setActiveTerminal(s.id);
    requestAnimationFrame(() => document.getElementById(`tab-${s.id}`)?.focus());
  }

  function requestClose(s: SessionView) {
    if (isLive(s)) {
      useUi.getState().askConfirm({
        title: t.closeConfirmTitle,
        body: t.closeConfirmBody,
        confirmLabel: t.closeConfirmAction,
        danger: true,
        onConfirm: () => closeSession(s),
      });
    } else {
      void closeSession(s);
    }
  }

  if (ordered.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-muted">
        <p>{t.empty}</p>
      </div>
    );
  }

  const tileFor = (s: SessionView) => folders.find((f) => f.id === s.folderId)?.primary ?? null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-line bg-panel pr-3">
        <div role="tablist" aria-label={t.tabs} className="flex min-w-0 flex-1 overflow-x-auto">
          {ordered.map((s, idx) => {
            const isActive = s.id === active?.id;
            return (
              <div
                key={s.id}
                onContextMenu={(e) => openTabMenu(e, s)}
                // Middle click (wheel button) closes the tab, like a browser; mousedown is cancelled so it
                // does not start auto-scroll.
                onMouseDown={(e) => e.button === 1 && e.preventDefault()}
                onAuxClick={(e) => {
                  if (e.button !== 1) return;
                  e.preventDefault();
                  requestClose(s);
                }}
                className={`group relative flex shrink-0 items-center ${isActive ? 'bg-bg' : 'hover:bg-hover'}`}>
                <button
                  type="button"
                  role="tab"
                  id={`tab-${s.id}`}
                  aria-selected={isActive}
                  aria-haspopup="menu"
                  aria-controls={`panel-${s.id}`}
                  tabIndex={isActive ? 0 : -1}
                  onClick={() => useUi.getState().setActiveTerminal(s.id)}
                  onKeyDown={(e) => onTabKeyDown(e, idx)}
                  className={`flex max-w-64 items-center gap-2 py-2.5 pl-3 pr-1 text-[13px] font-medium ${isActive ? 'text-fg' : 'text-muted'}`}
                >
                  {tileFor(s) && <ProjectTile primary={tileFor(s)!} size={22} />}
                  <StateIcon session={s} />
                  <span className="truncate">{s.title}</span>
                </button>
                <button
                  type="button"
                  aria-label={`${t.closeTab}: ${s.title}`}
                  title={t.closeTab}
                  tabIndex={isActive ? 0 : -1}
                  onClick={() => requestClose(s)}
                  className="mr-1.5 rounded-md p-1 text-muted hover:bg-hover hover:text-fg"
                >
                  <Icon name="close" size={12} />
                </button>
                {isActive && <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5 bg-accent" />}
              </div>
            );
          })}
        </div>
        {active && (
          <div className="flex shrink-0 items-center gap-1.5 py-1">
            {isLive(active) ? (
              <Button disabled={active.state === 'stopping'} onClick={() => void stopSession(active.id)}>
                <Icon name="stop" size={13} />
                {t.stop}
              </Button>
            ) : (
              <Button onClick={() => void rerunSession(active)}>
                <Icon name="refresh" size={13} />
                {t.rerun}
              </Button>
            )}
            <Button variant="ghost" onClick={() => terminalRegistry.get(active.id)?.clear()}>
              {t.clear}
            </Button>
            <Button variant="ghost" onClick={() => requestClose(active)}>
              {t.closeTab}
            </Button>
          </div>
        )}
      </div>

      {tabMenu && <ContextMenu label={t.menu.label} x={tabMenu.x} y={tabMenu.y} items={tabMenuItems(tabMenu.id)} onClose={closeTabMenu} />}

      <div className="min-h-0 flex-1">
        {ordered.map((s) => (
          <div key={s.id} id={`panel-${s.id}`} role="tabpanel" aria-labelledby={`tab-${s.id}`} hidden={s.id !== active?.id} className="h-full">
            <TerminalView session={s} active={visible && s.id === active?.id} />
          </div>
        ))}
      </div>
    </div>
  );
}

