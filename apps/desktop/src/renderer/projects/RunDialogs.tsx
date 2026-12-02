import { useState } from 'react';
import type { LaunchPreview } from '@devpanel/shared';
import { en } from '../i18n/en';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { approveRun, runFolder } from '../actions/runFlow';
import { useFolders } from '../stores/folders';
import { useUi, type ApprovalState, type ChoiceState } from '../stores/ui';

export function ChoiceDialog({ state }: { state: ChoiceState }) {
  const t = en.run;
  const folder = useFolders((s) => s.folders.find((f) => f.id === state.folderId));
  const close = () => useUi.getState().openChoice(null);
  const first = state.candidates.find((c) => c.availableOnThisPlatform);
  const [selected, setSelected] = useState<string | null>(state.candidates.find((c) => c.isDefault)?.id ?? first?.id ?? null);
  const [makeDefault, setMakeDefault] = useState(false);

  const go = () => {
    if (!selected) return;
    close();
    void runFolder({ folderId: state.folderId, profileId: selected, makeDefault });
  };

  return (
    <Dialog
      title={t.choiceTitle(folder?.name ?? '')}
      onClose={close}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {en.common.cancel}
          </Button>
          <Button variant="primary" disabled={!selected} onClick={go}>
            {t.runSelected}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-muted">{t.choiceIntro}</p>
      <div role="radiogroup" aria-label={t.choiceTitle(folder?.name ?? '')} className="flex flex-col gap-1.5">
        {state.candidates.map((c, i) => (
          <label
            key={c.id}
            className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 ${selected === c.id ? 'border-accent bg-accent/10' : 'border-line hover:border-muted'} ${c.availableOnThisPlatform ? '' : 'opacity-50'}`}
          >
            <input
              type="radio"
              name="profile"
              className="mt-1"
              checked={selected === c.id}
              disabled={!c.availableOnThisPlatform}
              onChange={() => setSelected(c.id)}
              data-autofocus={i === 0 ? true : undefined}
            />
            <span className="min-w-0">
              <span className="block font-medium">{c.name}</span>
              <span className="block truncate font-mono text-xs text-muted">{c.commandPreview}</span>
              <span className="block text-xs text-muted">{en.drawer.confidence(c.confidence)}</span>
            </span>
          </label>
        ))}
      </div>
      <label className="mt-3 flex items-center gap-2">
        <input type="checkbox" checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)} />
        {t.makeDefault}
      </label>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mb-3">
      <div className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">{label}</div>
      {children}
    </div>
  );
}

const mono = 'whitespace-pre-wrap break-all rounded-lg border border-line bg-bg px-2.5 py-1.5 font-mono text-xs';

/** Before/after view for a value that changed since the last approval. */
export function DiffBlock({ label, before, after }: { label: string; before: string | null; after: string | null }) {
  const t = en.run;
  if (before === after) {
    return (
      <Field label={label}>
        <pre className={mono}>{after ?? '—'}</pre>
        <span className="text-xs text-muted">{t.unchanged}</span>
      </Field>
    );
  }
  return (
    <Field label={label}>
      <div data-testid="diff" className="grid gap-1.5">
        <div>
          <div className="mb-0.5 text-xs text-danger">{t.before}</div>
          <pre className={`${mono} border-danger/50 bg-danger/10`}>{before ?? '—'}</pre>
        </div>
        <div>
          <div className="mb-0.5 text-xs text-ok">{t.after}</div>
          <pre className={`${mono} border-ok/50 bg-ok/10`}>{after ?? '—'}</pre>
        </div>
      </div>
    </Field>
  );
}

export function ApprovalBody({ preview }: { preview: LaunchPreview }) {
  const t = en.run;
  const changed = preview.reason === 'changed';
  const envEntries = Object.entries(preview.env);
  return (
    <>
      <p className="mb-3 text-muted">{changed ? t.approvalIntroChanged : t.approvalIntroFirst}</p>
      {changed ? (
        <>
          <DiffBlock label={t.changedCommand} before={preview.previousCommand} after={preview.commandLine} />
          {(preview.previousDetail !== null || preview.provenance?.detail !== undefined) && (
            <DiffBlock label={t.changedDetail} before={preview.previousDetail} after={preview.provenance?.detail ?? null} />
          )}
        </>
      ) : (
        <Field label={t.command}>
          <pre className={mono}>{preview.commandLine}</pre>
        </Field>
      )}
      <Field label={t.cwd}>
        <pre className={mono}>{preview.cwd}</pre>
      </Field>
      <Field label={t.env}>
        {envEntries.length === 0 ? (
          <span className="text-xs text-muted">{t.noEnv}</span>
        ) : (
          <pre className={mono}>{envEntries.map(([k, v]) => `${k}=${v}`).join('\n')}</pre>
        )}
      </Field>
      <Field label={t.source}>
        <div className="text-[13px]">
          {preview.profileName} <span className="text-muted">({t.sourceKind[preview.source]})</span>
        </div>
        {preview.provenance && (
          <div className="text-xs text-muted">
            {t.provenance}: <span className="font-mono">{preview.provenance.file}</span>
          </div>
        )}
      </Field>
      {!changed && preview.provenance?.detail !== undefined && (
        <Field label={t.detail}>
          <pre className={mono}>{preview.provenance.detail}</pre>
        </Field>
      )}
    </>
  );
}

export function ApprovalDialog({ state }: { state: ApprovalState }) {
  const t = en.run;
  const { preview, token } = state;
  const close = () => useUi.getState().openApproval(null);
  return (
    <Dialog
      title={preview.reason === 'changed' ? t.approvalTitleChanged : t.approvalTitleFirst}
      onClose={close}
      width="max-w-2xl"
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {en.common.cancel}
          </Button>
          <Button onClick={() => void approveRun(preview.folderId, { approvalToken: token, remember: false })}>{t.runOnce}</Button>
          <Button variant="primary" onClick={() => void approveRun(preview.folderId, { approvalToken: token, remember: true })}>
            {t.runRemember}
          </Button>
        </>
      }
    >
      <ApprovalBody preview={preview} />
    </Dialog>
  );
}
