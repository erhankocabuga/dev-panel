import { CopyChip } from '../components/CopyChip';
import { useEffect, useId, useMemo, useState } from 'react';
import type { GitChange, GitCommit, GitInfo } from '@devpanel/shared';
import { en } from '../i18n/en';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import { runGit } from '../actions/gitFlow';
import { branchFromClipboard } from '../lib/branchName';
import { humanError } from '../lib/errors';
import { useFolders } from '../stores/folders';
import { useGit, type GitDialogKind } from '../stores/git';

const t = en.git;
type Repo = Extract<GitInfo, { isRepo: true }>;

const inputCls = 'w-full rounded-lg border border-line-strong bg-bg px-2.5 py-1.5 text-[13px] outline-none focus:border-accent';

/** The open git dialog, if any (rendered once at app level). */
export function GitDialog({ kind, folderId }: { kind: GitDialogKind; folderId: string }) {
  const info = useGit((s) => s.info[folderId]);
  const name = useFolders((s) => s.folders.find((f) => f.id === folderId)?.name ?? '');
  const close = () => useGit.getState().closeDialog();

  // Each dialog shows current data, not what the menu saw.
  useEffect(() => {
    void useGit.getState().load(folderId);
  }, [folderId, kind]);

  if (!info?.isRepo) {
    return (
      <Dialog title={name} onClose={close} width="max-w-md">
        <p className="text-muted">{info ? t.notRepoHint : t.loading}</p>
      </Dialog>
    );
  }
  const props = { folderId, info, name, close };
  if (kind === 'create') return <CreateBranchDialog {...props} />;
  if (kind === 'commit') return <CommitDialog {...props} />;
  if (kind === 'changes') return <ChangesDialog {...props} />;
  return <HistoryDialog {...props} />;
}

interface Props {
  folderId: string;
  info: Repo;
  name: string;
  close(): void;
}

function CreateBranchDialog({ folderId, info, name, close }: Props) {
  const c = t.create;
  const ids = { name: useId(), from: useId(), list: useId() };
  const [branch, setBranch] = useState('');
  const [from, setFrom] = useState(info.branch ?? info.head);
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  // The clipboard is only read to offer a suggestion; nothing is filled in until it is clicked.
  useEffect(() => {
    let alive = true;
    window.dl.app
      .clipboardRead()
      .then((clip) => alive && setSuggestion(branchFromClipboard(clip)))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const remote = info.remotes.find((r) => from.trim().startsWith(`${r}/`));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!branch.trim() || working) return;
    setWorking(true);
    // On failure the dialog stays open (the toast says why) so the name can be fixed.
    const ok = await runGit(folderId, t.pending.create(branch.trim()), () => window.dl.git.createBranch(folderId, branch.trim(), from.trim()));
    setWorking(false);
    if (ok) close();
  }

  return (
    <Dialog
      title={`${c.title} · ${name}`}
      onClose={close}
      width="max-w-lg"
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {en.common.cancel}
          </Button>
          <Button variant="primary" type="submit" form="git-create-branch" disabled={!branch.trim() || working}>
            {working && <Icon name="spinner" size={14} className="animate-spin" />}
            {c.submit}
          </Button>
        </>
      }
    >
      <form id="git-create-branch" onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
        <div>
          <label htmlFor={ids.name} className="mb-1 block text-[13px] font-medium">
            {c.name}
          </label>
          <input
            id={ids.name}
            data-autofocus
            className={`${inputCls} font-mono`}
            value={branch}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setBranch(e.target.value)}
            placeholder="feature/PROJ-123-short-description"
          />
          {suggestion && suggestion !== branch && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted">
              <span>{c.suggestion}</span>
              <button
                type="button"
                title={c.useSuggestion(suggestion)}
                onClick={() => setBranch(suggestion)}
                className="max-w-full truncate rounded-md border border-accent/40 bg-accent/10 px-2 py-0.5 font-mono text-[12px] text-accent-text hover:bg-accent/20"
              >
                {suggestion}
              </button>
            </div>
          )}
        </div>
        <div>
          <label htmlFor={ids.from} className="mb-1 block text-[13px] font-medium">
            {c.from}
          </label>
          <input id={ids.from} list={ids.list} className={`${inputCls} font-mono`} value={from} spellCheck={false} autoComplete="off" onChange={(e) => setFrom(e.target.value)} />
          <datalist id={ids.list}>
            {[...info.branches, ...info.remoteBranches].map((b) => (
              <option key={b} value={b} />
            ))}
          </datalist>
          <p className="mt-1 text-xs text-muted">{remote ? c.fromRemote(remote) : c.fromHint}</p>
        </div>
        <p className="text-xs text-muted">{c.after}</p>
      </form>
    </Dialog>
  );
}

