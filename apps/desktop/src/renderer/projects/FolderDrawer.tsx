import type { FolderView, ResolvedProfile } from '@devpanel/shared';
import { en } from '../i18n/en';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { RuntimeBadge, Tag } from '../components/RuntimeBadge';
import { isLive } from '../lib/sessions';
import { useProfiles } from '../lib/useProfiles';
import { reportError } from '../actions/runFlow';
import { useFolders } from '../stores/folders';
import { useSessions } from '../stores/sessions';
import { useUi } from '../stores/ui';

const trustColor = { trusted: 'text-ok', needsApproval: 'text-warn', changed: 'text-danger' } as const;
const sourceColor = { user: 'bg-accent/15 text-accent-text', file: 'bg-warn/15 text-warn', auto: 'bg-panel2 text-muted' } as const;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-5">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{title}</h3>
      {children}
    </section>
  );
}

function ProfileCard({ folder, profile, reload }: { folder: FolderView; profile: ResolvedProfile; reload(): void }) {
  const t = en.drawer;
  const ui = useUi.getState();
  const wrap = (fn: () => Promise<unknown>) => () =>
    void fn()
      .then(reload)
      .catch(reportError);
  const isDefault = folder.defaultProfileId === profile.id || profile.isDefault;

  return (
    <li className="rounded-xl border border-line bg-card p-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-medium">{profile.name}</span>
        <span className={`rounded px-1.5 py-px text-[11px] ${sourceColor[profile.source]}`}>{t.source[profile.source]}</span>
        <Tag>{profile.kind}</Tag>
        {isDefault && <span className="rounded bg-ok/15 px-1.5 py-px text-[11px] text-ok">{t.isDefault}</span>}
        <span className={`ml-auto text-xs ${trustColor[profile.trust]}`}>{t.trust[profile.trust]}</span>
      </div>
      <div className="mt-1 break-all font-mono text-xs text-muted">{profile.commandPreview}</div>
      <div className="mt-0.5 text-xs text-muted">
        {t.cwd}: <span className="font-mono">{profile.cwd}</span>
        {profile.envKeys.length > 0 && (
          <>
            {' · '}
            {t.env}: <span className="font-mono">{profile.envKeys.join(', ')}</span>
          </>
        )}
      </div>
      {profile.provenance && <div className="text-xs text-muted">{t.provenance(profile.provenance.file)}</div>}
      {profile.overrides && <div className="text-xs text-muted">{t.overrides(profile.overrides)}</div>}
      {!profile.availableOnThisPlatform && <div className="text-xs text-warn">{t.unavailable}</div>}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {!isDefault && (
          <Button onClick={wrap(() => window.dl.profiles.setDefault(folder.id, profile.id))} aria-label={`${t.setDefault}: ${profile.name}`}>
            {t.setDefault}
          </Button>
        )}
        {profile.source === 'user' ? (
          <>
            <Button onClick={() => ui.openProfileEditor({ folderId: folder.id, editing: profile, customising: null, thenRun: false })} aria-label={`${t.edit}: ${profile.name}`}>
              {t.edit}
            </Button>
            <Button
              variant="ghost"
              aria-label={`${t.delete}: ${profile.name}`}
              onClick={() =>
                ui.askConfirm({
                  title: t.confirmDelete(profile.name),
                  body: t.confirmDeleteBody,
                  confirmLabel: t.delete,
                  danger: true,
                  onConfirm: wrap(() => window.dl.profiles.deleteUserProfile(folder.id, profile.id)),
                })
              }
            >
              {t.delete}
            </Button>
          </>
        ) : (
          <Button onClick={() => ui.openProfileEditor({ folderId: folder.id, editing: null, customising: profile, thenRun: false })} aria-label={`${t.customise}: ${profile.name}`}>
            {t.customise}
          </Button>
        )}
      </div>
    </li>
  );
}

export function FolderDrawer({ folderId }: { folderId: string }) {
  const t = en.drawer;
  const folder = useFolders((s) => s.folders.find((f) => f.id === folderId));
  const sessions = useSessions((s) => s.sessions);
  const close = () => useUi.getState().selectFolder(null);
  const [profiles, reload] = useProfiles(folder ?? { id: folderId, profileCount: 0, defaultProfileId: null });

  if (!folder) return null;
  const own = sessions.filter((s) => s.folderId === folder.id);

  return (
    <Dialog title={folder.name} variant="drawer" onClose={close}>
      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        {folder.primary && <RuntimeBadge runtime={folder.primary.runtime} />}
        {folder.primary?.frameworks.map((f) => <Tag key={f}>{f}</Tag>)}
      </div>

      <Section title={t.path}>
        <div className="break-all font-mono text-xs">{folder.path}</div>
      </Section>

      {folder.warnings.length > 0 && (
        <Section title={t.warnings}>
          <ul className="flex flex-col gap-1">
            {folder.warnings.map((w, i) => (
              <li key={i} role="alert" className="rounded-md border border-warn/50 bg-warn/10 px-2.5 py-1.5 text-xs">
                {w}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title={t.detections}>
        {folder.detections.length === 0 ? (
          <p className="text-muted">{t.noDetections}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {folder.detections.map((d) => (
              <li key={d.adapterId} className="rounded-xl border border-line bg-card p-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <RuntimeBadge runtime={d.runtime} />
                  {d.frameworks.map((f) => <Tag key={f}>{f}</Tag>)}
                  <span className="ml-auto text-xs text-muted">{t.confidence(d.confidence)}</span>
                </div>
                <ul className="mt-1.5 list-disc pl-5 text-xs text-muted">
                  {d.evidence.map((e, i) => (
                    <li key={i}>
                      <span className="font-mono text-fg">{e.file}</span> — {e.note}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title={t.profiles}>
        {profiles === null ? (
          <p className="text-muted">{en.common.loading}</p>
        ) : profiles.length === 0 ? (
          <p className="text-muted">{t.noProfiles}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {profiles.map((p) => (
              <ProfileCard key={p.id} folder={folder} profile={p} reload={reload} />
            ))}
          </ul>
        )}
        <div className="mt-2">
          <Button onClick={() => useUi.getState().openProfileEditor({ folderId: folder.id, editing: null, customising: null, thenRun: false })}>{t.newProfile}</Button>
        </div>
      </Section>

      <Section title={t.sessions}>
        {own.length === 0 ? (
          <p className="text-muted">{t.noSessions}</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {own.map((s) => (
              <li key={s.id} className="flex items-center gap-2 rounded-xl border border-line bg-card px-3 py-2">
                <span className={`h-2 w-2 rounded-full ${isLive(s) ? 'bg-ok' : 'bg-line'}`} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{s.title}</span>
                <Button
                  onClick={() => {
                    const ui = useUi.getState();
                    ui.selectFolder(null);
                    ui.setActiveTerminal(s.id);
                    ui.setPage('terminals');
                  }}
                >
                  {t.openSession}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </Dialog>
  );
}
