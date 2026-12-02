import { useState } from 'react';
import { en } from '../i18n/en';
import { launchCli, reportError } from '../actions/runFlow';
import { useFolders } from '../stores/folders';
import { useSettings } from '../stores/settings';
import { useUi, type CliPromptState } from '../stores/ui';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { Icon, type IconName } from './Icon';

/** Asks whether "Open with … CLI" runs in a Dev Panel tab or in the system terminal app. */
export function CliPlaceDialog({ state }: { state: CliPromptState }) {
  const t = en.cliPlace;
  const project = useFolders((s) => s.folders.find((f) => f.id === state.folderId)?.name ?? '');
  const [remember, setRemember] = useState(false);
  const close = () => useUi.getState().askCliPlace(null);

  function pick(where: 'app' | 'external') {
    close();
    if (remember) void useSettings.getState().update({ ui: { cliOpenIn: where } }).catch(reportError);
    void launchCli(state.folderId, state.cli, where);
  }

  const option = (where: 'app' | 'external', icon: IconName, label: string, hint: string, autofocus = false) => (
    <button
      type="button"
      data-autofocus={autofocus || undefined}
      onClick={() => pick(where)}
      className="flex w-full items-center gap-3 rounded-xl border border-line bg-panel p-3 text-left transition-colors hover:border-accent hover:bg-hover"
    >
      <span aria-hidden="true" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-panel2 text-accent-text">
        <Icon name={icon} size={18} />
      </span>
      <span className="min-w-0">
        <span className="block text-[13px] font-medium">{label}</span>
        <span className="block text-xs text-muted">{hint}</span>
      </span>
    </button>
  );

  return (
    <Dialog
      title={t.title(state.cli.name)}
      onClose={close}
      width="max-w-md"
      footer={
        <Button variant="ghost" onClick={close}>
          {en.common.cancel}
        </Button>
      }
    >
      <p className="mb-3 text-muted">{t.body(project)}</p>
      <div className="flex flex-col gap-2">
        {option('app', 'terminal', t.app, t.appHint, true)}
        {option('external', 'external', t.external, t.externalHint)}
      </div>
      <label className="mt-4 flex items-center gap-2 text-xs text-muted">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
        {t.remember}
      </label>
    </Dialog>
  );
}
