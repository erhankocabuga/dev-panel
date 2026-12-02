# Contributing to Dev Panel

Thank you for considering a contribution. For a larger change, open an issue to discuss it before writing code.

## Development setup

| Tool | Version | Notes |
| --- | --- | --- |
| Node.js | 22 or newer | |
| pnpm | 10 | `npm install -g pnpm@10` or `brew install pnpm`. Node.js 25+ has no Corepack, so `corepack enable` does not work there. |
| Git | any | |
| macOS | 13 or newer | Xcode Command Line Tools (`xcode-select --install`) in case `node-pty` must be rebuilt |
| Windows | 10 1809 or newer | Visual Studio Build Tools with the C++ workload in case `node-pty` must be rebuilt |

```sh
pnpm install   # also downloads Electron and restores node-pty's executable bit
pnpm dev       # Electron + hot reload; main-process changes restart the app
```

To run projects inside Dev Panel you also need their toolchains on your `PATH` (Node.js, the .NET SDK, Python).

### Other ways to run it

| What | Command |
| --- | --- |
| Throwaway home (macOS): settings, data and Host socket live under the given folder | `DEVPANEL_HOME=/tmp/dl-home pnpm dev` |
| Production build, run locally | `pnpm build && pnpm --filter @devpanel/desktop preview` |
| UI only, in a browser, against an in-memory mock API (nothing touches disk) | `pnpm --filter @devpanel/desktop exec vite --config vite.preview.config.ts`, then open <http://localhost:5199> |

`DEVPANEL_HOME` is ignored in packaged builds. On Windows it does not isolate the data directories yet, because they follow `%APPDATA%` and `%LOCALAPPDATA%`.

### Checks

| Command | What it runs |
| --- | --- |
| `pnpm test` | Unit and integration tests (Vitest). Host tests spawn real PTYs. |
| `pnpm test:watch` | Vitest in watch mode |
| `pnpm typecheck` | TypeScript in every package |
| `pnpm lint` | ESLint, including the package-boundary rules |
| `pnpm test:e2e` | Builds the app, launches the real Electron app against a temporary home with fixture projects and drives it over the DevTools protocol |

One package only: `pnpm vitest run packages/host`. End-to-end options: `E2E_SCREENSHOTS=/tmp/dl-shots` saves a screenshot per step, `E2E_KEEP=1` keeps the temporary home. The e2e run never touches your real data.

### Building installers

```sh
pnpm --filter @devpanel/desktop dist   # DMG/zip on macOS, NSIS on Windows → apps/desktop/release/
```

Code signing, notarization and automatic updates are not set up, so unsigned builds trigger Gatekeeper and SmartScreen warnings. On macOS, after copying the app to Applications, `xattr -cr "/Applications/Dev Panel.app"` lets it open. To rename the product, edit `packages/shared/src/brand.ts`, the `@devpanel/*` package scope and `apps/desktop/electron-builder.yml`.

## Workflow

1. Fork the repository and create a branch from `main` (for example `feat/adapter-go` or `fix/host-stop`).
2. Keep commits focused and follow the commit style below.
3. Run `pnpm typecheck && pnpm lint && pnpm test` locally; all three must pass.
4. Open a pull request against `main` and describe what changed and how you tested it. Keep it small enough to review in one sitting.

## Package boundaries

ESLint enforces these rules; if a change needs to cross a boundary, discuss it in an issue first.

- `adapters/*` import only `@devpanel/detector` and `@devpanel/shared`.
- `host` does not import `profiles`, `detector` or `electron`; its only input is a `LaunchSpec`.
- Only `packages/platform` reads `process.platform`.
- The renderer imports only `@devpanel/shared` types and its own code, never Node or Electron modules.

## Tests

Every behaviour change needs a test, and a bug fix needs a test that fails before the fix. Adapters use fixture folders (at least one positive and one negative case). Host changes are covered by integration tests with real `node-pty`. Add an end-to-end check in `e2e/smoke.mjs` only when the behaviour cannot be tested lower down.

## Adding a runtime adapter

Create a package under `packages/adapters/<name>` that implements `RuntimeAdapter` from `@devpanel/detector` (`matches`, `detect`, `suggestProfiles`). Adapters must be pure: they read files through the provided context and never run commands. Add fixtures and tests, then register the adapter in `ADAPTERS` in `apps/desktop/src/main/index.ts`.

Changes to the `.devpanel.json` format must update `schemas/devpanel.v1.json`.

## Commit style

Use [Conventional Commits](https://www.conventionalcommits.org/): `<type>(<scope>): <summary>`, with types `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `build`, `ci` and `chore`. Mark incompatible changes with `!` or a `BREAKING CHANGE:` footer.

Example: `fix(host): escalate stop when SIGINT is ignored`.

## Security issues

Do not open a public issue for a vulnerability. Report it privately through GitHub's **Report a vulnerability** (Security tab).