const KIND_STYLE: Record<GitChange['kind'], { letter: string; cls: string }> = {
  added: { letter: 'A', cls: 'text-ok' },
  untracked: { letter: 'U', cls: 'text-ok' },
  modified: { letter: 'M', cls: 'text-warn' },
  renamed: { letter: 'R', cls: 'text-accent-text' },
  deleted: { letter: 'D', cls: 'text-danger' },
  conflicted: { letter: '!', cls: 'text-danger' },
};

function ChangeLine({ change }: { change: GitChange }) {
  const k = KIND_STYLE[change.kind];
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span title={t.kinds[change.kind]} className={`w-4 shrink-0 text-center font-mono text-[12px] font-semibold ${k.cls}`}>
        {k.letter}
      </span>
      <span className="min-w-0 truncate font-mono text-[12.5px]" title={change.from ? `${change.from} → ${change.path}` : change.path}>
        {change.from ? <span className="text-muted">{change.from} → </span> : null}
        {change.path}
      </span>
    </span>
  );
}

function summary(changes: GitChange[]): string {
  const order: GitChange['kind'][] = ['added', 'untracked', 'modified', 'renamed', 'deleted', 'conflicted'];
  return t.changesDialog.summary(
    order
      .map((k) => [k, changes.filter((c) => c.kind === k).length] as const)
      .filter(([, n]) => n > 0)
      .map(([k, n]) => `${n} ${t.kinds[k].toLowerCase()}`),
  );
}

