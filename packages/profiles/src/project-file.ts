import type { Platform, ProfileKind } from '@devpanel/shared';
import { ProjectFileProfile } from './schemas.js';
import { MAX_PROJECT_FILE_BYTES, validateEnv, validateRelativeCwd, validateShellLine } from './validation.js';

export interface FileProfile {
  id: string;
  name: string;
  kind: ProfileKind;
  /** Shell line for the current platform; null when no entry exists for it. */
  line: string | null;
  cwd: string;
  env: Record<string, string>;
  available: boolean;
}

export interface ParsedProjectFile {
  profiles: FileProfile[];
  defaultProfile: string | null;
  warnings: string[];
}

export function parseProjectFile(text: string | null, platform: Platform): ParsedProjectFile {
  const out: ParsedProjectFile = { profiles: [], defaultProfile: null, warnings: [] };
  if (text === null) return out;
  if (new TextEncoder().encode(text).length > MAX_PROJECT_FILE_BYTES) {
    out.warnings.push('.devpanel.json is larger than 256 KB and was ignored');
    return out;
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    out.warnings.push('.devpanel.json is not valid JSON');
    return out;
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    out.warnings.push('.devpanel.json must be a JSON object');
    return out;
  }
  const root = json as Record<string, unknown>;
  if (root['version'] !== 1) {
    out.warnings.push(`.devpanel.json has unsupported version '${String(root['version'])}'`);
    return out;
  }
  if (typeof root['defaultProfile'] === 'string') out.defaultProfile = root['defaultProfile'];
  if (!Array.isArray(root['profiles'])) {
    out.warnings.push('.devpanel.json has no valid "profiles" array');
    return out;
  }
  const seen = new Set<string>();
  for (const [i, raw] of root['profiles'].entries()) {
    const rawId = (raw as { id?: unknown } | null)?.id;
    const label = typeof rawId === 'string' ? `'${rawId}'` : `#${i + 1}`;
    const parsed = ProjectFileProfile.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      out.warnings.push(`Profile ${label} skipped: invalid ${issue?.path.join('.') || 'definition'}`);
      continue;
    }
    const p = parsed.data;
    if (seen.has(p.id)) {
      out.warnings.push(`Profile '${p.id}' skipped: duplicate id`);
      continue;
    }
    const cwd = p.cwd ?? '.';
    const cwdCheck = validateRelativeCwd(cwd);
    if (!cwdCheck.ok) {
      out.warnings.push(`Profile '${p.id}' skipped: ${cwdCheck.reason}`);
      continue;
    }
    const env = p.env ?? {};
    const envCheck = validateEnv(env);
    if (!envCheck.ok) {
      out.warnings.push(`Profile '${p.id}' skipped: ${envCheck.reason}`);
      continue;
    }
    const line = typeof p.command === 'string' ? p.command : (p.command[platform] ?? null);
    if (line !== null) {
      const lineCheck = validateShellLine(line);
      if (!lineCheck.ok) {
        out.warnings.push(`Profile '${p.id}' skipped: ${lineCheck.reason}`);
        continue;
      }
    }
    seen.add(p.id);
    out.profiles.push({ id: p.id, name: p.name, kind: p.kind, line, cwd, env, available: line !== null });
  }
  return out;
}
