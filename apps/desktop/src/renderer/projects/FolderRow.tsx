import { useState, type KeyboardEvent, type MouseEvent } from 'react';
import type { EditorView, FolderView } from '@devpanel/shared';
import { en } from '../i18n/en';
import { Icon } from '../components/Icon';
import { EditorIcon } from '../components/EditorIcon';
import { Button, IconButton } from '../components/Button';
import { Menu, type MenuItem } from '../components/Menu';
import { ProjectTile } from '../components/RuntimeBadge';
import { allEditors, listedEditors } from '../lib/editors';
import { findLiveSession } from '../lib/sessions';
import { displayPath } from '../lib/paths';
import { useProfiles } from '../lib/useProfiles';
import { hasMod } from '../lib/platform';
import { dragState, type DropPosition } from '../lib/reorder';
import { runtimeStyle } from '../theme/runtimes';
import { openCli, openShell, reportError, runFolder, showFolderSession, stopSession } from '../actions/runFlow';
import { useClis } from '../stores/clis';
import { useGit } from '../stores/git';
import { gitMenuItem } from './gitMenu';
import { CopyChip } from '../components/CopyChip';
import { useSessions } from '../stores/sessions';
import { useEditors } from '../stores/editors';
import { useUi } from '../stores/ui';

export type ProjectsView = 'cards' | 'compact';

interface FolderRowProps {
  folder: FolderView;
  selected: boolean;
  tabIndex: 0 | -1;
  onFocusRow(id: string): void;
  view?: ProjectsView;
  /** Insertion indicator while another row is dragged over this one. */
  dropPos?: DropPosition | null;
  /** Alt+ArrowUp/Down: move this row one position within its group. */
  onMove?(id: string, dir: -1 | 1): void;
}

export const DRAG_MIME = 'application/x-devpanel-folders';

/** Left-truncated path: RTL container so the ellipsis eats the start; LRM keeps the leading "/" in place. */
function PathText({ path, className = '' }: { path: string; className?: string }) {
  return (
    <div title={path} dir="rtl" className={`truncate text-left font-mono text-[12.5px] text-fg/70 ${className}`}>
      {'\u200E' + displayPath(path)}
    </div>
  );
}