function CommitDialog({ folderId, info, name, close }: Props) {
  const c = t.commitDialog;
  const msgId = useId();
  const [message, setMessage] = useState('');
  const [picked, setPicked] = useState<Set<string>>(() => new Set(info.changes.map((ch) => ch.path)));
  const [working, setWorking] = useState(false);
  // Files that appear after the dialog opened (refresh) start selected; ones that vanished drop out.
  const paths = useMemo(() => info.changes.map((ch) => ch.path), [info.changes]);
  const [seen, setSeen] = useState(() => new Set(paths));
  useEffect(() => {
    const fresh = paths.filter((p) => !seen.has(p));
    if (fresh.length) {
      setPicked((s) => new Set([...s, ...fresh]));
      setSeen(new Set(paths));
    }
  }, [paths, seen]);
  const chosen = paths.filter((p) => picked.has(p));
  const allPicked = chosen.length === paths.length;

  async function submit() {
    if (!message.trim() || chosen.length === 0 || working) return;
    setWorking(true);
    const ok = await runGit(folderId, t.pending.commit, () => window.dl.git.commit(folderId, message.trim(), allPicked ? null : chosen));
    setWorking(false);
    if (ok) close();
  }

  const toggle = (p: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });

  return (
    <Dialog
      title={`${c.title} · ${name}`}
      onClose={close}
      width="max-w-2xl"
      footer={
        <>
          <span className="mr-auto text-xs text-muted">{c.shortcut}</span>
          <Button variant="ghost" onClick={close}>
            {en.common.cancel}
          </Button>
          <Button variant="primary" disabled={!message.trim() || chosen.length === 0 || working} onClick={() => void submit()}>
            {working && <Icon name="spinner" size={14} className="animate-spin" />}
            {c.submit(chosen.length)}
          </Button>
        </>
      }
    >
      {paths.length === 0 ? (
        <p className="text-muted">{c.none}</p>
      ) : (
        <div className="flex flex-col gap-3">
          <div>
            <label htmlFor={msgId} className="mb-1 flex items-center justify-between text-[13px] font-medium">
              <span>{c.message}</span>
              {info.branch && <span className="font-mono text-xs font-normal text-muted">{c.onBranch(info.branch)}</span>}
            </label>
            <textarea
              id={msgId}
              data-autofocus
              rows={3}
              className={`${inputCls} resize-y`}
              placeholder={c.placeholder}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void submit();
                }
              }}
            />
          </div>
          <div className="rounded-lg border border-line">
            <label className="flex items-center gap-2.5 border-b border-line px-3 py-2 text-[13px]">
              <input type="checkbox" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(paths))} />
              <span className="font-medium">{c.all}</span>
              <span className="ml-auto text-xs text-muted">{c.files(chosen.length, paths.length)}</span>
            </label>
            <ul className="max-h-72 overflow-y-auto py-1">
              {info.changes.map((ch) => (
                <li key={ch.path}>
                  <label className="flex cursor-pointer items-center gap-2.5 px-3 py-1 hover:bg-hover">
                    <input type="checkbox" checked={picked.has(ch.path)} onChange={() => toggle(ch.path)} aria-label={ch.path} />
                    <ChangeLine change={ch} />
                  </label>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </Dialog>
  );
}

function ChangesDialog({ folderId, info, name, close }: Props) {
  const c = t.changesDialog;
  const loading = useGit((s) => s.loading[folderId]);
  return (
    <Dialog
      title={`${c.title} · ${name}`}
      onClose={close}
      width="max-w-2xl"
      footer={
        <>
          <span className="mr-auto text-xs text-muted">{info.changes.length > 0 ? summary(info.changes) : ''}</span>
          <Button variant="ghost" disabled={loading} onClick={() => void useGit.getState().load(folderId)}>
            <Icon name="refresh" size={14} className={loading ? 'animate-spin' : ''} />
            {c.refresh}
          </Button>
          <Button variant="primary" disabled={info.changes.length === 0} onClick={() => useGit.getState().openDialog('commit', folderId)}>
            {c.commit}
          </Button>
        </>
      }
    >
      {info.changes.length === 0 ? (
        <p className="text-muted">{c.empty}</p>
      ) : (
        <ul aria-label={c.title} className="-mx-1 flex flex-col">
          {info.changes.map((ch) => (
            <li key={ch.path} className="rounded-md px-1 py-1 hover:bg-hover">
              <ChangeLine change={ch} />
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

const HISTORY_COLS = 'grid grid-cols-[8.5rem_7.5rem_10rem_minmax(0,1fr)] gap-3';

function HistoryDialog({ folderId, name, close }: Props) {
  const c = t.historyDialog;
  const [commits, setCommits] = useState<GitCommit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    window.dl.git
      .history(folderId)
      .then(setCommits)
      .catch((err: unknown) => setError(humanError(err)));
  }, [folderId]);

  return (
    <Dialog
      title={`${c.title} · ${name}`}
      onClose={close}
      width="max-w-5xl"
      footer={
        <>
          {commits && commits.length > 0 && <span className="mr-auto text-xs text-muted">{c.limit(commits.length)}</span>}
          <Button variant="ghost" onClick={close}>
            {en.common.close}
          </Button>
        </>
      }
    >
      {error ? (
        <p role="alert" className="text-danger">
          {error}
        </p>
      ) : !commits ? (
        <p className="text-muted">{en.common.loading}</p>
      ) : commits.length === 0 ? (
        <p className="text-muted">{c.empty}</p>
      ) : (
        <div className="-mx-1">
          <div role="row" className={`${HISTORY_COLS} sticky -top-3 z-10 border-b border-line bg-pop px-1 pb-1.5 pt-1 text-[11.5px] font-semibold uppercase tracking-wide text-muted`}>
            <span role="columnheader">{c.cols.date}</span>
            <span role="columnheader">{c.cols.hash}</span>
            <span role="columnheader">{c.cols.author}</span>
            <span role="columnheader">{c.cols.message}</span>
          </div>
          <ol aria-label={c.title} className="mt-1 font-mono text-[12.5px]">
            {commits.map((cm) => (
              <li key={cm.hash} className={`${HISTORY_COLS} items-center whitespace-nowrap rounded-md px-1 py-0.5 hover:bg-hover`}>
                <span className="text-muted">{cm.date}</span>
                <span className="flex min-w-0">
                  <CopyChip text={cm.hash} label={c.copyHash} copied={c.hashCopied(cm.hash)} className="text-[12.5px]" />
                </span>
                <span className="truncate text-muted" title={cm.author}>
                  {cm.author}
                </span>
                <span className="truncate font-sans text-[13px]" title={cm.subject}>
                  {cm.subject}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </Dialog>
  );
}
