import type {
  CommandSpec, LaunchPreview, ProfileSource, ProfileSuggestion, ResolvedProfile, TrustState,
} from '@devpanel/shared';
import type { LaunchSpec } from '@devpanel/protocol';
import type { Platform } from '@devpanel/shared';
import { fingerprint } from './fingerprint.js';
import { parseProjectFile } from './project-file.js';
import type { TrustRecord, UserProfile } from './schemas.js';
import { joinCwd, validateArgv, validateEnv, validateRelativeCwd, validateShellLine } from './validation.js';

export interface FolderInput {
  folderId: string;
  folderName: string;
  folderRealPath: string;
  primaryAdapterId: string | null;
  suggestions: Record<string, ProfileSuggestion[]>;
  projectFileText: string | null;
  userProfiles: UserProfile[];
  userDefaultProfileId: string | null;
  trustRecords: TrustRecord[];
  reapproveAutoOnChange: boolean;
}

export type ResolveOutcome =
  | { kind: 'launch'; profile: ResolvedProfile; command: CommandSpec; cwd: string; env: Record<string, string>; fingerprint: string }
  | { kind: 'needsApproval'; profile: ResolvedProfile; preview: LaunchPreview; fingerprint: string; command: CommandSpec; cwd: string; env: Record<string, string> }
  | { kind: 'needsChoice'; candidates: ResolvedProfile[] }
  | { kind: 'needsProfile' }
  | { kind: 'invalid'; reason: string };

export interface ProfileEngineDeps {
  platform: Platform;
  renderCommand(cmd: CommandSpec): string;
}

interface Candidate {
  view: ResolvedProfile;
  command: CommandSpec;
  env: Record<string, string>;
  fingerprint: string;
  sourceDetail: string | null;
  /** Primary-adapter auto suggestion flagged defaultCandidate with high confidence. */
  autoDefaultCandidate: boolean;
}

export interface ProfileEngine {
  listProfiles(input: FolderInput): { profiles: ResolvedProfile[]; warnings: string[] };
  resolve(input: FolderInput, profileId?: string): ResolveOutcome;
  /** Preview for the approval dialog; null if the profile does not exist. Trusted profiles yield reason 'firstRun' with no previous command. */
  previewFor(input: FolderInput, profileId: string): LaunchPreview | null;
  buildLaunchSpec(input: FolderInput, profileId: string, absoluteCwd: string): LaunchSpec;
}

function commandIsValid(cmd: CommandSpec): string | null {
  const r = cmd.type === 'shell' ? validateShellLine(cmd.line) : validateArgv(cmd.file, cmd.args);
  return r.ok ? null : r.reason;
}

