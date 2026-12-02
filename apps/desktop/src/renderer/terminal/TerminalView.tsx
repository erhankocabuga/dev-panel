import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import { WebLinksAddon } from '@xterm/addon-web-links';
import type { SessionView, TerminalChannel, Unsubscribe } from '@devpanel/shared';
import '@xterm/xterm/css/xterm.css';
import { en } from '../i18n/en';
import { Button } from '../components/Button';
import { ContextMenu } from '../components/ContextMenu';
import { rerunSession, reportError } from '../actions/runFlow';
import { isEnded, isLive } from '../lib/sessions';
import { platform } from '../lib/platform';
import { THEME_EVENT, currentTheme } from '../lib/theme';
import { decideTerminalKey, isHttpUrl } from './keys';
import { terminalRegistry } from './registry';
import { bufferToText } from './text';
import { useUi } from '../stores/ui';

interface Instance {
  term: Terminal;
  fit: FitAddon;
  channel: TerminalChannel | null;
  offData: Unsubscribe | null;
  everAttached: boolean;
  logLoaded: boolean;
  sawEnded: boolean;
  needsReattach: boolean;
  attaching: boolean;
  disposed: boolean;
}

function cssVar(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

/** Dark-on-light ANSI palette: xterm's defaults are unreadable on a white background. */
const LIGHT_ANSI = {
  black: '#1f2433',
  red: '#c9253f',
  green: '#12804f',
  yellow: '#8a5a00',
  blue: '#2f5bea',
  magenta: '#8a3fc4',
  cyan: '#0a7f91',
  white: '#5b6479',
  brightBlack: '#6b7489',
  brightRed: '#d9304c',
  brightGreen: '#0f9a5f',
  brightYellow: '#a06a00',
  brightBlue: '#3f6af5',
  brightMagenta: '#a24fe0',
  brightCyan: '#0c93a8',
  brightWhite: '#8a93a8',
};

function xtermTheme() {
  const light = currentTheme() === 'light';
  return {
    background: cssVar('--dl-term-bg', '#080b14'),
    foreground: cssVar('--dl-fg', '#e8ebf5'),
    cursor: cssVar('--dl-accent', '#3b6cf6'),
    selectionBackground: light ? 'rgba(47,91,234,0.25)' : 'rgba(111,143,255,0.35)',
    ...(light ? LIGHT_ANSI : {}),
  };
}

// The renderer has no clipboard permission, so the clipboard goes through the main process.
function copySelection(term: Terminal) {
  const text = term.getSelection();
  if (text) void window.dl.app.clipboardWrite(text).catch(reportError);
}

function pasteInto(term: Terminal, live: boolean) {
  if (!live) return;
  void window.dl.app
    .clipboardRead()
    .then((text) => text && term.paste(text))
    .catch(reportError);
}

/** Saves the scrollback as readable text (the session log on disk is raw terminal data for replay). */
function saveOutput(term: Terminal, title: string) {
  const text = bufferToText(term.buffer.normal);
  void window.dl.sessions
    .saveOutput({ name: title, text })
    .then((saved) => saved && useUi.getState().toast('info', en.terminals.contextMenu.saved))
    .catch(reportError);
}

interface Props {
  session: SessionView;
  active: boolean;
}

/** One xterm instance per session; kept alive while hidden, disposed when the tab is removed. */
export function TerminalView({ session, active }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const inst = useRef<Instance | null>(null);
  const liveRef = useRef(isLive(session));
  const [started, setStarted] = useState(false);
  const [ready, setReady] = useState(false);
  const [logError, setLogError] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; hasSelection: boolean } | null>(null);
  const live = isLive(session);
  liveRef.current = live;

  useEffect(() => {
    if (active) setStarted(true);
  }, [active]);

  // Create the xterm instance on first display.
  useEffect(() => {
    const host = hostRef.current;
    if (!started || !host) return;
    const term = new Terminal({
      allowProposedApi: false,
      cursorBlink: true,
      scrollback: 5000,
      fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace',
      fontSize: 13,
      theme: xtermTheme(),
      linkHandler: {
        allowNonHttpProtocols: false,
        activate: (_e, uri) => {
          if (isHttpUrl(uri)) void window.dl.app.openExternal(uri).catch(reportError);
        },
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(
      new WebLinksAddon((_e, uri) => {
        if (isHttpUrl(uri)) void window.dl.app.openExternal(uri).catch(reportError);
      }),
    );
    // T9: never let escape sequences write to the clipboard.
    term.parser.registerOscHandler(52, () => true);
    term.open(host);
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => webgl.dispose());
      term.loadAddon(webgl);
    } catch {
      /* falls back to the DOM renderer */
    }
    if (host.clientWidth > 0) fit.fit();

    const i: Instance = {
      term,
      fit,
      channel: null,
      offData: null,
      everAttached: false,
      logLoaded: false,
      sawEnded: false,
      needsReattach: false,
      attaching: false,
      disposed: false,
    };
    inst.current = i;

    const plat = platform();
    term.attachCustomKeyEventHandler((e) => {
      const action = decideTerminalKey(e, plat, term.hasSelection());
      if (action === 'pass') return true;
      if (action === 'app') return false;
      e.preventDefault();
      if (action === 'copy') copySelection(term);
      else if (action === 'paste') pasteInto(term, liveRef.current);
      return false;
    });

    term.onData((d) => {
      if (liveRef.current) i.channel?.write(d);
    });
    term.onResize(({ cols, rows }) => i.channel?.resize(cols, rows));

    let timer: ReturnType<typeof setTimeout> | undefined;
    const ro = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (host.clientWidth > 0 && host.clientHeight > 0) fit.fit();
      }, 60);
    });
    ro.observe(host);

    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onScheme = () => (term.options.theme = xtermTheme());
    mq.addEventListener('change', onScheme);
    window.addEventListener(THEME_EVENT, onScheme);

    terminalRegistry.set(session.id, { clear: () => term.clear(), focus: () => term.focus() });
    setReady(true);

    return () => {
      i.disposed = true;
      clearTimeout(timer);
      ro.disconnect();
      mq.removeEventListener('change', onScheme);
      window.removeEventListener(THEME_EVENT, onScheme);
      i.offData?.();
      i.channel?.close();
      terminalRegistry.delete(session.id);
      term.dispose();
      inst.current = null;
    };

  }, [started, session.id]);

  // Attach / load the log whenever liveness or connection changes.
  useEffect(() => {
    const i = inst.current;
    if (!ready || !i) return;
    i.term.options.disableStdin = !live;
    i.term.options.cursorBlink = live;

    const detach = () => {
      i.offData?.();
      i.offData = null;
      i.channel?.close();
      i.channel = null;
    };

    if (session.connection === 'reconnecting') {
      i.needsReattach = true;
      return;
    }

    if (live) {
      if (i.channel && (i.sawEnded || i.needsReattach)) {
        detach();
        i.term.reset();
      }
      i.sawEnded = false;
      i.needsReattach = false;
      if (i.channel || i.attaching) return;
      if (i.logLoaded) {
        i.term.reset();
        i.logLoaded = false;
      }
      i.attaching = true;
      window.dl.sessions
        .attach(session.id, { cols: i.term.cols, rows: i.term.rows })
        .then((channel) => {
          i.attaching = false;
          if (i.disposed) {
            channel.close();
            return;
          }
          i.channel = channel;
          i.everAttached = true;
          i.offData = channel.onData((bytes) => i.term.write(bytes, () => channel.ack(bytes.length)));
          channel.resize(i.term.cols, i.term.rows);
        })
        .catch((err) => {
          i.attaching = false;
          reportError(err);
        });
    } else {
      if (i.channel) {
        // Keep the channel so trailing output still arrives; remember to reset on re-run.
        i.sawEnded = true;
      } else if (!i.everAttached && !i.logLoaded) {
        i.logLoaded = true;
        window.dl.sessions
          .readLog(session.id)
          .then((bytes) => {
            if (!i.disposed) i.term.write(bytes);
          })
          .catch(() => setLogError(true));
      }
    }
  }, [ready, live, session.id, session.connection]);

  // Fit + focus when the tab becomes visible.
  useEffect(() => {
    const i = inst.current;
    if (!active || !ready || !i) return;
    const raf = requestAnimationFrame(() => {
      if (hostRef.current && hostRef.current.clientWidth > 0) i.fit.fit();
      if (liveRef.current) i.term.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [active, ready]);

  const t = en.terminals;
  const ended = isEnded(session);
  return (
    <div className="flex h-full min-h-0 flex-col" hidden={!active}>
      {session.connection === 'reconnecting' && (
        <div role="status" className="border-b border-warn/40 bg-warn/10 px-3 py-1.5 text-xs text-warn">
          {t.reconnecting}
        </div>
      )}
      {session.error && (
        <div role="alert" className="border-b border-danger/40 bg-danger/10 px-3 py-1.5 text-xs text-danger">
          {t.failed(session.error)}
        </div>
      )}
      {ended && (
        <div className="flex items-center gap-3 border-b border-line bg-panel px-3 py-1.5 text-xs">
          <span role="status" className="text-muted">
            {session.state === 'interrupted' ? t.interrupted : t.ended(session.exitCode)}
          </span>
          {logError && <span className="text-danger">{t.logLoadFailed}</span>}
          <Button className="h-7" variant="primary" onClick={() => void rerunSession(session)}>
            {t.rerun}
          </Button>
        </div>
      )}
      <div
        ref={hostRef}
        role="group"
        aria-label={t.terminalLabel(session.title)}
        className="min-h-0 flex-1 overflow-hidden"
        style={{ background: 'var(--dl-term-bg)' }}
        onContextMenu={(e) => {
          const term = inst.current?.term;
          if (!term) return;
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY, hasSelection: term.hasSelection() });
        }}
      />
      {menu && (
        <ContextMenu
          label={t.contextMenu.label}
          x={menu.x}
          y={menu.y}
          onClose={() => {
            setMenu(null);
            inst.current?.term.focus();
          }}
          items={[
            { label: t.contextMenu.copy, disabled: !menu.hasSelection, onSelect: () => inst.current && copySelection(inst.current.term) },
            { label: t.contextMenu.paste, disabled: !live, onSelect: () => inst.current && pasteInto(inst.current.term, liveRef.current), separator: true },
            { label: t.contextMenu.selectAll, onSelect: () => inst.current?.term.selectAll() },
            { label: t.contextMenu.saveOutput, onSelect: () => inst.current && saveOutput(inst.current.term, session.title), separator: true },
            { label: t.clear, onSelect: () => inst.current?.term.clear() },
          ]}
        />
      )}
    </div>
  );
}
