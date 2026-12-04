import type { ReactNode } from 'react';
import type { CommandDefinition } from './commands';
import type { SlotId, SlotRegistration } from './slots';
import type { KorshTheme } from './theme';

export type SessionState = 'connecting' | 'connected' | 'disconnected' | 'error';
export type SessionTransportKind = 'ssh' | 'loopback';
export type HostKeyPolicy = 'accept_all' | 'known_hosts';

export type AuthMethod =
  | { type: 'password'; password: string }
  | { type: 'private_key'; path: string; passphrase?: string | null }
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