export function FolderRow({ folder, selected, tabIndex, onFocusRow, view = 'cards', dropPos = null, onMove }: FolderRowProps) {
  const t = en.projects;
  const compact = view === 'compact';
  const sessions = useSessions((s) => s.sessions);
  const editorsState = useEditors((s) => s.state);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [profiles] = useProfiles(folder, folder.profileCount > 1);

  const last = useUi((s) => s.lastFolderId === folder.id);
  const live = findLiveSession(sessions, folder, profileId);
  const stopping = live?.state === 'stopping';
  const running = folder.liveSessionIds.length > 0;
  const listed = listedEditors(editorsState);
  const all = allEditors(editorsState);

  const run = () => (live ? void stopSession(live.id) : void runFolder({ folderId: folder.id, ...(profileId ? { profileId } : {}) }));

  function toggleSelected() {
    const ui = useUi.getState();
    ui.setSelectedIds(selected ? ui.selectedIds.filter((i) => i !== folder.id) : [...ui.selectedIds, folder.id]);
  }

  function onRowClick(e: MouseEvent) {
    if ((e.target as HTMLElement).closest('button,select,a,input,[role="menu"]')) return;
    if (hasMod(e)) toggleSelected();
    // A plain click jumps to the project's terminal, if it has one; otherwise nothing happens.
    else showFolderSession(folder.id);
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget) return;
    const rows = [...(e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[data-folder-row]') ?? [])];
    const idx = rows.indexOf(e.currentTarget);
    if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      onMove?.(folder.id, e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      rows[Math.min(idx + 1, rows.length - 1)]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      rows[Math.max(idx - 1, 0)]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      rows[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      rows[rows.length - 1]?.focus();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (folder.hidden) return;
      void runFolder({ folderId: folder.id, ...(profileId ? { profileId } : {}) });
    } else if (e.key === ' ') {
      e.preventDefault();
      toggleSelected();
    }
  }

  function onDragStart(e: React.DragEvent) {
    const ids = selected ? useUi.getState().selectedIds : [folder.id];
    e.dataTransfer.setData(DRAG_MIME, JSON.stringify(ids));
    e.dataTransfer.effectAllowed = 'copyMove';
    dragState.set(ids);
  }

  const guard = (fn: () => Promise<unknown>) => () => void fn().catch(reportError);
  const clis = useClis((s) => s.clis);
  const gitInfo = useGit((s) => s.info[folder.id]);
  const gitBusy = useGit((s) => s.busy[folder.id]);
  const branch = useGit((s) => s.branches[folder.id]);
  const branchChip = branch ? (
    <CopyChip text={branch} icon="branch" pill label={en.git.copyBranch} copied={en.git.branchCopied(branch)} className={compact ? 'max-w-48 shrink-0' : 'max-w-80'} />
  ) : null;

  // No solution path: main opens the preferred solution (or the first one) for solution-aware editors.
  const openIn = (editor: EditorView) => void window.dl.editors.open(editor.id, [folder.id]).catch(reportError);

  const menu: MenuItem[] = [
    ...all.map((editor, i): MenuItem => ({ label: t.menu.openWith(editor.name), onSelect: () => openIn(editor), ...(i === all.length - 1 ? { separator: true } : {}) })),
    { label: t.menu.runNew, onSelect: () => void runFolder({ folderId: folder.id, forceNew: true, ...(profileId ? { profileId } : {}) }) },
    { label: t.menu.openShell, onSelect: () => void openShell(folder.id) },
    ...clis.map((c, i): MenuItem => ({ label: t.menu.openCli(c.name), onSelect: () => openCli(folder.id, c), ...(i === clis.length - 1 ? { separator: true } : {}) })),
    { ...gitMenuItem(folder.id, gitInfo, gitBusy), separator: true },
    { label: t.menu.details, onSelect: () => useUi.getState().selectFolder(folder.id) },
    { label: t.menu.reveal, onSelect: guard(() => window.dl.folders.revealInFileManager(folder.id)) },
    {
      label: t.menu.copyPath,
      onSelect: guard(async () => {
        await window.dl.folders.copyPath(folder.id);
        useUi.getState().toast('info', t.toast.pathCopied);
      }),
    },
    { label: t.menu.hide, onSelect: guard(() => window.dl.folders.setHidden(folder.id, true)) },
  ];

  const currentProfileId = profileId ?? folder.defaultProfileId;
  const profileItems: MenuItem[] = (profiles ?? []).map((p) => ({
    label: p.name + (p.id === folder.defaultProfileId ? t.defaultSuffix : ''),
    checked: p.id === currentProfileId,
    disabled: !p.availableOnThisPlatform,
    onSelect: () => {
      setProfileId(p.id === folder.defaultProfileId ? null : p.id);
      void runFolder({ folderId: folder.id, profileId: p.id });
    },
  }));
  const chosenName = profileId ? profiles?.find((p) => p.id === profileId)?.name : undefined;

  const h = compact ? 'h-7' : 'h-9';
  const iconBtn = compact ? 'h-7! w-7!' : 'h-9! w-9!';

  // Same width for every row (the editor set is global): run button + (editors + menu) icon buttons + gaps.
  const actionsWidth = compact ? 96 + (listed.length + 1) * (28 + 6) : 116 + (listed.length + 1) * (36 + 8);

  const actions = folder.hidden ? (
    <Button aria-label={t.unhideLabel(folder.name)} onClick={guard(() => window.dl.folders.setHidden(folder.id, false))} className="min-w-[76px]">
      {t.unhide}
    </Button>
  ) : (
    <div style={{ width: actionsWidth }} className={`flex shrink-0 items-center justify-end ${compact ? 'gap-1.5' : 'gap-2'}`}>
      <div
        className={`inline-flex ${h} ${compact ? 'w-[96px]' : 'w-[116px]'} shrink-0 items-stretch overflow-hidden rounded-lg border ${
          live ? 'border-danger/60' : 'border-line bg-panel2'
        }`}
      >
        <button
          type="button"
          onClick={run}
          disabled={stopping}
          aria-label={live ? t.stopLabel(folder.name) : t.runLabel(folder.name)}
          title={!live && chosenName ? t.runAs(chosenName) : undefined}
          className={`inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 font-medium disabled:opacity-60 ${compact ? 'px-2 text-xs' : 'px-3 text-[13px]'} ${
            live ? 'text-danger hover:bg-danger/10' : 'text-fg hover:bg-hover'
          }`}
        >
          <Icon name={live ? 'stop' : 'play'} size={compact ? 12 : 14} />
          {stopping ? t.stopping : live ? t.stop : t.run}
        </button>
        {folder.profileCount > 1 && profileItems.length > 0 && (
          <>
            <span aria-hidden="true" className={`w-px ${live ? 'bg-danger/40' : 'bg-muted/40'}`} />
            <Menu
              label={t.profileSelect(folder.name)}
              items={profileItems}
              trigger={<Icon name="chevronDown" size={14} />}
              triggerClassName="inline-flex w-7 items-center justify-center text-muted transition-colors hover:bg-hover hover:text-fg"
            />
          </>
        )}
      </div>

      {listed.map((editor) =>
        editor.opensSolutions && !folder.hasSolution ? (
          <span key={editor.id} aria-hidden="true" className={compact ? 'w-7' : 'w-9'} />
        ) : (
          <IconButton
            key={editor.id}
            label={t.openIn(folder.name, editor.name)}
            onClick={() => openIn(editor)}
            className={iconBtn}
          >
            <EditorIcon id={editor.id} name={editor.name} size={compact ? 16 : 19} />
          </IconButton>
        ),
      )}

      <Menu label={t.more(folder.name)} items={menu} onOpen={() => void useGit.getState().load(folder.id)} trigger={<Icon name="more" />} triggerClassName={`inline-flex ${iconBtn} items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-fg`} />
    </div>
  );

  const star = (
    <IconButton
      label={folder.pinned ? t.unfavorite(folder.name) : t.favorite(folder.name)}
      aria-pressed={folder.pinned}
      onClick={guard(() => window.dl.folders.setPinned(folder.id, !folder.pinned))}
      className={`${compact ? 'h-7! w-7!' : ''} ${folder.pinned ? 'text-warn!' : ''}`}
    >
      <Icon name="star" filled={folder.pinned} size={compact ? 15 : 18} />
    </IconButton>
  );

  const dot = (
    <span
      role="img"
      aria-label={running ? t.status.running : t.status.stopped}
      title={running ? t.status.running : t.status.stopped}
      className={`h-2 w-2 shrink-0 rounded-full ${running ? 'bg-ok shadow-[0_0_0_3px_color-mix(in_srgb,var(--dl-ok)_25%,transparent)]' : 'bg-muted/40'}`}
    />
  );

  const rowProps = {
    role: 'listitem',
    'data-folder-row': true,
    'data-folder-id': folder.id,
    tabIndex,
    draggable: true,
    'aria-selected': selected,
    'data-last': last || undefined,
    'aria-label': folder.name,
    onFocus: (e: React.FocusEvent) => e.target === e.currentTarget && onFocusRow(folder.id),
    onKeyDown,
    onClick: onRowClick,
    // Capture phase: a click on the row or any of its buttons/menus marks it as the last-used row.
    onPointerDownCapture: () => useUi.getState().setLastFolder(folder.id),
    onKeyDownCapture: (e: React.KeyboardEvent) => (e.key === 'Enter' || e.key === ' ') && useUi.getState().setLastFolder(folder.id),
    onDragStart,
    style: dropPos ? { boxShadow: dropPos === 'before' ? 'inset 0 2px 0 0 var(--color-accent)' : 'inset 0 -2px 0 0 var(--color-accent)' } : undefined,
  } as const;

  if (compact) {
    return (
      <div
        {...rowProps}
        className={`group cursor-grab active:cursor-grabbing flex items-center gap-2.5 border-b border-line px-3 py-1.5 outline-none ${
          selected ? 'bg-accent/10' : last ? 'bg-hover' : 'hover:bg-hover'
        } focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent`}
      >
        <div className={`flex min-w-0 flex-1 items-center gap-2.5 ${folder.hidden ? 'opacity-50' : ''}`}>
          {star}
          {dot}
          <span className="w-[26%] min-w-[110px] max-w-72 shrink-0 truncate text-[13px] font-medium" title={folder.name}>
            {folder.name}
          </span>
          <PathText path={folder.path} className="min-w-0 flex-1" />
          {branchChip}
        </div>
        <div className="flex shrink-0 items-center justify-end">{actions}</div>
      </div>
    );
  }

  const subtitle = folder.primary ? [runtimeStyle(folder.primary.runtime).label, ...folder.primary.frameworks].join(' • ') : t.unrecognized;

  return (
    <div
      {...rowProps}
      className={`group cursor-grab active:cursor-grabbing flex items-center gap-3 border-b border-line px-3 py-3 outline-none transition-colors ${
        selected ? 'bg-accent/10' : last ? 'bg-hover' : 'hover:bg-hover'
      } focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent`}
    >
      <div className={`flex min-w-0 flex-1 items-center gap-3.5 ${folder.hidden ? 'opacity-50' : ''}`}>
        {star}
        <span className="relative inline-flex shrink-0">
          <ProjectTile primary={folder.primary} />
          <span className="absolute -bottom-1 -right-1 flex rounded-full bg-bg p-0.5">{dot}</span>
        </span>
        <div className="min-w-0 flex-1 @3xl:max-w-64 @3xl:shrink-0">
          <div className="truncate text-sm font-semibold" title={folder.name}>
            {folder.name}
          </div>
          <div className="truncate text-xs text-muted">{subtitle}</div>
          {/* Narrow rows: the path gets the full width of its own line. */}
          <PathText path={folder.path} className="mt-0.5 @3xl:hidden" />
          {branchChip && <div className="mt-1 flex @3xl:hidden">{branchChip}</div>}
        </div>
        <div className="hidden min-w-0 flex-1 @3xl:block">
          <PathText path={folder.path} />
          {branchChip && <div className="mt-1 flex">{branchChip}</div>}
        </div>
      </div>
      <div className="flex shrink-0 items-center justify-end">{actions}</div>
    </div>
  );
}
