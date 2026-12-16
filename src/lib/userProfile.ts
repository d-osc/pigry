/** The Pigry user: the active gh account (or the OS user while none is signed in) and
 * the folder `~/.pigry/users/<username>` that keeps their data when no repository is
 * selected, with their own workspace inside it. The computer's account has a workspace of
 * its own in the same place, offered beside the user's. */
import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './tauriClient';

export interface UserProfile {
  /** The active gh login, or null (then the OS user name is used). */
  login: string | null;
  username: string;
  /** `~/.pigry/users/<username>` */
  storagePath: string;
  /** `~/.pigry/users/<username>/workspace` */
  workspacePath: string;
  /** The computer's account (its OS user name), whose own workspace is offered beside the user's. */
  computerUsername: string;
  /** `~/.pigry/users/<computerUsername>` */
  computerStoragePath: string;
  /** `~/.pigry/users/<computerUsername>/workspace` */
  computerWorkspacePath: string;
}

/** Whose own workspace: the user's (the gh account signed in, else the computer's account) or
 * the computer account's. */
export type WorkspaceOwner = 'user' | 'computer';

const DEMO: UserProfile = {
  login: null,
  username: 'user',
  storagePath: '~/.pigry/users/user',
  workspacePath: '~/.pigry/users/user/workspace',
  computerUsername: 'user',
  computerStoragePath: '~/.pigry/users/user',
  computerWorkspacePath: '~/.pigry/users/user/workspace',
};

const EVENT = 'pigry:user-profile';
/** Dispatched whenever gh signs in, out or switches account (Settings, account menu). */
const AUTH_EVENT = 'pigry:auth-changed';
let current: UserProfile | null = null;
let loading: Promise<UserProfile> | null = null;

function publish(profile: UserProfile): UserProfile {
  current = profile;
  window.dispatchEvent(new CustomEvent(EVENT));
  return profile;
}

/** Reads the profile from the backend (once; `force` asks gh again). */
export function loadUserProfile(force = false): Promise<UserProfile> {
  if (!isTauri()) return Promise.resolve(publish(DEMO));
  if (loading && !force) return loading;
  loading = invoke<UserProfile>('user_profile').then(publish).finally(() => {
    loading = null;
  });
  return loading;
}

/** Creates `owner`'s workspace — the user's own unless said otherwise — when missing; returns
 * its path to open like a repository. */
export async function ensureUserWorkspace(owner: WorkspaceOwner = 'user'): Promise<string> {
  if (!isTauri()) return owner === 'computer' ? DEMO.computerWorkspacePath : DEMO.workspacePath;
  const path = await invoke<string>('ensure_user_workspace', { owner });
  void loadUserProfile(true).catch(() => undefined);
  return path;
}

/** Whether `path` and `folder` are the same folder (separators and case aside). */
function sameFolder(path: string | null | undefined, folder: string | undefined): boolean {
  if (!path || !folder) return false;
  const norm = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return norm(path) === norm(folder);
}

/** Whether `path` is the user's workspace. */
export function isUserWorkspace(path: string | null | undefined, profile: UserProfile | null): boolean {
  return sameFolder(path, profile?.workspacePath);
}

/** Whether `path` is the computer account's own workspace, beside the user's. */
export function isComputerWorkspace(path: string | null | undefined, profile: UserProfile | null): boolean {
  return sameFolder(path, profile?.computerWorkspacePath);
}

/** How a repository list names the user's own workspace: after the account it belongs to. */
export function userWorkspaceLabel(profile: UserProfile | null): string {
  return profile ? `My workspace (${profile.username})` : 'My workspace';
}

/** How a repository list names the computer account's own workspace. */
export function computerWorkspaceLabel(profile: UserProfile | null): string {
  return profile ? `My computer (${profile.computerUsername})` : 'My computer';
}

/** The current profile, kept up to date across the app (null until it has loaded). */
export function useUserProfile(): UserProfile | null {
  const [profile, setProfile] = useState<UserProfile | null>(current);
  useEffect(() => {
    const update = () => setProfile(current);
    const refresh = () => void loadUserProfile(true).catch(() => undefined);
    window.addEventListener(EVENT, update);
    window.addEventListener(AUTH_EVENT, refresh);
    if (!current) void loadUserProfile().catch(() => undefined);
    else update();
    return () => {
      window.removeEventListener(EVENT, update);
      window.removeEventListener(AUTH_EVENT, refresh);
    };
  }, []);
  return profile;
}

/** The picker's choice for a workspace: Server over SSH, User for the user's own, else Local. */
export function workspaceTypeFor(path: string | null | undefined, ssh: boolean): 'local' | 'server' | 'user' {
  if (ssh) return 'server';
  return isUserWorkspace(path, current) ? 'user' : 'local';
}
