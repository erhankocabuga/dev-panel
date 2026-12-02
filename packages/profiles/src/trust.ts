import type { TrustRecord } from './schemas.js';

export interface TrustApproval {
  folderId: string;
  folderRealPath: string;
  profileId: string;
  fingerprint: string;
  approvedCommand: string;
  approvedDetail: string | null;
}

/** Replaces the record with the same folderRealPath + profileId key; returns a new array. */
export function recordTrust(records: readonly TrustRecord[], a: TrustApproval, now: Date | string): TrustRecord[] {
  const rec: TrustRecord = { ...a, approvedAt: typeof now === 'string' ? now : now.toISOString() };
  return [...records.filter((r) => !(r.folderRealPath === a.folderRealPath && r.profileId === a.profileId)), rec];
}
