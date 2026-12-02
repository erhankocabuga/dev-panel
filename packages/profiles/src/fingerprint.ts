import type { CommandSpec } from '@devpanel/shared';
import { canonicalJson, sha256Hex } from '@devpanel/shared/node';

export interface FingerprintInput {
  command: CommandSpec;
  cwd: string;
  env: Record<string, string>;
  /** Auto Node profiles: provenance.detail (script body). */
  sourceDetail: string | null;
}

export function fingerprint(input: FingerprintInput): string {
  return 'sha256:' + sha256Hex(canonicalJson({
    command: input.command,
    cwd: input.cwd,
    env: input.env,
    sourceDetail: input.sourceDetail,
  }));
}
