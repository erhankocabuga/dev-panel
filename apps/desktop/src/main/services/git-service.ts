import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { AppError, type GitChange, type GitCommit, type GitInfo } from '@devpanel/shared';

/**
 * Git for the project menu: runs the user's own `git` (no library), never forces, never merges on
 * its own, and never discards changes. Network commands cannot prompt in a terminal (there is none),
 * so a missing login fails with git's message instead of hanging.
 */

export interface GitDeps {
  platform: NodeJS.Platform;
  which(name: string): string | null;
  exists?(path: string): boolean;
}

interface RunOpts {
  /** Milliseconds; network commands get longer. */
  timeout?: number;
  input?: string;
  env?: Record<string, string>;
}

const LOCAL_MS = 20_000;
const NETWORK_MS = 180_000;

/** Finds git: PATH first, then the usual install places. */
export function findGit(deps: GitDeps): string | null {
  const exists = deps.exists ?? existsSync;
  const onPath = deps.which('git');
  if (onPath) return onPath;
  const known =
    deps.platform === 'win32'
      ? [process.env['ProgramFiles'], process.env['ProgramFiles(x86)'], process.env['LOCALAPPDATA'] && join(process.env['LOCALAPPDATA'], 'Programs')]
          .filter((d): d is string => !!d)
          .map((d) => join(d, 'Git', 'cmd', 'git.exe'))
      : ['/opt/homebrew/bin/git', '/usr/local/bin/git', '/usr/bin/git'];
  return known.find((p) => exists(p)) ?? null;
}

/** `git status --porcelain=v1 -z` → changes. */
export function parseStatus(out: string): GitChange[] {
  const parts = out.split('\0');
  const changes: GitChange[] = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i]!;
    if (entry.length < 4) continue;
    const x = entry[0]!;
    const y = entry[1]!;
    const path = entry.slice(3);
    const code = x + y;
    if (code === '!!') continue;
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
      const from = parts[++i] ?? '';
      changes.push(x === 'C' || y === 'C' ? { path, kind: 'added' } : { path, from, kind: 'renamed' });
      continue;
    }
    let kind: GitChange['kind'];
    if (code === '??') kind = 'untracked';
    else if (['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'].includes(code)) kind = 'conflicted';
    else if (x === 'D' || y === 'D') kind = 'deleted';
    else if (x === 'A') kind = 'added';
    else kind = 'modified';
    changes.push({ path, kind });
  }
  return changes;
}

const FIELD = '\x1f';
const RECORD = '\x1e';
export const LOG_FORMAT = `%H${FIELD}%ad${FIELD}%an${FIELD}%s${RECORD}`;

export function parseLog(out: string): GitCommit[] {
  return out
    .split(RECORD)
    .map((r) => r.replace(/^\s+/, ''))
    .filter(Boolean)
    .map((r) => {
      const [hash = '', date = '', author = '', subject = ''] = r.split(FIELD);
      return { hash: hash.slice(0, 11), date, author, subject };
    });
}

/**
 * Remote address → browser address. SSH and scp-style addresses become https; credentials and
 * `.git` are dropped. Local paths and unknown schemes give null.
 */
export function remoteToWebUrl(remote: string): string | null {
  const url = remote.trim();
  if (!url) return null;
  let host: string;
  let path: string;
  let scheme = 'https';
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/.exec(url);
  if (/^(ssh|git\+ssh|ssh\+git|git):\/\//i.test(url)) {
    const u = safeUrl(url);
    if (!u) return null;
    host = u.hostname;
    path = u.pathname;
  } else if (/^https?:\/\//i.test(url)) {
    const u = safeUrl(url);
    if (!u) return null;
    scheme = u.protocol.replace(':', '');
    host = u.host; // keeps a custom https port
    path = u.pathname;
  } else if (scp && scp[1]!.length > 1) {
    host = scp[1]!;
    path = scp[2]!;
  } else {
    return null;
  }
  path = path.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/i, '');
  if (!host || !path) return null;

  // Azure DevOps SSH: v3/org/project/repo
  if (/^ssh\.dev\.azure\.com$/i.test(host)) {
    const [, org, project, repo] = path.split('/');
    return org && project && repo ? `https://dev.azure.com/${org}/${project}/_git/${repo}` : null;
  }
  if (/^vs-ssh\.visualstudio\.com$/i.test(host)) {
    const [, org, project, repo] = path.split('/');
    return org && project && repo ? `https://${org}.visualstudio.com/${project}/_git/${repo}` : null;
  }
  if (/^ssh\.github\.com$/i.test(host)) host = 'github.com';
  if (/^altssh\.gitlab\.com$/i.test(host)) host = 'gitlab.com';
  if (/^altssh\.bitbucket\.org$/i.test(host)) host = 'bitbucket.org';
  return `${scheme}://${host}/${path}`;
}

