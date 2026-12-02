import { z } from 'zod';

const Theme = z.enum(['system', 'light', 'dark']);
const ProjectsView = z.enum(['cards', 'compact']);
/** Where Open with … CLI runs: ask each time, a Dev Panel terminal tab, or the system terminal app. */
export const CliOpenIn = z.enum(['ask', 'app', 'external']);
export type CliOpenIn = z.infer<typeof CliOpenIn>;

/** settings.json. `null` for shell/ide paths means "auto". */
export const Settings = z.object({
  schemaVersion: z.literal(1),
  roots: z.array(z.string()),
  scan: z.object({
    maxDepth: z.number().int().min(1).max(4),
    extraIgnores: z.array(z.string()),
  }),
  shell: z.object({ darwin: z.string().nullable(), win32: z.string().nullable() }),
  /** Legacy: only read once to seed editors.json (manual paths); nothing in the UI edits it any more. */
  ide: z.object({ vscodePath: z.string().nullable(), riderPath: z.string().nullable() }),
  sessions: z.object({
    onQuit: z.enum(['keepRunning', 'stopAll', 'ask']),
    /** Whether the user has been told once that sessions keep running (Flow 5). */
    quitNoticeShown: z.boolean(),
    persistOutput: z.boolean(),
    historyRetentionDays: z.number().int().min(1).max(90),
  }),
  trust: z.object({ reapproveAutoOnChange: z.boolean() }),
  /** Not used yet (there is no auto-update); kept so existing settings files still load. */
  updates: z.object({ autoCheck: z.boolean() }),
  ui: z.object({
    showUnrecognized: z.boolean(),
    /** Colour theme; `system` follows the OS. Defaulted so older settings files still load. */
    theme: Theme.default('system'),
    /** Projects page layout. */
    projectsView: ProjectsView.default('cards'),
    /** User-defined project order (folder ids, top to bottom). Defaulted so older settings files still load. */
    projectOrder: z.array(z.string()).default([]),
    /** Welcome screen completed: the projects folder is only ever chosen there (or in Settings). */
    welcomed: z.boolean().default(false),
    cliOpenIn: CliOpenIn.default('ask'),
  }),
});
export type Settings = z.infer<typeof Settings>;

/** A fresh install: no projects folder yet, the welcome screen asks for one. */
export function defaultSettings(): Settings {
  return {
    schemaVersion: 1,
    roots: [],
    scan: { maxDepth: 1, extraIgnores: [] },
    shell: { darwin: null, win32: null },
    ide: { vscodePath: null, riderPath: null },
    sessions: { onQuit: 'keepRunning', quitNoticeShown: false, persistOutput: true, historyRetentionDays: 7 },
    trust: { reapproveAutoOnChange: true },
    updates: { autoCheck: true },
    ui: { showUnrecognized: false, theme: 'light', projectsView: 'cards', projectOrder: [], welcomed: false, cliOpenIn: 'ask' },
  };
}

/**
 * Deep-ish partial used by `settings.update` (one level of nesting).
 * Must not contain `.default()`: Zod keeps defaults under `.partial()`, so a patch that
 * omits a defaulted key would come back with the default and overwrite the saved value.
 */
export const SettingsPatch = z.object({
  roots: Settings.shape.roots.optional(),
  scan: Settings.shape.scan.partial().optional(),
  shell: Settings.shape.shell.partial().optional(),
  ide: Settings.shape.ide.partial().optional(),
  sessions: Settings.shape.sessions.partial().optional(),
  trust: Settings.shape.trust.partial().optional(),
  updates: Settings.shape.updates.partial().optional(),
  ui: z
    .object({ showUnrecognized: z.boolean(), theme: Theme, projectsView: ProjectsView, projectOrder: z.array(z.string()), welcomed: z.boolean(), cliOpenIn: CliOpenIn })
    .partial()
    .optional(),
});
export type SettingsPatch = z.infer<typeof SettingsPatch>;

export function applySettingsPatch(s: Settings, p: SettingsPatch): Settings {
  return Settings.parse({
    ...s,
    roots: p.roots ?? s.roots,
    scan: { ...s.scan, ...p.scan },
    shell: { ...s.shell, ...p.shell },
    ide: { ...s.ide, ...p.ide },
    sessions: { ...s.sessions, ...p.sessions },
    trust: { ...s.trust, ...p.trust },
    updates: { ...s.updates, ...p.updates },
    ui: { ...s.ui, ...p.ui },
  });
}
