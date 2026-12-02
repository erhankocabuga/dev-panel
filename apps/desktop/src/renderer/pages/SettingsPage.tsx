import { useEffect, useState, type ReactNode } from 'react';
import type { EditorView, Settings, SettingsPatch } from '@devpanel/shared';
import { en } from '../i18n/en';
import { Button } from '../components/Button';
import { reportError } from '../actions/runFlow';
import { platform } from '../lib/platform';
import { Icon } from '../components/Icon';
import { EditorIcon } from '../components/EditorIcon';
import { Tag } from '../components/RuntimeBadge';
import { useEditors } from '../stores/editors';
import { useSettings } from '../stores/settings';
import { useUi } from '../stores/ui';
import { AddEditorDialog } from '../components/AddEditorDialog';

const inputCls = 'h-9 w-full rounded-lg border border-line-strong bg-bg px-2.5 text-[13px]';

function Row({ label, hint, htmlFor, children }: { label: string; hint?: ReactNode; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 border-b border-line py-3.5 last:border-b-0 md:grid-cols-[260px_1fr] md:gap-4">
      <div>
        <label htmlFor={htmlFor} className="text-[13px] font-medium">
          {label}
        </label>
        {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="mb-6">
      <div className="mb-2 flex items-center justify-between gap-3 px-1">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</h3>
        {action}
      </div>
      <div className="rounded-xl border border-line bg-card px-4">{children}</div>
    </section>
  );
}

/** Text input committed on blur / Enter. */
function CommitInput({ id, value, placeholder, onCommit, mono = true }: { id: string; value: string; placeholder?: string; onCommit(v: string): void; mono?: boolean }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => draft !== value && onCommit(draft);
  return (
    <input
      id={id}
      className={`${inputCls} ${mono ? 'font-mono' : ''}`}
      value={draft}
      placeholder={placeholder}
      spellCheck={false}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
    />
  );
}

function Toggle({ id, checked, onChange, label, disabled }: { id: string; checked: boolean; onChange(v: boolean): void; label: string; disabled?: boolean }) {
  return (
    <label htmlFor={id} className="flex items-center gap-2">
      <input id={id} type="checkbox" className="h-4 w-4 accent-accent" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function EditorRow({ editor, missing = false }: { editor: EditorView; missing?: boolean }) {
  const t = en.settings.editors;
  const update = useEditors((s) => s.update);
  const removeCustom = useEditors((s) => s.removeCustom);
  const askRemove = () =>
    useUi.getState().askConfirm({
      title: t.confirmRemove(editor.name),
      body: t.confirmRemoveBody,
      confirmLabel: t.remove,
      danger: true,
      onConfirm: () => removeCustom(editor.id).catch(reportError),
    });
  return (
    <div className={`flex items-center gap-4 border-b border-line py-3 last:border-b-0 ${missing ? 'opacity-60' : ''}`}>
      <EditorIcon id={editor.id} name={editor.name} size={22} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-[13px] font-medium">
          {editor.name}
          {editor.custom && <Tag>{t.customBadge}</Tag>}
          {missing && <Tag>{t.notFound}</Tag>}
        </div>
        <div className="truncate font-mono text-xs text-muted" title={editor.path ?? undefined}>
          {editor.path}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-3 text-[13px]">
        {!missing && (
          <Toggle id={`ed-${editor.id}-list`} checked={editor.showInList} onChange={(v) => void update(editor.id, { showInList: v }).catch(reportError)} label={t.showInProjects} />
        )}
        {editor.custom && (
          <Button variant="ghost" aria-label={t.removeAria(editor.name)} onClick={askRemove}>
            {t.remove}
          </Button>
        )}
      </div>
    </div>
  );
}

function EditorsSection() {
  const t = en.settings.editors;
  const state = useEditors((s) => s.state);
  const scanning = useEditors((s) => s.scanning);
  const rescan = useEditors((s) => s.rescan);
  const missing = state?.missingCustom ?? [];
  const [adding, setAdding] = useState(false);
  return (
    <Section
      title={en.settings.sections.ide}
      action={
        <div className="flex items-center gap-1">
          <Button variant="ghost" disabled={scanning} title={t.rescanHint} onClick={() => void rescan().catch(reportError)}>
            <Icon name="refresh" className={scanning ? 'dl-spin' : ''} />
            {t.rescan}
          </Button>
          <Button variant="ghost" disabled={!state} onClick={() => setAdding(true)}>
            <Icon name="plus" size={14} />
            {t.add}
          </Button>
        </div>
      }
    >
      {adding && <AddEditorDialog onClose={() => setAdding(false)} />}
      {!state || (state.editors.length === 0 && missing.length === 0) ? (
        <p className="py-4 text-[13px] text-muted">{state ? t.empty : en.common.loading}</p>
      ) : (
        <>
          {state.editors.map((e) => (
            <EditorRow key={e.id} editor={e} />
          ))}
          {missing.map((e) => (
            <EditorRow key={e.id} editor={e} missing />
          ))}
        </>
      )}
    </Section>
  );
}

export function SettingsPage() {
  const t = en.settings;
  const settings = useSettings((s) => s.settings);
  const update = useSettings((s) => s.update);
  const plat = platform();
  const version = window.dl.app.version;

  if (!settings) return <p className="p-6 text-muted">{en.common.loading}</p>;

  const save = (patch: SettingsPatch) => void update(patch).catch(reportError);
  const s: Settings = settings;

  async function chooseRoot() {
    try {
      const dir = await window.dl.settings.pickDirectory();
      if (dir) await update({ roots: [dir, ...s.roots.slice(1)] });
    } catch (err) {
      reportError(err);
    }
  }

  return (
    <div className="h-full overflow-y-auto px-6 py-5">
      <h2 className="mb-5 text-xl font-semibold tracking-tight">{t.title}</h2>
      <div className="max-w-3xl">
        <Section title={t.sections.appearance}>
          <Row label={t.theme} htmlFor="set-theme">
            <select id="set-theme" className={inputCls} value={s.ui.theme} onChange={(e) => save({ ui: { theme: e.target.value as Settings['ui']['theme'] } })}>
              {(['system', 'light', 'dark'] as const).map((k) => (
                <option key={k} value={k}>
                  {t.themeOptions[k]}
                </option>
              ))}
            </select>
          </Row>
        </Section>

        <Section title={t.sections.projects}>
          <Row label={t.root} hint={t.rootHint} htmlFor="set-root">
            <div className="flex gap-2">
              <CommitInput id="set-root" value={s.roots[0] ?? ''} onCommit={(v) => save({ roots: [v.trim(), ...s.roots.slice(1)].filter(Boolean) })} />
              <Button onClick={() => void chooseRoot()}>{en.common.choose}</Button>
            </div>
          </Row>
          <Row label={t.depth} hint={t.depthHint} htmlFor="set-depth">
            <select id="set-depth" className={inputCls} value={s.scan.maxDepth} onChange={(e) => save({ scan: { maxDepth: Number(e.target.value) } })}>
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {t.depthOption(n)}
                </option>
              ))}
            </select>
          </Row>
          <Row label={t.extraIgnores} hint={t.extraIgnoresHint} htmlFor="set-ignores">
            <CommitInput
              id="set-ignores"
              value={s.scan.extraIgnores.join(', ')}
              placeholder="dist, .cache"
              onCommit={(v) =>
                save({ scan: { extraIgnores: v.split(/[\n,]/).map((x) => x.trim()).filter(Boolean) } })
              }
            />
          </Row>
        </Section>

        <EditorsSection />

        <Section title={t.sections.terminal}>
          <Row label={t.shell} hint={plat === 'darwin' ? t.shellAutoMac : undefined} htmlFor="set-shell">
            {plat === 'darwin' ? (
              <CommitInput id="set-shell" value={s.shell.darwin ?? ''} placeholder={t.shellPathPlaceholder} onCommit={(v) => save({ shell: { darwin: v.trim() || null } })} />
            ) : (
              <select
                id="set-shell"
                className={inputCls}
                value={s.shell.win32 ?? 'auto'}
                onChange={(e) => save({ shell: { win32: e.target.value === 'auto' ? null : e.target.value } })}
              >
                {(['auto', 'pwsh', 'powershell', 'cmd', 'gitbash'] as const).map((k) => (
                  <option key={k} value={k}>
                    {t.shellOptions[k]}
                  </option>
                ))}
              </select>
            )}
          </Row>
          <Row label={t.onQuit} htmlFor="set-onquit">
            <select id="set-onquit" className={inputCls} value={s.sessions.onQuit} onChange={(e) => save({ sessions: { onQuit: e.target.value as Settings['sessions']['onQuit'] } })}>
              {(['keepRunning', 'stopAll', 'ask'] as const).map((k) => (
                <option key={k} value={k}>
                  {t.onQuitOptions[k]}
                </option>
              ))}
            </select>
          </Row>
          <Row label={t.cliOpenIn} hint={t.cliOpenInHint} htmlFor="set-cli-open-in">
            <select id="set-cli-open-in" className={inputCls} value={s.ui.cliOpenIn} onChange={(e) => save({ ui: { cliOpenIn: e.target.value as Settings['ui']['cliOpenIn'] } })}>
              {(['ask', 'app', 'external'] as const).map((k) => (
                <option key={k} value={k}>
                  {t.cliOpenInOptions[k]}
                </option>
              ))}
            </select>
          </Row>
          <Row label={t.persistOutput} hint={t.persistOutputHint}>
            <Toggle id="set-persist" checked={s.sessions.persistOutput} onChange={(v) => save({ sessions: { persistOutput: v } })} label={t.persistOutput} />
          </Row>
          <Row label={t.sessionLogs} hint={t.sessionLogsHint}>
            <Button onClick={() => void window.dl.settings.openSessionLogsFolder().catch(reportError)}>{t.openFolder}</Button>
          </Row>
          <Row label={t.retention} htmlFor="set-retention">
            <input
              id="set-retention"
              type="number"
              min={1}
              max={90}
              className={`${inputCls} w-28`}
              defaultValue={s.sessions.historyRetentionDays}
              key={s.sessions.historyRetentionDays}
              onBlur={(e) => {
                const n = Math.min(90, Math.max(1, Math.round(Number(e.target.value)) || s.sessions.historyRetentionDays));
                e.target.value = String(n);
                if (n !== s.sessions.historyRetentionDays) save({ sessions: { historyRetentionDays: n } });
              }}
            />
          </Row>
        </Section>

        <Section title={t.sections.trust}>
          <Row label={t.reapprove} hint={t.reapproveHint}>
            <Toggle id="set-reapprove" checked={s.trust.reapproveAutoOnChange} onChange={(v) => save({ trust: { reapproveAutoOnChange: v } })} label={t.reapprove} />
          </Row>
        </Section>

        <Section title={t.sections.about}>
          <Row label={t.version}>
            <span className="font-mono text-xs">
              {version} ({plat})
            </span>
          </Row>
        </Section>
      </div>
    </div>
  );
}
