// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { LaunchPreview } from '@devpanel/shared';
import { ApprovalDialog } from './RunDialogs';

afterEach(cleanup);

const base: LaunchPreview = {
  folderId: 'f',
  profileId: 'dev',
  profileName: 'dev',
  source: 'auto',
  commandLine: 'pnpm run dev',
  cwd: '/p/tt-ui-lmp',
  env: { NODE_ENV: 'development' },
  provenance: { file: 'package.json', detail: 'next dev -p 3000' },
  previousCommand: null,
  previousDetail: null,
  reason: 'firstRun',
};

describe('ApprovalDialog', () => {
  it('first run shows command, cwd, env, source file and script body', () => {
    render(<ApprovalDialog state={{ token: 't', preview: base }} />);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('pnpm run dev')).toBeTruthy();
    expect(within(dialog).getByText('/p/tt-ui-lmp')).toBeTruthy();
    expect(within(dialog).getByText('NODE_ENV=development')).toBeTruthy();
    expect(within(dialog).getByText('package.json')).toBeTruthy();
    expect(within(dialog).getByText('next dev -p 3000')).toBeTruthy();
    expect(within(dialog).queryByTestId('diff')).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Run and remember' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Run once' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeTruthy();
  });

  it('changed shows a before/after diff of command and script body (AC-6)', () => {
    const preview: LaunchPreview = {
      ...base,
      reason: 'changed',
      previousCommand: 'pnpm run dev:old',
      previousDetail: 'next dev',
    };
    render(<ApprovalDialog state={{ token: 't', preview }} />);
    const dialog = screen.getByRole('dialog');
    const diffs = within(dialog).getAllByTestId('diff');
    expect(diffs).toHaveLength(2);
    expect(within(dialog).getByText('pnpm run dev:old')).toBeTruthy();
    expect(within(dialog).getByText('pnpm run dev')).toBeTruthy();
    expect(within(dialog).getByText('next dev')).toBeTruthy();
    expect(within(dialog).getByText('next dev -p 3000')).toBeTruthy();
    expect(within(dialog).getAllByText('Before').length).toBe(2);
    expect(within(dialog).getAllByText('After').length).toBe(2);
  });
});
