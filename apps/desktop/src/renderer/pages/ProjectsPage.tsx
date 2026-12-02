import { useEffect, useMemo, useRef, useState } from 'react';
import { en } from '../i18n/en';
import { Button, Chip, IconButton } from '../components/Button';
import { Icon } from '../components/Icon';
import { emptyFilter, visibleFolders, type FolderFilter } from '../lib/folders';
import { dragState, moveInOrder, moveStep, type DropPosition } from '../lib/reorder';
import { reportError } from '../actions/runFlow';
import { useFolders } from '../stores/folders';
import { useGit } from '../stores/git';
import { useSettings } from '../stores/settings';
import { useUi } from '../stores/ui';
import { DRAG_MIME, FolderRow, type ProjectsView } from '../projects/FolderRow';
import { Tray } from '../projects/Tray';

function ViewToggle({ view, onChange }: { view: ProjectsView; onChange(v: ProjectsView): void }) {
  const t = en.projects;
  const opt = (v: ProjectsView, label: string, icon: 'grid' | 'list') => (
    <button
      type="button"
      aria-pressed={view === v}
      aria-label={label}
      title={label}
      onClick={() => view !== v && onChange(v)}
      className={`inline-flex h-8 w-9 items-center justify-center rounded-lg transition-colors ${
        view === v ? 'bg-hover text-fg shadow-[inset_0_0_0_1px_var(--dl-line)]' : 'text-muted hover:text-fg'
      }`}
    >
      <Icon name={icon} size={17} />
    </button>
  );
  return (
    <div role="group" aria-label={t.viewLabel} className="inline-flex items-center gap-0.5 rounded-xl border border-line bg-panel p-0.5">
      {opt('cards', t.viewCards, 'grid')}
      {opt('compact', t.viewCompact, 'list')}
    </div>
  );
}

const EMPTY_ORDER: readonly string[] = [];

