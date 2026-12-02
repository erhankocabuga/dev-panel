import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GitService, gitMessage, parseLog, parseStatus, remoteToWebUrl } from './git-service';

describe('remoteToWebUrl', () => {
  it.each([
    ['git@github.com:owner/repo.git', 'https://github.com/owner/repo'],
    ['https://github.com/owner/repo.git', 'https://github.com/owner/repo'],
    ['https://user:token@github.com/owner/repo.git/', 'https://github.com/owner/repo'],
    ['ssh://git@gitlab.com:2222/group/sub/repo.git', 'https://gitlab.com/group/sub/repo'],
    ['git@bitbucket.org:team/repo.git', 'https://bitbucket.org/team/repo'],
    ['https://erhan@bitbucket.org/team/repo.git', 'https://bitbucket.org/team/repo'],
    ['ssh://git@ssh.github.com:443/owner/repo.git', 'https://github.com/owner/repo'],
    ['git@ssh.dev.azure.com:v3/org/proj/repo', 'https://dev.azure.com/org/proj/_git/repo'],
    ['https://git.example.com:8443/a/b.git', 'https://git.example.com:8443/a/b'],
    ['git://example.org/a/b.git', 'https://example.org/a/b'],
  ])('%s', (input, out) => expect(remoteToWebUrl(input)).toBe(out));

  it.each(['/srv/git/repo.git', 'C:\\repos\\x', 'file:///srv/repo', ''])('not a web address: %s', (input) => expect(remoteToWebUrl(input)).toBeNull());
});

describe('parsers', () => {
  it('status', () => {
    const out = [' M src/a.ts', 'A  new.ts', ' D gone.ts', 'R  b2.ts', 'b.ts', '?? note.md', 'UU both.ts', ''].join('\0');
    expect(parseStatus(out)).toEqual([
      { path: 'src/a.ts', kind: 'modified' },
      { path: 'new.ts', kind: 'added' },
      { path: 'gone.ts', kind: 'deleted' },
      { path: 'b2.ts', from: 'b.ts', kind: 'renamed' },
      { path: 'note.md', kind: 'untracked' },
      { path: 'both.ts', kind: 'conflicted' },
    ]);
  });
  it('log keeps 11 hash characters', () => {
    expect(parseLog('0123456789abcdef\x1f2026-11-27 10:00\x1fAda\x1fFix it\x1e\n')).toEqual([
      { hash: '0123456789a', date: '2026-11-27 10:00', author: 'Ada', subject: 'Fix it' },
    ]);
  });
  it('error message drops hints and prefixes', () => {
    expect(gitMessage('hint: try this\nfatal: not a git repository\n')).toBe('not a git repository');
  });
});

let hasGit = true;
try {
  execFileSync('git', ['--version']);
} catch {
  hasGit = false;
}

describe.skipIf(!hasGit)('GitService on a real repository', () => {
  let dir: string;
  let remote: string;
  const svc = new GitService({ platform: process.platform, which: () => 'git' });
  const sh = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  const env = { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' };

  beforeAll(() => {
    Object.assign(process.env, env);
    const base = mkdtempSync(join(tmpdir(), 'dp-git-'));
    remote = join(base, 'remote.git');
    dir = join(base, 'work dir');
    mkdirSync(dir);
    execFileSync('git', ['init', '--bare', '-b', 'main', remote]);
    sh('init', '-b', 'main');
    sh('remote', 'add', 'origin', 'git@github.com:me/app.git');
    writeFileSync(join(dir, 'a.txt'), 'a');
    sh('add', '.');
    sh('commit', '-m', 'first');
  });
  afterAll(() => rmSync(join(dir, '..'), { recursive: true, force: true }));

  it('not a repository', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'dp-plain-'));
    expect(await svc.info(plain)).toEqual({ isRepo: false, reason: 'not-repo' });
    rmSync(plain, { recursive: true });
  });

  it('branches: name per folder, null outside a repository', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'dp-plain-'));
    expect(await svc.branches({ r: dir, p: plain })).toEqual({ r: 'main', p: null });
    rmSync(plain, { recursive: true });
  });

  it('reads branch, changes and web address', async () => {
    writeFileSync(join(dir, 'a.txt'), 'changed');
    writeFileSync(join(dir, 'b.txt'), 'new');
    const info = await svc.info(join(dir));
    expect(info).toMatchObject({ isRepo: true, branch: 'main', branches: ['main'], remotes: ['origin'], upstream: null, webUrl: 'https://github.com/me/app' });
    if (!info.isRepo) return;
    expect(info.changes).toEqual([
      { path: 'a.txt', kind: 'modified' },
      { path: 'b.txt', kind: 'untracked' },
    ]);
  });

  it('commits only the chosen files, then all', async () => {
    expect(await svc.commit(dir, 'only b', ['b.txt'])).toMatch(/^Committed \w+: only b$/);
    expect(sh('show', '--name-only', '--format=', 'HEAD')).toBe('b.txt');
    unlinkSync(join(dir, 'b.txt'));
    expect(await svc.commit(dir, 'rest', null)).toContain('rest');
    expect(sh('status', '--porcelain')).toBe('');
    const log = await svc.history(dir);
    expect(log.map((c) => c.subject)).toEqual(['rest', 'only b', 'first']);
    expect(log[0]!.hash).toHaveLength(11);
  });

  it('creates and checks out branches; refuses bad names and duplicates', async () => {
    expect(await svc.createBranch(dir, 'feature/X-1-thing', 'main')).toContain('switched');
    expect(sh('branch', '--show-current')).toBe('feature/X-1-thing');
    await expect(svc.createBranch(dir, 'bad..name', 'main')).rejects.toThrow(/not a valid branch name/);
    await expect(svc.createBranch(dir, 'main', 'main')).rejects.toThrow(/already exists/);
    expect(await svc.checkout(dir, 'main')).toBe('Switched to main.');
    await expect(svc.checkout(dir, 'nope')).rejects.toThrow(/no local branch/);
  });

  it('checkout keeps uncommitted work and git refuses to overwrite it', async () => {
    sh('checkout', 'feature/X-1-thing');
    writeFileSync(join(dir, 'a.txt'), 'on feature');
    sh('commit', '-am', 'feature edit');
    writeFileSync(join(dir, 'a.txt'), 'unsaved work');
    await expect(svc.checkout(dir, 'main')).rejects.toThrow(/overwritten/);
    expect(sh('branch', '--show-current')).toBe('feature/X-1-thing');
    sh('checkout', '--', 'a.txt');
  });

  it('push sets the upstream, pull fast-forwards, branch from origin/* fetches first', async () => {
    sh('remote', 'set-url', 'origin', remote);
    sh('checkout', 'main');
    expect(await svc.push(dir)).toBe('Pushed main to origin/main and set it as upstream.');
    expect(await svc.pull(dir)).toBe('main is already up to date.');
    expect(await svc.fetch(dir)).toBe('Fetched origin.');
    expect(await svc.createBranch(dir, 'from-remote', 'origin/main')).toBe('Created from-remote from origin/main and switched to it.');
    // --no-track: no upstream until the first push, which then goes to origin/from-remote.
    const info = await svc.info(dir);
    expect(info.isRepo && info.upstream).toBeNull();
    expect(await svc.push(dir)).toContain('origin/from-remote');
  });
});
