import { useEffect, useRef, useState } from 'react';
import { BRAND } from '@devpanel/shared';
import { en } from '../i18n/en';
import { Button } from '../components/Button';
import { Icon, type IconName } from '../components/Icon';
import { Logo } from '../components/Logo';
import { reportError } from '../actions/runFlow';
import { useSettings } from '../stores/settings';
import { useUi } from '../stores/ui';

function Choice({ icon, title, body, children }: { icon: IconName; title: string; body: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-4 rounded-2xl border border-line bg-panel p-4 text-left">
      <span aria-hidden="true" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent/12 text-accent-text">
        <Icon name={icon} size={20} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold">{title}</div>
        <div className="mt-0.5 text-[13px] text-muted">{body}</div>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/** First run: pick a projects folder to scan, or start with an empty list. */
export function WelcomePage() {
  const t = en.welcome;
  const update = useSettings((s) => s.update);
  const [busy, setBusy] = useState(false);
  const primary = useRef<HTMLButtonElement>(null);

  useEffect(() => primary.current?.focus(), []);

  async function finish(roots: string[]) {
    setBusy(true);
    try {
      // A new root starts a scan in Main; the Projects list fills in as it finishes.
      await update({ roots, ui: { welcomed: true } });
      useUi.getState().setPage('projects');
    } catch (err) {
      reportError(err);
      setBusy(false);
    }
  }

  async function chooseFolder() {
    try {
      const dir = await window.dl.settings.pickDirectory();
      if (dir) await finish([dir]);
    } catch (err) {
      reportError(err);
    }
  }

  return (
    <main aria-labelledby="welcome-title" className="flex h-full items-center justify-center overflow-y-auto bg-bg p-6">
      <div className="w-full max-w-lg text-center">
        <div className="flex justify-center">
          <Logo size={64} />
        </div>
        <h1 id="welcome-title" className="mt-5 text-2xl font-semibold tracking-tight">
          {t.title(BRAND.productName)}
        </h1>
        <p className="mt-2 text-sm text-muted">{t.subtitle}</p>

        <div className="mt-8 flex flex-col gap-3">
          <Choice icon="folder" title={t.findTitle} body={t.findBody}>
            <Button ref={primary} variant="primary" disabled={busy} onClick={() => void chooseFolder()}>
              {t.chooseFolder}
            </Button>
          </Choice>
          <Choice icon="plus" title={t.emptyTitle} body={t.emptyBody}>
            <Button disabled={busy} onClick={() => void finish([])}>
              {t.startEmpty}
            </Button>
          </Choice>
        </div>

        <p className="mt-6 text-xs text-muted">{t.later}</p>
      </div>
    </main>
  );
}
