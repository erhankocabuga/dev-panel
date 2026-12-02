<p><img src="apps/desktop/resources/icon.png" alt="" width="96" /></p>

# Dev Panel

**Open. Run. Develop.** A local project launcher. Find your projects, run them with one click, and keep them running.

Dev Panel finds the project folders on your machine, detects what kind of project each one is (Node.js, .NET or Python), suggests how to run it, and starts it in a persistent terminal. Terminals belong to a small background process, so you can quit Dev Panel, reopen it later and find your dev servers still running. Any command that comes from a project must be approved before it runs.

<p align="center"><img src="apps/desktop/resources/demo.gif" alt="Dev Panel in the dark theme: the project list with Git branches, the Git menu, approving a command and its running terminal" width="900" /></p>

## Quick start

Requirements: Node.js 22+, pnpm 10 (`npm install -g pnpm@10`), Git, macOS 13+ or Windows 10 1809+.

```sh
git clone https://github.com/erhankocabuga/dev-panel.git
cd dev-panel
pnpm install
pnpm dev
```

| Task | Command |
| --- | --- |
| Install dependencies | `pnpm install` |
| Run the app | `pnpm dev` |
| Run without touching your real data (macOS) | `DEVPANEL_HOME=/tmp/dl-home pnpm dev` |
| Build an installer (unsigned) | `pnpm --filter @devpanel/desktop dist` → `apps/desktop/release/` |
| Run all checks | `pnpm typecheck && pnpm lint && pnpm test` |

On first start, pick the folder where you keep your projects (or start empty). Then **Run** a project, approve its command once, and work with it on the **Terminals** page.

Development setup, tests and packaging details are in [CONTRIBUTING.md](CONTRIBUTING.md).

## Features

- **Project discovery** under a root folder (configurable depth) or added by hand, with search, filters, favourites and reordering.
- **Runtime detection** for Node.js, .NET and Python. Detection only reads files.
- **Run profiles**: suggested automatically, written by you, or shared through a `.devpanel.json` file.
- **Approvals** for commands that come from a project, asked again when the command changes.
- **Persistent terminals** with tabs and session logs; sessions survive closing the app.
- **Editors**: VS Code, Cursor, Windsurf, Zed, Sublime Text, JetBrains IDEs and Visual Studio, found automatically.
- **Project tray**: drop projects on it to start them all with **Run All**, or open them together in one VS Code window.
- **AI coding CLIs**: open Claude Code, Antigravity or GitHub Copilot CLI in a project.
- **Git** from the project menu: branch badge, checkout, new branch (with Jira-key suggestions), pull, push, fetch, commit, changes and history.
- **macOS and Windows.** Linux is not supported.

## Using Dev Panel

**Projects.** Each project row shows its runtime, path and current branch; clicking a row jumps to its terminal. `Cmd/Ctrl+K` searches. The **⋯** menu opens the project in an editor, a terminal, an AI CLI or the Git submenu. `Enter` runs the focused row, `Alt+↑/↓` moves it.

**Running.** **Run** starts the default profile, or asks which one when there are several. A command that comes from the project is shown in full and needs your approval the first time, and again if it changes. Profiles you write yourself never need approval.

**Terminals.** Every run opens an interactive tab. **Stop** sends `Ctrl+C`, then a hang-up, then kills the process tree. Close a tab with **Close tab** or a middle click. When you quit with sessions running, they keep running in the background by default (**Settings › Terminal**).

**Sharing profiles.** Commit a `.devpanel.json` to a project to share run profiles with your team. Dev Panel only reads it, and each teammate approves the commands once. The schema is in [schemas/devpanel.v1.json](schemas/devpanel.v1.json).

```json
{
  "version": 1,
  "defaultProfile": "dev",
  "profiles": [
    { "id": "dev", "name": "Dev server", "command": "pnpm dev" },
    { "id": "api", "name": "API", "command": "dotnet watch", "cwd": "src/Api" }
  ]
}
```

**Git.** The **Git** submenu uses your own `git`. Pull is fast-forward only and push never forces, so nothing is merged or overwritten behind your back. Checkout warns about uncommitted changes first.

**Settings.** Theme, root folder and scan depth, shell and quit behaviour, editors, and re-approval of changed commands.

## Where data is stored

| | macOS | Windows |
| --- | --- | --- |
| App data | `~/Library/Application Support/DevPanel/` | `%APPDATA%\DevPanel\` |
| Terminal host data and logs | `~/Library/Application Support/DevPanel/host/` | `%LOCALAPPDATA%\DevPanel\host\` |

Everything stays on your machine. To reset, quit Dev Panel, stop the background host (`pkill -f 'host.js --data-dir'`; on Windows end the `DevPanel` Node process) and delete these folders.

## Troubleshooting

- **Every terminal fails with `posix_spawnp failed`:** run `node scripts/fix-node-pty.mjs`.
- **"The terminal host is not available":** wait a few seconds; if it persists, stop the leftover host as above and restart Dev Panel. Its log is `host/host.log`.
- **`Electron failed to install correctly`:** run `pnpm install` again or `pnpm rebuild electron`.
- **A project is not listed:** check the scan depth in **Settings › Projects**, turn on **Show unrecognized** and **Show hidden**, then rescan.
- **A command works in your terminal but not in Dev Panel (macOS):** `PATH` is read from your login shell at startup; restart Dev Panel after changing your shell setup.

## How it works

The app has three processes: the React renderer, the Electron main process (scanning, profiles, approvals) and a separate Terminal Host that owns the terminals. Closing the app only disconnects from the Host; sessions keep running until you stop them.

```mermaid
flowchart LR
  R[Renderer] <-->|typed IPC| M[Main process]
  M <-->|local socket / named pipe| H[Terminal Host]
  H --> P[Shells and project processes]
```

## Security

- Commands from projects run only after you approve them, and again after they change.
- Detection never runs anything, and working directories cannot escape the project folder.
- The UI has no Node access and can only call a fixed, typed API.
- No telemetry: nothing is sent anywhere.

Please report vulnerabilities privately through GitHub's **Report a vulnerability** (Security tab), not in a public issue.

## License

MIT. See [LICENSE](LICENSE). Technology and editor logos come from [devicon](https://github.com/devicons/devicon) (MIT) and are trademarks of their respective owners.
