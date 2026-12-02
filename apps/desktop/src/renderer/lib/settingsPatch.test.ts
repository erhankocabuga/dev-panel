import { describe, expect, it } from 'vitest';
import { applySettingsPatch, defaultSettings, Settings, SettingsPatch } from '@devpanel/shared';

// Patches go through SettingsPatch.parse at the IPC boundary, exactly as here.
const apply = (s: Settings, patch: unknown) => applySettingsPatch(s, SettingsPatch.parse(patch));

describe('settings patch', () => {
  const base: Settings = { ...defaultSettings(), ui: { showUnrecognized: false, theme: 'dark', projectsView: 'compact', projectOrder: ['x'], welcomed: true, cliOpenIn: 'ask' } };

  it('a patch for one ui key keeps the other ui keys (theme, view)', () => {
    const next = apply(base, { ui: { showUnrecognized: true } });
    expect(next.ui).toEqual({ showUnrecognized: true, theme: 'dark', projectsView: 'compact', projectOrder: ['x'], welcomed: true, cliOpenIn: 'ask' });
  });

  it('the welcome screen shows until it is completed, also for a settings file written before it existed', () => {
    const { welcomed: _drop, ...oldUi } = base.ui;
    expect(Settings.parse({ ...base, ui: oldUi }).ui.welcomed).toBe(false);
    expect(defaultSettings().ui.welcomed).toBe(false);
    expect(defaultSettings().ui.theme).toBe('light'); // a fresh install starts light
    expect(defaultSettings().roots).toEqual([]);
  });

  it('changing the theme keeps the view and vice versa', () => {
    expect(apply(base, { ui: { theme: 'light' } }).ui.projectsView).toBe('compact');
    expect(apply(base, { ui: { projectsView: 'cards' } }).ui.theme).toBe('dark');
  });

  it('a projectOrder patch keeps the other ui keys, and other ui patches keep projectOrder', () => {
    const next = apply(base, { ui: { projectOrder: ['b', 'a'] } });
    expect(next.ui).toEqual({ showUnrecognized: false, theme: 'dark', projectsView: 'compact', projectOrder: ['b', 'a'], welcomed: true, cliOpenIn: 'ask' });
    expect(apply(base, { ui: { theme: 'light' } }).ui.projectOrder).toEqual(['x']);
    expect(SettingsPatch.parse({ ui: { theme: 'light' } })).toEqual({ ui: { theme: 'light' } });
  });

  it('a parsed patch only contains the keys that were sent, in every section', () => {
    const sections = { scan: { maxDepth: 3 }, sessions: { persistOutput: false }, ui: { theme: 'light' }, ide: { vscodePath: null } };
    for (const [k, v] of Object.entries(sections)) {
      expect(SettingsPatch.parse({ [k]: v })).toEqual({ [k]: v });
    }
  });
});
