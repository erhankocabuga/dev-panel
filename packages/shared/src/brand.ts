/**
 * Single source of truth for product naming (written "Dev Panel").
 * Code identifiers, data folders and ids keep the one-word form (devpanel, DevPanel).
 * Renaming the product should only require editing this file, the package
 * scope (`@devpanel/*`) and electron-builder metadata.
 */
export const BRAND = {
  /** Human-facing product name. */
  productName: 'Dev Panel',
  /** Short description shown under the product name. */
  tagline: 'Local Project Launcher',
  /** Slogan, shown word by word in turn with the tagline. */
  slogan: ['Open.', 'Run.', 'Develop.'],
  /** Directory name used under userData / host data locations. Never change it: existing data lives there. */
  dataDirName: 'DevPanel',
  /** Reverse-DNS application id. */
  appId: 'dev.devpanel.app',
  /** Project-level shared profile file, read-only. */
  projectFileName: '.devpanel.json',
  /** Windows named pipe prefix and temp-dir prefix. */
  ipcPrefix: 'devpanel-host',
  /** Name under which the preload API is exposed on `window`. */
  windowApiKey: 'dl',
  /** Source repository, linked from the sidebar. */
  repoUrl: 'https://github.com/erhankocabuga/devpanel',
} as const;