export function createProfileEngine(deps: ProfileEngineDeps): ProfileEngine {
  function lookupTrust(input: FolderInput, id: string): TrustRecord | undefined {
    return input.trustRecords.find((r) => r.folderRealPath === input.folderRealPath && r.profileId === id);
  }

  function trustOf(input: FolderInput, source: ProfileSource, id: string, fp: string): TrustState {
    if (source === 'user') return 'trusted';
    const rec = lookupTrust(input, id);
    if (!rec) return 'needsApproval';
    if (rec.fingerprint === fp) return 'trusted';
    if (source === 'auto' && !input.reapproveAutoOnChange) return 'trusted';
    return 'changed';
  }

  function build(input: FolderInput): { candidates: Candidate[]; warnings: string[]; defaultId: string | null } {
    const warnings: string[] = [];
    type RawView = Omit<ResolvedProfile, 'trust' | 'isDefault' | 'commandPreview'>;
    const raw: (Omit<Candidate, 'view'> & { view: RawView })[] = [];
    const push = (
      view: Omit<ResolvedProfile, 'trust' | 'isDefault' | 'commandPreview'>,
      command: CommandSpec, env: Record<string, string>, sourceDetail: string | null, autoDefaultCandidate: boolean,
    ) => {
      raw.push({ view, command, env, sourceDetail, autoDefaultCandidate, fingerprint: fingerprint({ command, cwd: view.cwd, env, sourceDetail }) });
    };

    // 1. user profiles (always available)
    const overridden = new Set<string>();
    for (const u of input.userProfiles) {
      if (u.overrides) overridden.add(u.overrides);
      push({
        id: u.id, name: u.name, kind: u.kind, source: 'user', cwd: u.cwd, envKeys: Object.keys(u.env),
        availableOnThisPlatform: true, confidence: 'high', overrides: u.overrides, provenance: null,
      }, u.command, u.env, null, false);
    }

    // 2. project file
    const pf = parseProjectFile(input.projectFileText, deps.platform);
    warnings.push(...pf.warnings);
    for (const f of pf.profiles) {
      const id = `file:${f.id}`;
      if (overridden.has(id)) continue;
      push({
        id, name: f.name, kind: f.kind, source: 'file', cwd: f.cwd, envKeys: Object.keys(f.env),
        availableOnThisPlatform: f.available, confidence: 'high', overrides: null, provenance: { file: '.devpanel.json' },
      }, { type: 'shell', line: f.line ?? '' }, f.env, null, false);
    }

    // 3. auto suggestions: primary adapter first, then the others
    const adapterIds = Object.keys(input.suggestions);
    if (input.primaryAdapterId !== null && adapterIds.includes(input.primaryAdapterId)) {
      adapterIds.splice(adapterIds.indexOf(input.primaryAdapterId), 1);
      adapterIds.unshift(input.primaryAdapterId);
    }
    for (const adapterId of adapterIds) {
      for (const s of input.suggestions[adapterId] ?? []) {
        const id = `auto:${adapterId}:${s.key}`;
        if (overridden.has(id)) continue;
        const cwd = s.cwd ?? '.';
        const bad = commandIsValid(s.command) ?? (() => { const c = validateRelativeCwd(cwd); return c.ok ? null : c.reason; })();
        if (bad) {
          warnings.push(`Suggestion '${id}' skipped: ${bad}`);
          continue;
        }
        push({
          id, name: s.name, kind: s.kind, source: 'auto', cwd, envKeys: [], availableOnThisPlatform: true,
          confidence: s.confidence, overrides: null, provenance: s.provenance,
        }, s.command, {}, s.provenance.detail ?? null,
        adapterId === input.primaryAdapterId && s.defaultCandidate && s.confidence === 'high');
      }
    }

    // default selection
    const ids = new Set(raw.map((c) => c.view.id));
    let defaultId: string | null = null;
    if (input.userDefaultProfileId && ids.has(input.userDefaultProfileId)) defaultId = input.userDefaultProfileId;
    else if (pf.defaultProfile && ids.has(`file:${pf.defaultProfile}`)) defaultId = `file:${pf.defaultProfile}`;
    else {
      const autos = raw.filter((c) => c.autoDefaultCandidate);
      if (autos.length === 1) defaultId = autos[0]!.view.id;
    }

    const candidates: Candidate[] = raw.map((c) => ({
      ...c,
      view: {
        ...c.view,
        commandPreview: c.view.availableOnThisPlatform ? deps.renderCommand(c.command) : '',
        trust: trustOf(input, c.view.source, c.view.id, c.fingerprint),
        isDefault: c.view.id === defaultId,
      },
    }));
    return { candidates, warnings, defaultId };
  }

  function previewOf(input: FolderInput, c: Candidate): LaunchPreview {
    const rec = lookupTrust(input, c.view.id);
    const changed = c.view.trust === 'changed';
    return {
      folderId: input.folderId,
      profileId: c.view.id,
      profileName: c.view.name,
      source: c.view.source,
      commandLine: deps.renderCommand(c.command),
      cwd: joinCwd(input.folderRealPath, c.view.cwd),
      env: c.env,
      provenance: c.view.provenance,
      previousCommand: changed && rec ? rec.approvedCommand : null,
      previousDetail: changed && rec ? rec.approvedDetail : null,
      reason: changed ? 'changed' : 'firstRun',
    };
  }

  function outcomeFor(input: FolderInput, c: Candidate): ResolveOutcome {
    if (!c.view.availableOnThisPlatform) {
      return { kind: 'invalid', reason: `Profile '${c.view.name}' has no command for this platform` };
    }
    const bad = commandIsValid(c.command) ?? (() => { const e = validateEnv(c.env); return e.ok ? null : e.reason; })();
    if (bad) return { kind: 'invalid', reason: `Profile '${c.view.name}' is invalid: ${bad}` };
    if (c.view.trust === 'trusted') {
      return { kind: 'launch', profile: c.view, command: c.command, cwd: c.view.cwd, env: c.env, fingerprint: c.fingerprint };
    }
    return {
      kind: 'needsApproval', profile: c.view, preview: previewOf(input, c), fingerprint: c.fingerprint,
      command: c.command, cwd: c.view.cwd, env: c.env,
    };
  }

  return {
    listProfiles(input) {
      const { candidates, warnings } = build(input);
      return { profiles: candidates.map((c) => c.view), warnings };
    },

    resolve(input, profileId) {
      const { candidates, defaultId } = build(input);
      if (profileId !== undefined) {
        const c = candidates.find((x) => x.view.id === profileId);
        return c ? outcomeFor(input, c) : { kind: 'invalid', reason: `Unknown profile '${profileId}'` };
      }
      if (defaultId !== null) return outcomeFor(input, candidates.find((x) => x.view.id === defaultId)!);
      if (candidates.length === 0) return { kind: 'needsProfile' };
      if (candidates.length === 1 && candidates[0]!.view.confidence === 'high') return outcomeFor(input, candidates[0]!);
      return { kind: 'needsChoice', candidates: candidates.map((c) => c.view) };
    },

    previewFor(input, profileId) {
      const c = build(input).candidates.find((x) => x.view.id === profileId);
      return c ? previewOf(input, c) : null;
    },

    buildLaunchSpec(input, profileId, absoluteCwd) {
      const c = build(input).candidates.find((x) => x.view.id === profileId);
      if (!c) throw new Error(`Unknown profile '${profileId}'`);
      return {
        cwd: absoluteCwd,
        command: c.command,
        env: c.env,
        title: `${input.folderName} · ${c.view.name}`,
        labels: { folderId: input.folderId, profileId: c.view.id, fingerprint: c.fingerprint },
      };
    },
  };
}
