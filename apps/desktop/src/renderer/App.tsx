import { useEffect, type ReactNode } from 'react';
import { BRAND } from '@devpanel/shared';
import { en } from './i18n/en';
import { Icon, type IconName } from './components/Icon';
import { Logo } from './components/Logo';
import { useApplyTheme, type ResolvedTheme } from './lib/theme';
import { ConfirmDialog } from './components/ConfirmDialog';
import { CliPlaceDialog } from './components/CliPlaceDialog';
import { Toasts } from './components/Toasts';
import { sortSessions, isLive } from './lib/sessions';
import { hasMod, platform } from './lib/platform';
import { ProjectsPage } from './pages/ProjectsPage';
import { Tagline } from './components/Tagline';
import { WelcomePage } from './pages/WelcomePage';
import { SettingsPage } from './pages/SettingsPage';
import { TerminalsPage } from './pages/TerminalsPage';
import { FolderDrawer } from './projects/FolderDrawer';
import { ProfileEditor } from './projects/ProfileEditor';
import { ApprovalDialog, ChoiceDialog } from './projects/RunDialogs';
import { GitDialog } from './projects/GitDialogs';
import { useGit } from './stores/git';
import { reportError } from './actions/runFlow';
import { useFolders } from './stores/folders';
import { useSessions } from './stores/sessions';
import { useSettings } from './stores/settings';
import { useClis } from './stores/clis';
import { useEditors } from './stores/editors';
import { useUi, type Page } from './stores/ui';

function Badge({ n, label, tone }: { n: number; label: string; tone: 'ok' | 'neutral' }) {
  return (
    <span
      aria-label={label}
      title={label}
      className={`min-w-6 rounded-full px-1.5 py-px text-center text-[11px] font-semibold ${tone === 'ok' ? 'bg-ok/15 text-ok' : 'bg-panel2 text-muted'}`}
    >
      {n}
    </span>
  );
}

