import { create } from 'zustand';
import type { SessionView } from '@devpanel/shared';

interface SessionsState {
  sessions: SessionView[];
  loaded: boolean;
  init(): () => void;
  /** Insert/replace a session received in a RunResult before the next onChanged push. */
  upsert(session: SessionView): void;
}

export const useSessions = create<SessionsState>((set) => ({
  sessions: [],
  loaded: false,
  init() {
    let pushed = false;
    const off = window.dl.sessions.onChanged((sessions) => {
      pushed = true;
      set({ sessions, loaded: true });
    });
    void window.dl.sessions.list().then((sessions) => {
      if (!pushed) set({ sessions, loaded: true });
    });
    return off;
  },
  upsert(session) {
    set((s) => ({
      sessions: s.sessions.some((x) => x.id === session.id)
        ? s.sessions.map((x) => (x.id === session.id ? session : x))
        : [...s.sessions, session],
    }));
  },
}));