export function ProjectsPage() {
  const t = en.projects;
  const folders = useFolders((s) => s.folders);
  const loaded = useFolders((s) => s.loaded);
  const scanning = useFolders((s) => s.scanning);
  const rescan = useFolders((s) => s.rescan);
  const settings = useSettings((s) => s.settings);
  const updateSettings = useSettings((s) => s.update);
  const selectedIds = useUi((s) => s.selectedIds);
  const searchTick = useUi((s) => s.searchFocusTick);

  const [filter, setFilter] = useState<FolderFilter>(emptyFilter);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [revealId, setRevealId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [drop, setDrop] = useState<{ id: string; pos: DropPosition } | null>(null);
  const [refocusId, setRefocusId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (searchTick > 0) {
      searchRef.current?.focus();
      searchRef.current?.select();
    }
  }, [searchTick]);

  const showUnrecognized = settings?.ui.showUnrecognized ?? false;
  const projectOrder = settings?.ui.projectOrder ?? EMPTY_ORDER;
  const view: ProjectsView = settings?.ui.projectsView ?? 'cards';
  const effective: FolderFilter = { ...filter, showUnrecognized };
  const shown = useMemo(() => visibleFolders(folders, effective, projectOrder), [folders, filter, showUnrecognized, projectOrder]);
  const selectedSet = new Set(selectedIds);
  const rovingId = shown.some((f) => f.id === focusId) ? focusId : (shown[0]?.id ?? null);

  const patch = (p: Partial<FolderFilter>) => setFilter((f) => ({ ...f, ...p }));

  // Branch badges: read for every folder when the list changes, the page opens, or the window gets focus
  // (a branch switched in a terminal or another app shows up on return).
  const folderIdsKey = folders.map((f) => f.id).join('\n');
  useEffect(() => {
    const ids = folderIdsKey ? folderIdsKey.split('\n') : [];
    void useGit.getState().loadBranches(ids);
    const onFocus = () => void useGit.getState().loadBranches(ids);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [folderIdsKey]);

  // After "Add Project": scroll to and focus the new row once it is in the list.
  useEffect(() => {
    if (!revealId) return;
    const el = document.querySelector<HTMLElement>(`[data-folder-id="${CSS.escape(revealId)}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center' });
    setFocusId(revealId);
    el.focus({ preventScroll: true });
    setRevealId(null);
  }, [revealId, shown]);

  // Optimistic: the store is updated first so the list does not flicker, then persisted.
  function saveOrder(order: string[]) {
    const cur = useSettings.getState().settings;
    if (cur) useSettings.setState({ settings: { ...cur, ui: { ...cur.ui, projectOrder: order } } });
    void useSettings.getState().update({ ui: { projectOrder: order } }).catch((err) => {
      if (cur) useSettings.setState({ settings: cur });
      reportError(err);
    });
  }

  const pinnedOf = (id: string) => shown.find((f) => f.id === id)?.pinned;

  function moveRow(id: string, dir: -1 | 1) {
    const next = moveStep(shown.map((f) => f.id), projectOrder, id, dir, (n) => pinnedOf(n) === pinnedOf(id));
    if (!next) return;
    saveOrder(next);
    setRefocusId(id);
  }

  // Keep keyboard focus on the moved row (the DOM node may be re-inserted).
  useEffect(() => {
    if (!refocusId) return;
    document.querySelector<HTMLElement>(`[data-folder-id="${CSS.escape(refocusId)}"]`)?.focus({ preventScroll: false });
    setFocusId(refocusId);
    setRefocusId(null);
  }, [refocusId, shown]);

  /** Row under the pointer plus before/after by pointer half, only for rows in the dragged row's group. */
  function dropTarget(e: React.DragEvent): { id: string; pos: DropPosition } | null {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-folder-row]');
    const id = row?.dataset.folderId;
    const dragged = dragState.get();
    if (!row || !id || dragged.length === 0 || dragged.includes(id)) return null;
    const group = pinnedOf(dragged[0]!);
    if (group === undefined || pinnedOf(id) !== group) return null;
    const r = row.getBoundingClientRect();
    return { id, pos: e.clientY < r.top + r.height / 2 ? 'before' : 'after' };
  }

  function onListDragOver(e: React.DragEvent) {
    if (!e.dataTransfer.types.includes(DRAG_MIME)) return;
    const t = dropTarget(e);
    if (!t) {
      setDrop(null);
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDrop((d) => (d && d.id === t.id && d.pos === t.pos ? d : t));
  }

  function onListDrop(e: React.DragEvent) {
    const t = dropTarget(e);
    setDrop(null);
    if (!t) return;
    e.preventDefault();
    const group = pinnedOf(t.id);
    const ids = dragState.get().filter((id) => pinnedOf(id) === group);
    dragState.clear();
    const next = moveInOrder(shown.map((f) => f.id), projectOrder, ids, t.id, t.pos);
    if (next) saveOrder(next);
  }

  function clearAll() {
    useUi.getState().askConfirm({
      title: t.clearAllConfirmTitle,
      body: t.clearAllConfirmBody,
      confirmLabel: t.clearAllConfirmAction,
      danger: true,
      onConfirm: async () => {
        try {
          await window.dl.folders.clearAll();
          // The projects folder was unset; refresh settings so the Settings page shows it empty.
          await updateSettings({ ui: { projectOrder: [] } });
          useSettings.setState({ settings: await window.dl.settings.get() });
          const ui = useUi.getState();
          ui.clearTray();
          ui.setSelectedIds([]);
          setFilter(emptyFilter);
          ui.toast('info', t.toast.cleared);
        } catch (err) {
          reportError(err);
        }
      },
    });
  }

  async function addProject() {
    setAdding(true);
    try {
      const added = await window.dl.folders.addManual();
      if (!added) return;
      useUi.getState().toast('info', t.toast.added(added.name));
      // Make sure active filters do not hide the new project.
      setFilter((f) => ({ ...f, query: '', showHidden: added.hidden ? true : f.showHidden }));
      if (!added.recognized && !showUnrecognized) await updateSettings({ ui: { showUnrecognized: true } });
      setRevealId(added.id);
    } catch (err) {
      reportError(err);
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-3 px-5 pb-3 pt-5">
        <div className="relative min-w-52 flex-1">
          <Icon name="search" size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
          <input
            ref={searchRef}
            type="search"
            aria-label={t.searchLabel}
            placeholder={t.searchPlaceholder}
            value={filter.query}
            onChange={(e) => patch({ query: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && filter.query) {
                e.preventDefault();
                patch({ query: '' });
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                document.querySelector<HTMLElement>('[data-folder-row][tabindex="0"]')?.focus();
              }
            }}
            className="h-11 w-full rounded-xl border border-line-strong bg-bg pl-10 pr-3 text-sm placeholder:text-muted"
          />
        </div>
        <IconButton label={scanning ? t.refreshing : t.refresh} disabled={scanning} onClick={() => void rescan().catch(reportError)} className="h-11! w-11! border border-line bg-panel">
          <Icon name="refresh" className={scanning ? 'dl-spin' : ''} />
        </IconButton>
        <Button variant="primary" disabled={adding} onClick={() => void addProject()} className="h-11 rounded-xl px-5 text-sm">
          <Icon name="plus" size={17} />
          {t.addProject}
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2 px-5 pb-3" role="group" aria-label={t.filters}>
        <Chip active={filter.favoritesOnly} onClick={() => patch({ favoritesOnly: !filter.favoritesOnly })}>
          {t.favoritesOnly}
        </Chip>
        <Chip active={filter.runningOnly} onClick={() => patch({ runningOnly: !filter.runningOnly })}>
          {t.runningOnly}
        </Chip>
        <Chip active={showUnrecognized} onClick={() => void updateSettings({ ui: { showUnrecognized: !showUnrecognized } }).catch(reportError)}>
          {t.showUnrecognized}
        </Chip>
        <Chip active={filter.showHidden} onClick={() => patch({ showHidden: !filter.showHidden })}>
          {t.showHidden}
        </Chip>
        <span className="ml-auto mr-1 text-xs text-muted" aria-live="polite">
          {t.count(shown.length, folders.length)}
        </span>
        <ViewToggle view={view} onChange={(v) => void updateSettings({ ui: { projectsView: v } }).catch(reportError)} />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-3">
        {shown.length === 0 ? (
          <p className="p-8 text-center text-muted">{!loaded ? en.common.loading : folders.length === 0 ? t.empty : t.noMatches}</p>
        ) : (
          <div
            role="list"
            aria-label={t.list}
            className="@container flex flex-col border-t border-line"
            onDragOver={onListDragOver}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null);
            }}
            onDrop={onListDrop}
            onDragEnd={() => {
              setDrop(null);
              dragState.clear();
            }}
          >
            {shown.map((f) => (
              <FolderRow key={f.id} folder={f} view={view} selected={selectedSet.has(f.id)} tabIndex={f.id === rovingId ? 0 : -1} onFocusRow={setFocusId} dropPos={drop?.id === f.id ? drop.pos : null} onMove={moveRow} />
            ))}
          </div>
        )}
        {folders.length > 0 && (
          <div className="flex justify-end pt-4">
            <Button variant="ghost" onClick={clearAll} className="text-xs text-muted hover:text-danger">
              <Icon name="trash" size={14} />
              {t.clearAll}
            </Button>
          </div>
        )}
      </div>

      <Tray />
    </div>
  );
}