function safeUrl(s: string): URL | null {
  try {
    return new URL(s);
  } catch {
    return null;
  }
}

/** The first meaningful line(s) of git's error output, without "hint:" noise. */
export function gitMessage(stderr: string, stdout = ''): string {
  const lines = (stderr || stdout)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^hint:/i.test(l));
  const text = lines.slice(0, 3).join(' ').replace(/^(fatal|error):\s*/i, '');
  return text.length > 300 ? `${text.slice(0, 297)}…` : text || 'git failed.';
}

export class GitService {
  constructor(private readonly deps: GitDeps) {}

  private git(): string {
    const g = findGit(this.deps);
    if (!g) throw new AppError('GIT_FAILED', 'Git is not installed on this computer.');
    return g;
  }

  private run(cwd: string, args: string[], opts: RunOpts = {}): Promise<{ code: number; stdout: string; stderr: string }> {
    const file = this.git();
    return new Promise((resolve, reject) => {
      const child = spawn(file, args, {
        cwd,
        windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', ...opts.env },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (d: string) => (stdout += d));
      child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d));
      const timer = setTimeout(() => {
        child.kill();
        reject(new AppError('GIT_FAILED', `git ${args[0]} took too long and was stopped.`));
      }, opts.timeout ?? LOCAL_MS);
      child.on('error', (e) => {
        clearTimeout(timer);
        reject(new AppError('GIT_FAILED', `Could not run git: ${e.message}`));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code: code ?? 1, stdout, stderr });
      });
      child.stdin.end(opts.input ?? '');
    });
  }

  /** Runs git and throws its message on a non-zero exit. */
  private async ok(cwd: string, args: string[], opts?: RunOpts): Promise<string> {
    const r = await this.run(cwd, args, opts);
    if (r.code !== 0) throw new AppError('GIT_FAILED', gitMessage(r.stderr, r.stdout));
    return r.stdout;
  }

  private async opt(cwd: string, args: string[]): Promise<string | null> {
    const r = await this.run(cwd, args);
    return r.code === 0 ? r.stdout.trim() : null;
  }

  async info(dir: string): Promise<GitInfo> {
    if (!findGit(this.deps)) return { isRepo: false, reason: 'no-git' };
    const root = await this.opt(dir, ['rev-parse', '--show-toplevel']);
    if (!root) return { isRepo: false, reason: 'not-repo' };
    const [branch, head, heads, remoteHeads, remotesOut, upstream, status] = await Promise.all([
      this.opt(root, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
      this.opt(root, ['rev-parse', '--short', 'HEAD']),
      this.opt(root, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']),
      this.opt(root, ['for-each-ref', '--format=%(refname:short)%09%(symref)', 'refs/remotes']),
      this.opt(root, ['remote']),
      this.opt(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']),
      this.ok(root, ['status', '--porcelain=v1', '-z']),
    ]);
    let ahead = 0;
    let behind = 0;
    if (upstream) {
      const counts = await this.opt(root, ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}']);
      const [a, b] = (counts ?? '').split(/\s+/).map(Number);
      ahead = a || 0;
      behind = b || 0;
    }
    const remotes = lines(remotesOut);
    const webRemote = this.pickRemote(remotes, upstream);
    const remoteUrl = webRemote ? await this.opt(root, ['remote', 'get-url', webRemote]) : null;
    return {
      isRepo: true,
      root,
      branch: branch || null,
      head: head ?? '',
      branches: lines(heads),
      // A symref line (origin/HEAD → origin/main) is a pointer, not a branch.
      remoteBranches: lines(remoteHeads)
        .filter((l) => !l.split('\t')[1])
        .map((l) => l.split('\t')[0]!),
      remotes,
      upstream: upstream || null,
      ahead,
      behind,
      changes: parseStatus(status),
      webUrl: remoteUrl ? remoteToWebUrl(remoteUrl) : null,
    };
  }

  /**
   * Current branch of each folder, cheaply (no status): the branch name, the short hash when HEAD is
   * detached, or null outside a repository / without git. At most 6 git processes at a time.
   */
  async branches(dirs: Record<string, string>): Promise<Record<string, string | null>> {
    const out: Record<string, string | null> = {};
    const ids = Object.keys(dirs);
    if (!findGit(this.deps)) {
      for (const id of ids) out[id] = null;
      return out;
    }
    let next = 0;
    const worker = async () => {
      while (next < ids.length) {
        const id = ids[next++]!;
        const dir = dirs[id]!;
        try {
          out[id] = (await this.opt(dir, ['symbolic-ref', '--quiet', '--short', 'HEAD'])) || (await this.opt(dir, ['rev-parse', '--short', 'HEAD'])) || null;
        } catch {
          out[id] = null;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, ids.length) }, worker));
    return out;
  }

  /** The remote of the upstream, else `origin`, else the only/first one. */
  private pickRemote(remotes: string[], upstream: string | null): string | null {
    const fromUpstream = upstream && remotes.find((r) => upstream.startsWith(`${r}/`));
    return fromUpstream || (remotes.includes('origin') ? 'origin' : (remotes[0] ?? null));
  }

  private async repo(dir: string): Promise<Extract<GitInfo, { isRepo: true }>> {
    const info = await this.info(dir);
    if (!info.isRepo) {
      throw new AppError('GIT_FAILED', info.reason === 'no-git' ? 'Git is not installed on this computer.' : 'This folder is not a Git repository.');
    }
    return info;
  }

  async checkout(dir: string, branch: string): Promise<string> {
    const info = await this.repo(dir);
    if (!info.branches.includes(branch)) throw new AppError('INVALID_INPUT', `There is no local branch named ${branch}.`);
    if (info.branch === branch) return `Already on ${branch}.`;
    // No --force: git stops when uncommitted changes would be overwritten, so nothing is lost.
    await this.ok(info.root, ['checkout', branch, '--']);
    return `Switched to ${branch}.`;
  }

  async createBranch(dir: string, name: string, from: string): Promise<string> {
    const info = await this.repo(dir);
    name = name.trim();
    from = from.trim();
    if (!name) throw new AppError('INVALID_INPUT', 'Enter a branch name.');
    const valid = await this.run(info.root, ['check-ref-format', '--branch', name]);
    if (valid.code !== 0 || name.startsWith('-')) throw new AppError('INVALID_INPUT', `"${name}" is not a valid branch name.`);
    if (info.branches.includes(name)) throw new AppError('INVALID_INPUT', `A branch named ${name} already exists.`);
    if (from.startsWith('-')) throw new AppError('INVALID_INPUT', `"${from}" is not a valid starting point.`);

    // A remote branch (origin/…) may be newer on the server or not known yet: fetch that remote first.
    const remote = info.remotes.find((r) => from.startsWith(`${r}/`));
    if (remote) await this.ok(info.root, ['fetch', '--prune', remote], { timeout: NETWORK_MS });

    const start = from || 'HEAD';
    const exists = await this.run(info.root, ['rev-parse', '--verify', '--quiet', `${start}^{commit}`]);
    if (exists.code !== 0) throw new AppError('INVALID_INPUT', `Cannot find ${from || 'the current commit'} to branch from.`);
    // --no-track: the first push then creates origin/<name> instead of pushing to the branch it came from.
    await this.ok(info.root, ['checkout', '--no-track', '-b', name, start]);
    return `Created ${name}${from ? ` from ${from}` : ''} and switched to it.`;
  }

  async pull(dir: string): Promise<string> {
    const info = await this.repo(dir);
    if (!info.branch) throw new AppError('GIT_FAILED', 'Not on a branch (detached HEAD), so there is nothing to pull into.');
    if (!info.upstream) throw new AppError('GIT_FAILED', `${info.branch} has no remote branch yet. Push it first.`);
    const r = await this.run(info.root, ['pull', '--ff-only'], { timeout: NETWORK_MS });
    if (r.code !== 0) {
      const msg = gitMessage(r.stderr, r.stdout);
      if (/fast-forward|diverg/i.test(msg)) {
        throw new AppError('GIT_FAILED', `${info.branch} and ${info.upstream} have both changed. Merge or rebase them yourself in a terminal; nothing was changed.`);
      }
      throw new AppError('GIT_FAILED', msg);
    }
    return /up to date/i.test(r.stdout) ? `${info.branch} is already up to date.` : `Pulled ${info.upstream} into ${info.branch}.`;
  }

  async push(dir: string): Promise<string> {
    const info = await this.repo(dir);
    if (!info.branch) throw new AppError('GIT_FAILED', 'Not on a branch (detached HEAD), so there is nothing to push.');
    if (info.upstream) {
      await this.ok(info.root, ['push'], { timeout: NETWORK_MS });
      return `Pushed ${info.branch} to ${info.upstream}.`;
    }
    const remote = this.pickRemote(info.remotes, null);
    if (!remote) throw new AppError('GIT_FAILED', 'This repository has no remote to push to.');
    await this.ok(info.root, ['push', '--set-upstream', remote, `HEAD:refs/heads/${info.branch}`], { timeout: NETWORK_MS });
    return `Pushed ${info.branch} to ${remote}/${info.branch} and set it as upstream.`;
  }

  async fetch(dir: string): Promise<string> {
    const info = await this.repo(dir);
    if (info.remotes.length === 0) throw new AppError('GIT_FAILED', 'This repository has no remotes to fetch from.');
    await this.ok(info.root, ['fetch', '--all', '--prune'], { timeout: NETWORK_MS });
    return info.remotes.length === 1 ? `Fetched ${info.remotes[0]}.` : `Fetched ${info.remotes.length} remotes.`;
  }

  async commit(dir: string, message: string, paths: string[] | null): Promise<string> {
    const info = await this.repo(dir);
    if (!message.trim()) throw new AppError('INVALID_INPUT', 'Enter a commit message.');
    if (info.changes.length === 0) throw new AppError('GIT_FAILED', 'There are no changes to commit.');
    if (paths) {
      // Only paths that are actually changed (renames bring their old path along).
      const known = new Map(info.changes.map((c) => [c.path, c]));
      const picked = paths.filter((p) => known.has(p));
      if (picked.length === 0) throw new AppError('INVALID_INPUT', 'Choose at least one changed file.');
      const all = picked.flatMap((p) => [p, ...(known.get(p)!.from ? [known.get(p)!.from!] : [])]);
      const input = all.join('\0');
      const literal = { GIT_LITERAL_PATHSPECS: '1' };
      await this.ok(info.root, ['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'], { input, env: literal });
      await this.ok(info.root, ['commit', '-m', message, '--pathspec-from-file=-', '--pathspec-file-nul'], { input, env: literal, timeout: NETWORK_MS });
    } else {
      await this.ok(info.root, ['add', '-A']);
      // Hooks (lint, tests) may run here, so allow them time.
      await this.ok(info.root, ['commit', '-m', message], { timeout: NETWORK_MS });
    }
    const head = (await this.opt(info.root, ['rev-parse', '--short', 'HEAD'])) ?? '';
    return `Committed ${head}: ${message.split('\n')[0]}`;
  }

  async history(dir: string, limit = 300): Promise<GitCommit[]> {
    const info = await this.repo(dir);
    if (!info.head) return [];
    const out = await this.ok(info.root, ['log', `-n${limit}`, '--date=format-local:%Y-%m-%d %H:%M', `--pretty=format:${LOG_FORMAT}`]);
    return parseLog(out);
  }

  async webUrl(dir: string): Promise<string> {
    const info = await this.repo(dir);
    if (info.remotes.length === 0) throw new AppError('GIT_FAILED', 'This repository has no remote.');
    if (!info.webUrl) throw new AppError('GIT_FAILED', 'The remote address is not a web address that can be opened in a browser.');
    return info.webUrl;
  }
}

const lines = (s: string | null) => (s ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