function NavButton({ page, label, icon, badge }: { page: Page; label: string; icon: IconName; badge?: ReactNode }) {
  const current = useUi((s) => s.page);
  const active = current === page;
  return (
    <button
      type="button"
      aria-current={active ? 'page' : undefined}
      onClick={() => {
        const ui = useUi.getState();
        ui.setPage(page);
        // Projects opens ready to type a search.
        if (page === 'projects') ui.requestSearchFocus();
      }}
      className={`relative flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition-colors ${
        active ? 'bg-nav-active text-fg' : 'text-muted hover:bg-hover hover:text-fg'
      }`}
    >
      {active && <span aria-hidden="true" className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-accent" />}
      <Icon name={icon} size={18} className={active ? 'text-accent-text' : ''} />
      <span className="flex-1">{label}</span>
      {badge}
    </button>
  );
}

function ThemeToggle({ resolved }: { resolved: ResolvedTheme }) {
  const dark = resolved === 'dark';
  const toggle = () => void useSettings.getState().update({ ui: { theme: dark ? 'light' : 'dark' } }).catch(reportError);
  return (
    <div className="flex items-center justify-center gap-2.5 py-2 text-muted">
      <Icon name="sun" size={17} className={dark ? '' : 'text-warn'} />
      <button
        type="button"
        role="switch"
        aria-checked={dark}
        aria-label={en.sidebar.themeLabel}
        title={dark ? en.sidebar.lightTheme : en.sidebar.darkTheme}
        onClick={toggle}
        className={`relative h-6 w-11 rounded-full transition-colors ${dark ? 'bg-accent' : 'bg-line'}`}
      >
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${dark ? 'left-[22px]' : 'left-0.5'}`} />
      </button>
      <Icon name="moon" size={17} className={dark ? 'text-accent-text' : ''} />
    </div>
  );
}

function Sidebar({ resolved }: { resolved: ResolvedTheme }) {
  const liveCount = useSessions((s) => s.sessions.filter(isLive).length);
  const projectCount = useFolders((s) => s.folders.filter((f) => f.recognized && !f.hidden).length);
  const loaded = useFolders((s) => s.loaded);
  return (
    <nav aria-label={en.nav.label} className="flex w-60 shrink-0 flex-col border-r border-line bg-sidebar px-3 pb-3 pt-4">
      <div className="mb-6 flex items-center gap-3 px-2">
        <Logo size={36} />
        <div className="min-w-0">
          <div className="truncate text-[17px] font-semibold leading-tight tracking-tight">{BRAND.productName}</div>
          <Tagline />
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <NavButton page="projects" label={en.nav.projects} icon="folder" badge={loaded ? <Badge n={projectCount} label={en.nav.projectCount(projectCount)} tone="neutral" /> : undefined} />
        <NavButton page="terminals" label={en.nav.terminals} icon="terminal" badge={liveCount > 0 ? <Badge n={liveCount} label={en.nav.liveSessions(liveCount)} tone="ok" /> : undefined} />
      </div>
      <div className="mt-4 flex flex-col gap-1">
        <NavButton page="settings" label={en.nav.settings} icon="gear" />
      </div>
      <div className="mt-auto flex flex-col gap-2">
        <ThemeToggle resolved={resolved} />
        <a
          href={BRAND.repoUrl}
          aria-label={en.sidebar.repoLabel}
          title={BRAND.repoUrl}
          onClick={(e) => {
            e.preventDefault();
            void window.dl.app.openExternal(BRAND.repoUrl).catch(reportError);
          }}
          className="group flex items-center gap-3 rounded-xl border border-line bg-card px-3 py-2.5 transition-colors hover:bg-hover"
        >
          <span aria-hidden="true" className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-panel2 text-muted group-hover:text-fg">
            <Icon name="github" size={17} />
          </span>
          <div className="min-w-0 leading-tight">
            <div className="text-[13px] font-medium">{en.sidebar.version(window.dl.app.version)}</div>
            <div className="text-xs text-muted">{en.sidebar.openSource}</div>
          </div>
        </a>
      </div>
    </nav>
  );
}

/** App-level keyboard shortcuts. */
function useGlobalShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ui = useUi.getState();
      const inTerminal = (e.target as HTMLElement | null)?.closest?.('.xterm') != null;

      if (hasMod(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        // Ctrl+K is readline "kill line" inside a Windows terminal; leave it alone there.
        if (inTerminal && platform() === 'win32') return;
        e.preventDefault();
        ui.setPage('projects');
        ui.requestSearchFocus();
        return;
      }

      if (ui.page !== 'terminals') return;
      if (ui.approval || ui.choice || ui.confirm || ui.profileEditor) return;
      const sessions = sortSessions(useSessions.getState().sessions);
      if (sessions.length === 0) return;
      const idx = Math.max(0, sessions.findIndex((s) => s.id === ui.activeTerminalId));

      if (e.ctrlKey && e.key === 'Tab') {
        e.preventDefault();
        const next = (idx + (e.shiftKey ? -1 : 1) + sessions.length) % sessions.length;
        ui.setActiveTerminal(sessions[next]!.id);
      } else if (hasMod(e) && !e.shiftKey && !e.altKey && /^[1-9]$/.test(e.key)) {
        const target = sessions[Number(e.key) - 1];
        if (target) {
          e.preventDefault();
          ui.setActiveTerminal(target.id);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export function App() {
  const page = useUi((s) => s.page);
  const selectedFolderId = useUi((s) => s.selectedFolderId);
  const approval = useUi((s) => s.approval);
  const choice = useUi((s) => s.choice);
  const editor = useUi((s) => s.profileEditor);
  const confirm = useUi((s) => s.confirm);
  const cliPrompt = useUi((s) => s.cliPrompt);
  const gitDialog = useGit((s) => s.dialog);
  const themeSetting = useSettings((s) => s.settings?.ui.theme);
  // First run (fresh settings) shows the welcome screen instead of the app.
  const welcome = useSettings((s) => s.settings?.ui.welcomed === false);
  const resolved = useApplyTheme(themeSetting);

  useGlobalShortcuts();

  useEffect(() => {
    const offFolders = useFolders.getState().init();
    const offSessions = useSessions.getState().init();
    void useSettings.getState().init().catch(reportError);
    void useEditors.getState().init().catch(reportError);
    const loadClis = () => void useClis.getState().load().catch(() => {});
    loadClis();
    window.addEventListener('focus', loadClis);
    // Main asks us to focus a session tab (e.g. Run → focused, tray notification).
    const offFocus = window.dl.sessions.onFocusRequest((id) => {
      const ui = useUi.getState();
      ui.setActiveTerminal(id);
      ui.setPage('terminals');
    });
    return () => {
      offFolders();
      offSessions();
      offFocus();
      window.removeEventListener('focus', loadClis);
    };
  }, []);

  if (welcome) {
    return (
      <>
        <WelcomePage />
        <Toasts />
      </>
    );
  }

  return (
    <div className="flex h-full">
      <Sidebar resolved={resolved} />

      <main className="min-w-0 flex-1">
        <div className="h-full" hidden={page !== 'projects'}>
          <ProjectsPage />
        </div>
        <div className="h-full" hidden={page !== 'terminals'}>
          <TerminalsPage visible={page === 'terminals'} />
        </div>
        <div className="h-full" hidden={page !== 'settings'}>
          <SettingsPage />
        </div>
      </main>

      {selectedFolderId && <FolderDrawer folderId={selectedFolderId} />}
      {editor && <ProfileEditor state={editor} />}
      {choice && <ChoiceDialog state={choice} />}
      {approval && <ApprovalDialog state={approval} />}
      {gitDialog && <GitDialog key={`${gitDialog.kind}:${gitDialog.folderId}`} kind={gitDialog.kind} folderId={gitDialog.folderId} />}
      {confirm && <ConfirmDialog state={confirm} />}
      {cliPrompt && <CliPlaceDialog state={cliPrompt} />}
      <Toasts />
    </div>
  );
}
