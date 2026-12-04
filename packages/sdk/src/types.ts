import type { ReactNode } from 'react';
import type { CommandDefinition } from './commands';
import type { SlotId, SlotRegistration } from './slots';
import type { KorshTheme } from './theme';

export type SessionState = 'connecting' | 'connected' | 'disconnected' | 'error';
export type SessionTransportKind = 'ssh' | 'loopback';
export type HostKeyPolicy = 'accept_all' | 'trust_and_save' | 'known_hosts';
export type SavedAuthKind = 'auto' | 'password' | 'private_key' | 'agent';
export type HostKeyStatus = 'unknown' | 'changed';
export type TerminalRendererMode = 'auto' | 'dom' | 'webgl';

export type AuthMethod =
  | { type: 'password'; password: string }
  | { type: 'private_key'; path: string; passphrase?: string | null }
  | { type: 'agent' }
  | { type: 'auto' };

export interface HostEntry {
  alias: string;
  hostname: string;
  user: string | null;
  port: number;
  identity_files: string[];
  proxy_jump: string | null;
  forward_agent: boolean;
  source: string;
}

export interface SavedHost {
  id: string;
  name: string;
  group: string | null;
  tags: string[];
  color: string | null;
  pinned: boolean;
  host: string;
  port: number;
  username: string;
  auth_kind: SavedAuthKind;
  identity_file: string | null;
  proxy_jump: string | null;
  notes: string | null;
  has_saved_secret: boolean;
  last_connected_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface SavedHostInput {
  id?: string | null;
  name: string;
  group?: string | null;
  tags?: string[];
  color?: string | null;
  pinned?: boolean;
  host: string;
  port: number;
  username: string;
  auth_kind: SavedAuthKind;
  identity_file?: string | null;
  proxy_jump?: string | null;
  notes?: string | null;
  secret?: string | null;
  clear_secret?: boolean;
}

export type VaultLockState = 'uninitialized' | 'locked' | 'unlocked';

export interface VaultStatus {
  state: VaultLockState;
  vault_path: string;
  host_count: number;
  updated_at: number | null;
  cipher: string;
  kdf: string;
}

export interface HostKeyChallenge {
  host: string;
  port: number;
  key_type: string;
  fingerprint: string;
  status: HostKeyStatus;
  known_hosts_line: number | null;
}

export interface KorshCommandError {
  code: string;
  message: string;
  host_key?: HostKeyChallenge;
}

export interface AppRuntimeInfo {
  platform: string;
  webkit_dmabuf_disabled: boolean;
  default_renderer: 'dom' | 'webgl';
}

export interface SessionConfig {
  host: string;
  port?: number;
  username: string;
  auth?: AuthMethod;
  proxy_jump?: string | null;
  cols?: number;
  rows?: number;
  term?: string;
  host_key_policy?: HostKeyPolicy;
}

export interface SessionSummary {
  id: string;
  label: string;
  host: string;
  port: number;
  username: string;
  transport: SessionTransportKind;
  state: SessionState;
}

export type PluginPermission =
  | 'ssh.session:read'
  | 'ssh.session:open'
  | 'ssh.channel:open'
  | 'vault.hosts:read'
  | 'vault.secrets:read'
  | 'command:register'
  | 'ui.slot:*'
  | 'net.listen';

export interface KorshPluginManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  api_version: string;
  permissions: PluginPermission[];
  builtin: boolean;
}

export type PluginState = 'registered' | 'active' | 'disabled' | 'failed';

export interface PluginInfo {
  manifest: KorshPluginManifest;
  state: PluginState;
  error: string | null;
}

export type CoreEvent =
  | {
      type: 'session_state_changed';
      session_id: string;
      state: SessionState;
      detail: string | null;
    }
  | {
      type: 'host_key_observed';
      host: string;
      port: number;
      key_type: string;
      fingerprint: string;
      accepted: boolean;
    }
  | {
      type: 'plugin_state_changed';
      plugin_id: string;
      state: PluginState;
    }
  | {
      type: 'notification';
      level: 'info' | 'warning' | 'error';
      title: string;
      message: string;
    };

export interface SlotRenderContext {
  activeSession: SessionSummary | null;
  sessions: SessionSummary[];
  openSidebarPanel: (panelId: string) => void;
  closeCommandPalette: () => void;
}

export interface PluginApi {
  registerSlot: <T extends SlotId>(registration: SlotRegistration<T>) => () => void;
  registerCommand: (command: CommandDefinition) => () => void;
  registerTheme?: (theme: KorshTheme) => void;
  dispatchBackendCommand: <T = unknown>(
    command: string,
    params?: Record<string, unknown>,
  ) => Promise<T>;
  pickUploadFiles?: () => Promise<string[]>;
  pickDownloadPath?: (defaultName: string) => Promise<string | null>;
  getActiveSession: () => SessionSummary | null;
  focusSidebarPanel: (panelId: string) => void;
}

export interface KorshFrontendPlugin {
  id: string;
  name: string;
  version: string;
  description: string;
  permissions: PluginPermission[];
  activate: (api: PluginApi) => void | (() => void);
}

export type SlotRenderer = (ctx: SlotRenderContext) => ReactNode;
