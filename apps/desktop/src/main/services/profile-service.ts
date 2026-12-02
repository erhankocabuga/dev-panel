import { randomUUID } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  createProfileEngine,
  createUserProfile,
  recordTrust,
  resolveCwd,
  updateUserProfile,
  type FolderInput,
  type ProfileEngine,
  type ProfilesFile,
  type ResolveOutcome,
  type TrustFile,
} from '@devpanel/profiles';
import { AppError, BRAND, type CommandSpec, type ResolvedProfile, type Settings, type UserProfileDraft } from '@devpanel/shared';
import type { LaunchSpec } from '@devpanel/protocol';
import type { PlatformAdapter } from '@devpanel/platform';
import type { JsonStore } from '../stores/json-store.js';
import type { FolderRecord } from '../stores/folder-store.js';
import type { FolderService, ProfileSummary } from './folder-service.js';

const MAX_PROJECT_FILE = 256 * 1024;

export interface ProfileServiceDeps {
  profiles: JsonStore<typeof ProfilesFile>;
  trust: JsonStore<typeof TrustFile>;
  folders: () => FolderService;
  platform: PlatformAdapter;
  settings: () => Settings;
}

/** Glue between persisted stores and the pure profile engine. */
export class ProfileService {
  constructor(private readonly deps: ProfileServiceDeps) {}

  private engine(): ProfileEngine {
    const { platform } = this.deps;
    const dialect = platform.shell.dialect(platform.shell.resolveDefault(this.deps.settings()));
    return createProfileEngine({ platform: platform.id, renderCommand: (cmd: CommandSpec) => dialect.render(cmd) });
  }

  private async readProjectFile(folderPath: string): Promise<string | null> {
    const file = join(folderPath, BRAND.projectFileName);
    try {
      const s = await stat(file);
      if (!s.isFile()) return null;
      // Oversized files are passed as a marker so the engine reports the warning.
      if (s.size > MAX_PROJECT_FILE) return ' '.repeat(MAX_PROJECT_FILE + 1);
      return await readFile(file, 'utf8');
    } catch {
      return null;
    }
  }

  async input(folderId: string, record?: FolderRecord): Promise<FolderInput> {
    const r = record ?? this.deps.folders().record(folderId);
    const [profiles, trust] = await Promise.all([this.deps.profiles.load(), this.deps.trust.load()]);
    return {
      folderId,
      folderName: r.name,
      folderRealPath: r.path,
      primaryAdapterId: r.cache?.primaryAdapterId ?? null,
      suggestions: r.cache?.suggestions ?? {},
      projectFileText: await this.readProjectFile(r.path),
      userProfiles: profiles.profiles[folderId] ?? [],
      userDefaultProfileId: r.defaultProfileId,
      trustRecords: trust.records,
      reapproveAutoOnChange: this.deps.settings().trust.reapproveAutoOnChange,
    };
  }

  async summarize(folderId: string, record: FolderRecord): Promise<ProfileSummary> {
    const { profiles, warnings } = this.engine().listProfiles(await this.input(folderId, record));
    return { profileCount: profiles.length, defaultProfileId: profiles.find((p) => p.isDefault)?.id ?? null, warnings };
  }

  async list(folderId: string): Promise<ResolvedProfile[]> {
    return this.engine().listProfiles(await this.input(folderId)).profiles;
  }

  async resolve(folderId: string, profileId?: string): Promise<{ outcome: ResolveOutcome; input: FolderInput }> {
    const input = await this.input(folderId);
    return { outcome: this.engine().resolve(input, profileId), input };
  }

  /** Validates cwd against the real folder path and builds the Host input. */
  async launchSpec(input: FolderInput, profileId: string, relCwd: string): Promise<LaunchSpec> {
    const abs = await resolveCwd(input.folderRealPath, relCwd, (p) => realpath(p));
    return this.engine().buildLaunchSpec(input, profileId, abs);
  }

  async recordTrust(input: FolderInput, profileId: string, fingerprint: string, approvedCommand: string, approvedDetail: string | null): Promise<void> {
    await this.deps.trust.update((t) => ({
      ...t,
      records: recordTrust(t.records, { folderId: input.folderId, folderRealPath: input.folderRealPath, profileId, fingerprint, approvedCommand, approvedDetail }, new Date()),
    }));
  }

  async saveUserProfile(folderId: string, draft: UserProfileDraft): Promise<ResolvedProfile> {
    this.deps.folders().record(folderId);
    const mapped = { name: draft.name, kind: draft.kind, line: draft.commandLine, cwd: draft.cwd, env: draft.env, overrides: draft.overrides };
    let savedId = '';
    await this.deps.profiles.update((f) => {
      const list = [...(f.profiles[folderId] ?? [])];
      const idx = draft.id ? list.findIndex((p) => p.id === draft.id) : -1;
      if (draft.id && idx < 0) throw new AppError('PROFILE_INVALID', 'Profile not found');
      const saved = idx >= 0 ? updateUserProfile(list[idx]!, mapped) : createUserProfile(mapped, new Date(), randomUUID());
      if (idx >= 0) list[idx] = saved;
      else list.push(saved);
      savedId = saved.id;
      return { ...f, profiles: { ...f.profiles, [folderId]: list } };
    });
    await this.deps.folders().emitChanged();
    const out = (await this.list(folderId)).find((p) => p.id === savedId);
    if (!out) throw new AppError('INTERNAL', 'Saved profile is missing');
    return out;
  }

  async deleteUserProfile(folderId: string, profileId: string): Promise<void> {
    await this.deps.profiles.update((f) => ({ ...f, profiles: { ...f.profiles, [folderId]: (f.profiles[folderId] ?? []).filter((p) => p.id !== profileId) } }));
    const r = this.deps.folders().record(folderId);
    if (r.defaultProfileId === profileId) await this.deps.folders().patch(folderId, { defaultProfileId: null });
    else await this.deps.folders().emitChanged();
  }

  async setDefault(folderId: string, profileId: string | null): Promise<void> {
    if (profileId && !(await this.list(folderId)).some((p) => p.id === profileId)) {
      throw new AppError('PROFILE_INVALID', 'Unknown profile');
    }
    await this.deps.folders().patch(folderId, { defaultProfileId: profileId });
  }
}
