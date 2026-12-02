import type { GitInfo } from '@devpanel/shared';
import type { MenuItem } from '../components/Menu';
import { en } from '../i18n/en';
import { checkoutBranch, copyText, fetchAll, openRemote, pull, push } from '../actions/gitFlow';
import { useGit } from '../stores/git';

const t = en.git;

/**
 * The "Git" entry of a project's menu. `info` is what was last read (it is read again whenever the
 * menu opens); undefined while the first read is still running.
 */
export function gitMenuItem(folderId: string, info: GitInfo | undefined, busy?: string): MenuItem {
  if (!info) return { label: t.menu, submenu: [{ label: t.loading, text: true }] };
  if (!info.isRepo) {
    return {
      label: info.reason === 'no-git' ? t.noGit : t.notRepo,
      title: info.reason === 'no-git' ? t.noGitHint : t.notRepoHint,
      disabled: true,
    };
  }
  if (busy) return { label: t.busy(busy), disabled: true };

  const dialog = (kind: Parameters<ReturnType<typeof useGit.getState>['openDialog']>[0]) => () => useGit.getState().openDialog(kind, folderId);
  const name = info.branch ?? t.detached(info.head);
  const changes = info.changes.length;

  return {
    label: t.menu,
    hint: info.branch ?? info.head,
    submenu: [
      {
        label: t.currentBranch,
        submenu: [
          { label: name, text: true, mono: true },
          {
            label: t.copyBranch,
            disabled: !info.branch && !info.head,
            onSelect: () => void copyText(info.branch ?? info.head, t.branchCopied(info.branch ?? info.head)),
          },
        ],
      },
      {
        label: t.checkout,
        submenu:
          info.branches.length > 0
            ? info.branches.map((b) => ({ label: b, mono: true, checked: b === info.branch, onSelect: () => b !== info.branch && checkoutBranch(folderId, b) }))
            : [{ label: t.noBranches, text: true }],
      },
      { label: t.createBranch, onSelect: dialog('create'), separator: true },
      { label: t.pull, hint: t.behind(info.behind), disabled: !info.branch || !info.upstream, title: !info.upstream ? `${name} has no remote branch yet` : undefined, onSelect: () => pull(folderId) },
      { label: t.push, hint: t.ahead(info.ahead), disabled: !info.branch || info.remotes.length === 0, onSelect: () => push(folderId) },
      { label: t.fetch, disabled: info.remotes.length === 0, onSelect: () => fetchAll(folderId), separator: true },
      { label: t.commit, hint: t.count(changes), disabled: changes === 0, onSelect: dialog('commit') },
      { label: t.changes, hint: t.count(changes), onSelect: dialog('changes') },
      { label: t.history, disabled: !info.head, onSelect: dialog('history'), separator: true },
      { label: t.openRemote, disabled: !info.webUrl, title: info.webUrl ?? t.noRemote, onSelect: () => openRemote(folderId) },
    ],
  };
}
