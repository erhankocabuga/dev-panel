import { describe, expect, it } from 'vitest';
import type { ResolvedProfile, RunResult, SessionView } from '@devpanel/shared';
import { mapRunResult } from './runResult';
import { humanError } from './errors';

const session: SessionView = {
  id: 's1',
  title: 't',
  folderId: 'f',
  profileId: 'p',
  state: 'running',
  activity: 'idle',
  exitCode: null,
  createdAt: '',
  endedAt: null,
  error: null,
  connection: 'connected',
};

describe('mapRunResult', () => {
  it('started and focused show the session', () => {
    expect(mapRunResult({ kind: 'started', session })).toEqual({ type: 'showSession', session });
    expect(mapRunResult({ kind: 'focused', session })).toEqual({ type: 'showSession', session });
  });

  it('needsChoice opens the choice dialog', () => {
    const candidates = [{ id: 'a' }] as ResolvedProfile[];
    expect(mapRunResult({ kind: 'needsChoice', candidates })).toEqual({ type: 'chooseProfile', candidates });
  });

  it('needsProfile opens the profile editor', () => {
    expect(mapRunResult({ kind: 'needsProfile' })).toEqual({ type: 'createProfile' });
  });

  it('needsApproval opens the approval dialog with token and preview', () => {
    const r = { kind: 'needsApproval', approvalToken: 'tok', preview: { commandLine: 'x' } } as RunResult;
    expect(mapRunResult(r)).toMatchObject({ type: 'approve', token: 'tok' });
  });
});

describe('humanError', () => {
  it('maps error codes to human text', () => {
    expect(humanError({ code: 'CWD_MISSING', message: 'x' })).toContain('working directory');
    expect(humanError({ code: 'IDE_NOT_FOUND', message: 'IDE_NOT_FOUND' })).toContain('Settings');
  });
  it('falls back to the message', () => {
    expect(humanError(new Error('boom'))).toBe('boom');
  });
});
