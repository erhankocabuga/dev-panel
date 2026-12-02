import { useState } from 'react';
import { en } from '../i18n/en';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { reportError } from '../actions/runFlow';
import { useEditors } from '../stores/editors';

const inputCls = 'h-9 w-full rounded-lg border border-line-strong bg-bg px-2.5 text-[13px]';

/** `/Applications/Notepad++.app` → `Notepad++`, `C:\Tools\notepad++.exe` → `notepad++`. */
export function nameFromPath(path: string): string {
  const base = path.trim().replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

function message(err: unknown): string {
  const m = (err as { message?: unknown } | null)?.message;
  return typeof m === 'string' && m ? m : en.errors.INTERNAL;
}

/** Modal to add a user-chosen editor by path (Settings › Editors). */
export function AddEditorDialog({ onClose }: { onClose(): void }) {
  const t = en.settings.editors.addDialog;
  const [path, setPath] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function changePath(value: string) {
    setPath(value);
    setError(null);
  }

  async function browse() {
    try {
      const picked = await window.dl.editors.pickExecutable();
      if (!picked) return;
      changePath(picked);
      if (!name.trim()) setName(nameFromPath(picked));
    } catch (err) {
      reportError(err);
    }
  }

  async function submit() {
    if (!path.trim()) {
      setError(t.pathRequired);
      return;
    }
    setBusy(true);
    try {
      const trimmed = name.trim();
      await useEditors.getState().addCustom(path.trim(), trimmed || undefined);
      onClose();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={t.title}
      onClose={onClose}
      width="max-w-md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {en.common.cancel}
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => void submit()}>
            {t.submit}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="flex flex-col gap-1">
          <label htmlFor="add-editor-path" className="text-xs text-muted">
            {t.path}
          </label>
          <div className="flex gap-2">
            <input
              id="add-editor-path"
              data-autofocus
              className={`${inputCls} font-mono`}
              value={path}
              placeholder={t.pathPlaceholder}
              onChange={(e) => changePath(e.target.value)}
              aria-invalid={error !== null}
              aria-describedby={error ? 'add-editor-error' : undefined}
              maxLength={4096}
              spellCheck={false}
              autoComplete="off"
            />
            <Button onClick={() => void browse()}>{t.browse}</Button>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="add-editor-name" className="text-xs text-muted">
            {t.name} <span className="opacity-70">({t.nameHint})</span>
          </label>
          <input
            id="add-editor-name"
            className={inputCls}
            value={name}
            placeholder={t.namePlaceholder}
            onChange={(e) => setName(e.target.value)}
            maxLength={100}
            spellCheck={false}
          />
        </div>
        {error && (
          <p id="add-editor-error" role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}
        <button type="submit" className="hidden" tabIndex={-1} aria-hidden="true" />
      </form>
    </Dialog>
  );
}
