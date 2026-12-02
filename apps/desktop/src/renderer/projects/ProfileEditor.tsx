import { useState } from 'react';
import { ProfileKind, type UserProfileDraft } from '@devpanel/shared';
import { en } from '../i18n/en';
import { Button, IconButton } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import { reportError, runFolder } from '../actions/runFlow';
import { useUi, type ProfileEditorState } from '../stores/ui';

interface EnvRow {
  key: string;
  value: string;
}

const inputCls = 'h-9 w-full rounded-lg border border-line-strong bg-bg px-2.5 text-[13px]';

export function ProfileEditor({ state }: { state: ProfileEditorState }) {
  const t = en.profileEditor;
  const close = () => useUi.getState().openProfileEditor(null);
  const base = state.editing ?? state.customising;
  const [name, setName] = useState(state.customising ? `${state.customising.name} (custom)` : (state.editing?.name ?? ''));
  const [kind, setKind] = useState<UserProfileDraft['kind']>(base?.kind ?? 'custom');
  const [commandLine, setCommandLine] = useState(base?.commandPreview ?? '');
  const [cwd, setCwd] = useState(base ? base.cwd : '.');
  const [env, setEnv] = useState<EnvRow[]>((base?.envKeys ?? []).map((key) => ({ key, value: '' })));
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);

  const invalid = name.trim() === '' || commandLine.trim() === '';
  const title = state.customising ? t.titleCustomise(state.customising.name) : state.editing ? t.titleEdit : t.titleNew;

  async function save() {
    setTouched(true);
    if (invalid) return;
    setSaving(true);
    try {
      const draft: UserProfileDraft = {
        ...(state.editing ? { id: state.editing.id } : {}),
        name: name.trim(),
        kind,
        commandLine: commandLine.trim(),
        cwd: cwd.trim() || '.',
        env: Object.fromEntries(env.filter((r) => r.key.trim() !== '').map((r) => [r.key.trim(), r.value])),
        overrides: state.customising ? state.customising.id : (state.editing?.overrides ?? null),
      };
      const saved = await window.dl.profiles.saveUserProfile(state.folderId, draft);
      close();
      if (state.thenRun) void runFolder({ folderId: state.folderId, profileId: saved.id });
    } catch (err) {
      reportError(err);
    } finally {
      setSaving(false);
    }
  }

  const setRow = (i: number, p: Partial<EnvRow>) => setEnv((rows) => rows.map((r, j) => (j === i ? { ...r, ...p } : r)));

  return (
    <Dialog
      title={title}
      onClose={close}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {en.common.cancel}
          </Button>
          <Button variant="primary" disabled={saving} onClick={() => void save()}>
            {state.thenRun ? t.saveAndRun : t.save}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {state.thenRun && <p className="text-muted">{t.needsProfileIntro}</p>}
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">{t.name}</span>
          <input data-autofocus className={inputCls} value={name} onChange={(e) => setName(e.target.value)} aria-invalid={touched && name.trim() === ''} maxLength={100} />
          {touched && name.trim() === '' && <span className="text-xs text-danger">{t.required}</span>}
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">{t.kind}</span>
          <select className={inputCls} value={kind} onChange={(e) => setKind(e.target.value as UserProfileDraft['kind'])}>
            {ProfileKind.options.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">{t.commandLine}</span>
          <input
            className={`${inputCls} font-mono`}
            value={commandLine}
            onChange={(e) => setCommandLine(e.target.value)}
            aria-invalid={touched && commandLine.trim() === ''}
            spellCheck={false}
            autoComplete="off"
          />
          <span className="text-xs text-muted">{t.commandHint}</span>
          {touched && commandLine.trim() === '' && <span className="text-xs text-danger">{t.required}</span>}
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">{t.cwd}</span>
          <input className={`${inputCls} font-mono`} value={cwd} onChange={(e) => setCwd(e.target.value)} spellCheck={false} />
        </label>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-xs text-muted">{t.env}</legend>
          {env.map((row, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <input aria-label={t.envKey} placeholder={t.envKey} className={`${inputCls} font-mono`} value={row.key} onChange={(e) => setRow(i, { key: e.target.value })} spellCheck={false} />
              <input aria-label={t.envValue} placeholder={t.envValue} className={`${inputCls} font-mono`} value={row.value} onChange={(e) => setRow(i, { value: e.target.value })} spellCheck={false} />
              <IconButton label={t.removeEnv} onClick={() => setEnv((rows) => rows.filter((_, j) => j !== i))}>
                <Icon name="close" />
              </IconButton>
            </div>
          ))}
          <div>
            <Button variant="ghost" onClick={() => setEnv((rows) => [...rows, { key: '', value: '' }])}>
              <Icon name="plus" size={14} />
              {t.addEnv}
            </Button>
          </div>
        </fieldset>
        <button type="submit" className="hidden" tabIndex={-1} aria-hidden="true" />
      </form>
    </Dialog>
  );
}
