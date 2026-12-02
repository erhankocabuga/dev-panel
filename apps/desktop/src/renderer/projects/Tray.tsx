import { useState } from 'react';
import { en } from '../i18n/en';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { reportError, runAll } from '../actions/runFlow';
import { useFolders } from '../stores/folders';
import { useEditors } from '../stores/editors';
import { editorUnavailable } from '../lib/editors';
import { vscodeLogo } from '../theme/logos';
import { LogoImg } from '../components/RuntimeBadge';
import { useUi } from '../stores/ui';
import { DRAG_MIME } from './FolderRow';

/** Bottom project tray: run every project in it at once, or open them together in VS Code when it is installed. Not persisted. */
export function Tray() {
  const t = en.tray;
  const tray = useUi((s) => s.tray);
  const selectedIds = useUi((s) => s.selectedIds);
  const folders = useFolders((s) => s.folders);
  const editorsState = useEditors((s) => s.state);
  const [over, setOver] = useState(false);
  const [running, setRunning] = useState(false);
  // VS Code parts appear only once the editor list is known and has VS Code.
  const hasVscode = editorsState !== null && !editorUnavailable(editorsState, 'vscode');
  const names = new Map(folders.map((f) => [f.id, f.name]));

  async function open() {
    try {
      await window.dl.editors.open('vscode', tray);
      useUi.getState().clearTray();
    } catch (err) {
      reportError(err);
    }
  }

  async function runEverything() {
    setRunning(true);
    try {
      await runAll(tray);
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="px-5 pb-5">
      <section
        aria-label={t.label}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(DRAG_MIME)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            setOver(true);
          }
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          setOver(false);
          const raw = e.dataTransfer.getData(DRAG_MIME);
          if (!raw) return;
          e.preventDefault();
          try {
            const ids = JSON.parse(raw) as unknown;
            if (Array.isArray(ids)) useUi.getState().addToTray(ids.filter((i): i is string => typeof i === 'string'));
          } catch {
            /* ignore malformed drag payload */
          }
        }}
        className={`flex min-h-[56px] items-center gap-3 rounded-xl border border-dashed px-4 py-2.5 transition-colors ${
          over ? 'border-accent bg-accent/10' : tray.length > 0 ? 'border-muted/50 bg-card' : 'border-line'
        }`}
      >
        {hasVscode && vscodeLogo && (
          <span aria-hidden="true" className="shrink-0">
            <LogoImg logo={vscodeLogo} size={22} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {tray.length === 0 ? (
              <span className="text-[13px] text-muted">{hasVscode ? t.hintVscode : t.hint}</span>
            ) : (
              <span className="mr-1 text-xs font-medium">{t.title}</span>
            )}
            {tray.map((id) => (
              <span key={id} className="inline-flex items-center gap-1 rounded-full border border-line bg-panel2 py-0.5 pl-2.5 pr-1 text-xs">
                {names.get(id) ?? id}
                <button
                  type="button"
                  aria-label={t.removeChip(names.get(id) ?? id)}
                  onClick={() => useUi.getState().removeFromTray(id)}
                  className="rounded-full p-0.5 text-muted hover:text-fg"
                >
                  <Icon name="close" size={12} />
                </button>
              </span>
            ))}
          </div>
        </div>
        {selectedIds.length > 0 && <Button onClick={() => useUi.getState().addToTray(selectedIds)}>{t.addSelected(selectedIds.length)}</Button>}
        {tray.length > 0 && (
          <Button variant="ghost" onClick={() => useUi.getState().clearTray()}>
            {t.clear}
          </Button>
        )}
        {(tray.length > 0 || selectedIds.length > 0) && (
          <Button aria-label={t.runAllLabel} title={t.runAllLabel} disabled={tray.length === 0 || running} onClick={() => void runEverything()}>
            <Icon name={running ? 'spinner' : 'play'} size={13} className={running ? 'animate-spin' : ''} />
            {t.runAll}
          </Button>
        )}
        {hasVscode && (tray.length > 0 || selectedIds.length > 0) && (
          <Button variant="primary" aria-label={t.openLabel} disabled={tray.length === 0} onClick={() => void open()}>
            {t.open}
          </Button>
        )}
      </section>
    </div>
  );
}
