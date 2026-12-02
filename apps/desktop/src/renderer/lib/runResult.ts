import type { LaunchPreview, ResolvedProfile, RunResult, SessionView } from '@devpanel/shared';

/** What the UI must do in response to a RunResult (Flow 2). */
export type RunUiAction =
  | { type: 'showSession'; session: SessionView }
  | { type: 'chooseProfile'; candidates: ResolvedProfile[] }
  | { type: 'createProfile' }
  | { type: 'approve'; token: string; preview: LaunchPreview };

export function mapRunResult(result: RunResult): RunUiAction {
  switch (result.kind) {
    case 'started':
    case 'focused':
      return { type: 'showSession', session: result.session };
    case 'needsChoice':
      return { type: 'chooseProfile', candidates: result.candidates };
    case 'needsProfile':
      return { type: 'createProfile' };
    case 'needsApproval':
      return { type: 'approve', token: result.approvalToken, preview: result.preview };
  }
}
