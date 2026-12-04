import { Channel, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type {
  AppRuntimeInfo,
  CoreEvent,
  HostEntry,
  HostKeyChallenge,
  HostKeyPolicy,
  KorshCommandError,
  PluginInfo,
  SavedHost,
  SavedHostInput,
  SessionConfig,
  SessionSummary,
  VaultStatus,
} from '@korsh/sdk';

export type OutputListener = (chunk: Uint8Array) => void;
export type BusListener = (event: CoreEvent) => void;

export class KorshBridgeError extends Error {
  code: string;
  hostKey?: HostKeyChallenge;

  constructor(code: string, message: string, hostKey?: HostKeyChallenge) {
    super(message);
    this.name = 'KorshBridgeError';
    this.code = code;
    this.hostKey = hostKey;
  }
}

export function normalizeBridgeError(err: unknown): KorshBridgeError {
  if (err instanceof KorshBridgeError) {
    return err;
  }
  if (err && typeof err === 'object') {
    const record = err as Partial<KorshCommandError> & { message?: unknown };
    if (typeof record.message === 'string') {
      return new KorshBridgeError(
        typeof record.code === 'string' ? record.code : 'unknown_error',
        record.message,
        record.host_key,
      );
    }
  }
  if (typeof err === 'string') {
    try {
      const parsed = JSON.parse(err) as Partial<KorshCommandError>;
      if (typeof parsed.message === 'string') {
        return new KorshBridgeError(
          parsed.code ?? 'unknown_error',
          parsed.message,
          parsed.host_key,
        );
      }
    } catch {
      // Plain string error.
    }
    return new KorshBridgeError('unknown_error', err);
  }
  return new KorshBridgeError('unknown_error', String(err));
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function toUint8Array(payload: unknown): Uint8Array {
  if (payload instanceof Uint8Array) {
    return payload;
  }
  if (payload instanceof ArrayBuffer) {
    return new Uint8Array(payload);
  }
  if (Array.isArray(payload)) {
    return new Uint8Array(payload);
  }
  if (ArrayBuffer.isView(payload)) {
    return new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength);
  }
  return new Uint8Array(0);
}

class SessionStreamHub {
  private listeners = new Map<string, Set<OutputListener>>();
  private pendingBuffers = new Map<string, Uint8Array[]>();

  emit(sessionId: string, chunk: Uint8Array): void {
    if (chunk.byteLength === 0) return;
    const set = this.listeners.get(sessionId);
    if (!set || set.size === 0) {
      const queue = this.pendingBuffers.get(sessionId) ?? [];
      if (queue.length < 128) {
        queue.push(chunk);
        this.pendingBuffers.set(sessionId, queue);
      }
      return;
    }
    for (const fn of set) {
      fn(chunk);
    }
  }

  subscribe(sessionId: string, fn: OutputListener): () => void {
    let set = this.listeners.get(sessionId);
    if (!set) {
      set = new Set();
      this.listeners.set(sessionId, set);
    }
    set.add(fn);

    const buffered = this.pendingBuffers.get(sessionId);
    if (buffered && buffered.length > 0) {
      this.pendingBuffers.delete(sessionId);
      for (const chunk of buffered) {
        fn(chunk);
      }
    }

    return () => {
      const current = this.listeners.get(sessionId);
      if (current) {
        current.delete(fn);
        if (current.size === 0) {
          this.listeners.delete(sessionId);
        }
      }
    };
  }

  clear(sessionId: string): void {
    this.listeners.delete(sessionId);
    this.pendingBuffers.delete(sessionId);
  }
}

export const sessionStreamHub = new SessionStreamHub();

// Browser preview fallback state (used only when running pure Vite outside Tauri WebView)
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const PREVIEW_HOSTS_KEY = 'korsh.preview.savedHosts';
const PREVIEW_VAULT_KEY = 'korsh.preview.vaultState';

let previewVaultPath = '~/.config/korsh/vault.korsh';
let previewVaultState: 'uninitialized' | 'locked' | 'unlocked' =
  typeof localStorage !== 'undefined' && localStorage.getItem(PREVIEW_VAULT_KEY) === 'initialized'
    ? 'locked'
    : 'uninitialized';

interface MockSessionState {
  summary: SessionSummary;
  lineBuffer: string;
  cols: number;
  rows: number;
}

const mockSessions = new Map<string, MockSessionState>();
const mockBusListeners = new Set<BusListener>();
const mockTunnels = [
  {
    id: 'tunnel-default-pg',
    name: 'Postgres Staging',
    kind: 'local',
    bind_addr: '127.0.0.1:15432',
    target_addr: '10.0.4.18:5432',
    session_id: null as string | null,
    active: false,
  },
];

const MOCK_SSH_CONFIG_HOSTS: HostEntry[] = [
  {
    alias: 'bastion.prod',
    hostname: '198.51.100.14',
    user: 'ops',
    port: 2222,
    identity_files: ['~/.ssh/id_ed25519'],
    proxy_jump: null,
    forward_agent: true,
    source: '~/.ssh/config',
  },
  {
    alias: 'app-01.prod',
    hostname: '10.0.12.42',
    user: 'deploy',
    port: 22,
    identity_files: ['~/.ssh/id_ed25519'],
    proxy_jump: 'ops@bastion.prod:2222',
    forward_agent: false,
    source: '~/.ssh/config',
  },
];

function readPreviewSavedHosts(): SavedHost[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(PREVIEW_HOSTS_KEY);
    return raw ? (JSON.parse(raw) as SavedHost[]) : [];
  } catch {
    return [];
  }
}

function writePreviewSavedHosts(hosts: SavedHost[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(PREVIEW_HOSTS_KEY, JSON.stringify(hosts));
  } catch {
    // Ignore storage quota errors in preview mode.
  }
}

function sortSavedHosts(hosts: SavedHost[]): SavedHost[] {
  return [...hosts].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const aTime = a.last_connected_at ?? 0;
    const bTime = b.last_connected_at ?? 0;
    if (aTime !== bTime) return bTime - aTime;
    return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  });
}

function emitMockBus(event: CoreEvent): void {
  for (const fn of mockBusListeners) {
    fn(event);
  }
}

function createMockPrompt(label: string): string {
  return `\x1b[38;5;39m${label}\x1b[0m:\x1b[38;5;245m~\x1b[0m$ `;
}

async function invokeTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (err) {
    throw normalizeBridgeError(err);
  }
}

export const korshBridge = {
  isTauri: isTauriRuntime,

  async getRuntimeInfo(): Promise<AppRuntimeInfo> {
    if (isTauriRuntime()) {
      return invokeTauri<AppRuntimeInfo>('app_runtime_info');
    }
    return {
      platform: 'browser',
      webkit_dmabuf_disabled: false,
      default_renderer: 'dom',
    };
  },

  async getVaultStatus(): Promise<VaultStatus> {
    if (isTauriRuntime()) {
      return invokeTauri<VaultStatus>('vault_status');
    }
    const count =
      previewVaultState === 'unlocked' ? readPreviewSavedHosts().length : 0;
    return {
      state: previewVaultState,
      vault_path: previewVaultPath,
      host_count: count,
      updated_at: Math.floor(Date.now() / 1000),
      cipher: 'AES-256-GCM',
      kdf: 'Argon2id (64 MiB)',
    };
  },

  async initializeVault(
    masterPassword: string,
    customPath?: string | null,
  ): Promise<VaultStatus> {
    if (isTauriRuntime()) {
      return invokeTauri<VaultStatus>('vault_initialize', {
        masterPassword,
        customPath: customPath?.trim() || null,
      });
    }
    if (masterPassword.length < 4) {
      throw new KorshBridgeError('invalid_params', 'Master password must be at least 4 characters');
    }
    if (customPath?.trim()) {
      previewVaultPath = customPath.trim();
    }
    previewVaultState = 'unlocked';
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PREVIEW_VAULT_KEY, 'initialized');
    }
    return this.getVaultStatus();
  },

  async unlockVault(masterPassword: string): Promise<VaultStatus> {
    if (isTauriRuntime()) {
      return invokeTauri<VaultStatus>('vault_unlock', { masterPassword });
    }
    if (!masterPassword) {
      throw new KorshBridgeError('vault_error', 'Master password is required');
    }
    previewVaultState = 'unlocked';
    return this.getVaultStatus();
  },

  async lockVault(): Promise<VaultStatus> {
    if (isTauriRuntime()) {
      return invokeTauri<VaultStatus>('vault_lock');
    }
    previewVaultState = 'locked';
    return this.getVaultStatus();
  },

  async reloadVault(): Promise<VaultStatus> {
    if (isTauriRuntime()) {
      return invokeTauri<VaultStatus>('vault_reload');
    }
    return this.getVaultStatus();
  },

  async changeVaultMasterPassword(
    currentPassword: string,
    newPassword: string,
  ): Promise<VaultStatus> {
    if (isTauriRuntime()) {
      return invokeTauri<VaultStatus>('vault_change_master_password', {
        currentPassword,
        newPassword,
      });
    }
    if (newPassword.length < 4 || !currentPassword) {
      throw new KorshBridgeError('invalid_params', 'Invalid master password');
    }
    return this.getVaultStatus();
  },

  async setVaultPath(newPath: string, migrateExisting: boolean): Promise<VaultStatus> {
    if (isTauriRuntime()) {
      return invokeTauri<VaultStatus>('vault_set_path', {
        newPath,
        migrateExisting,
      });
    }
    previewVaultPath = newPath.trim() || previewVaultPath;
    if (!migrateExisting) {
      previewVaultState = 'locked';
    }
    return this.getVaultStatus();
  },

  async listHosts(): Promise<HostEntry[]> {
    if (isTauriRuntime()) {
      return invokeTauri<HostEntry[]>('vault_list_hosts');
    }
    return MOCK_SSH_CONFIG_HOSTS;
  },

  async listSavedHosts(): Promise<SavedHost[]> {
    if (isTauriRuntime()) {
      return invokeTauri<SavedHost[]>('vault_list_saved_hosts');
    }
    return sortSavedHosts(readPreviewSavedHosts());
  },

  async upsertSavedHost(input: SavedHostInput): Promise<SavedHost> {
    if (isTauriRuntime()) {
      return invokeTauri<SavedHost>('vault_upsert_saved_host', { input });
    }
    const existingList = readPreviewSavedHosts();
    const now = Math.floor(Date.now() / 1000);
    const id = input.id?.trim() || `host-${crypto.randomUUID().slice(0, 8)}`;
    const prev = existingList.find((h) => h.id === id);
    const saved: SavedHost = {
      id,
      name: input.name.trim(),
      group: input.group?.trim() || null,
      tags: (input.tags ?? []).map((t) => t.trim()).filter(Boolean),
      color: input.color?.trim() || null,
      pinned: Boolean(input.pinned),
      host: input.host.trim(),
      port: input.port || 22,
      username: input.username.trim(),
      auth_kind: input.auth_kind,
      identity_file: input.identity_file?.trim() || null,
      proxy_jump: input.proxy_jump?.trim() || null,
      notes: input.notes?.trim() || null,
      has_saved_secret: input.clear_secret
        ? false
        : Boolean(input.secret) || Boolean(prev?.has_saved_secret),
      last_connected_at: prev?.last_connected_at ?? null,
      created_at: prev?.created_at ?? now,
      updated_at: now,
    };
    const next = existingList.filter((h) => h.id !== id);
    next.push(saved);
    writePreviewSavedHosts(next);
    return saved;
  },

  async deleteSavedHost(id: string): Promise<boolean> {
    if (isTauriRuntime()) {
      return invokeTauri<boolean>('vault_delete_saved_host', { id });
    }
    const existingList = readPreviewSavedHosts();
    const next = existingList.filter((h) => h.id !== id);
    writePreviewSavedHosts(next);
    return next.length !== existingList.length;
  },

  async importSshConfigHost(alias: string): Promise<SavedHost> {
    if (isTauriRuntime()) {
      return invokeTauri<SavedHost>('vault_import_ssh_config_host', { alias });
    }
    const found = MOCK_SSH_CONFIG_HOSTS.find((h) => h.alias === alias);
    if (!found) {
      throw new KorshBridgeError('vault_error', `SSH config host ${alias} not found`);
    }
    return this.upsertSavedHost({
      name: found.alias,
      group: 'SSH Config',
      host: found.hostname,
      port: found.port,
      username: found.user ?? 'root',
      auth_kind: found.identity_files[0] ? 'private_key' : 'auto',
      identity_file: found.identity_files[0] ?? null,
      proxy_jump: found.proxy_jump,
      notes: `Imported from ${found.source}`,
    });
  },

  async discoverSshKeys(): Promise<string[]> {
    if (isTauriRuntime()) {
      return invokeTauri<string[]>('vault_discover_ssh_keys');
    }
    return ['~/.ssh/id_ed25519', '~/.ssh/id_rsa'];
  },

  async pickUploadFiles(): Promise<string[]> {
    if (isTauriRuntime()) {
      return invokeTauri<string[]>('dialog_pick_upload_files');
    }
    return [];
  },

  async pickDownloadPath(defaultName: string): Promise<string | null> {
    if (isTauriRuntime()) {
      return invokeTauri<string | null>('dialog_pick_save_path', { defaultName });
    }
    return null;
  },

  async listPlugins(): Promise<PluginInfo[]> {
    if (isTauriRuntime()) {
      return invokeTauri<PluginInfo[]>('plugin_list');
    }
    return [
      {
        manifest: {
          id: 'korsh.sftp',
          name: 'SFTP File Browser',
          version: '0.1.0',
          description: 'Remote SFTP file browser bound to active SSH sessions',
          api_version: '0.1',
          permissions: ['ssh.session:read', 'ssh.channel:open', 'command:register', 'ui.slot:*'],
          builtin: true,
        },
        state: 'active',
        error: null,
      },
      {
        manifest: {
          id: 'korsh.tunnels',
          name: 'Port Forwarding',
          version: '0.1.0',
          description: 'Manage local, remote, and dynamic SOCKS5 SSH tunnels',
          api_version: '0.1',
          permissions: ['ssh.session:read', 'command:register', 'ui.slot:*', 'net.listen'],
          builtin: true,
        },
        state: 'active',
        error: null,
      },
    ];
  },

  async connectSsh(config: SessionConfig): Promise<SessionSummary> {
    if (isTauriRuntime()) {
      let boundId: string | null = null;
      const buffered: Uint8Array[] = [];
      const onOutput = new Channel<ArrayBuffer | Uint8Array | number[]>();
      onOutput.onmessage = (payload) => {
        const bytes = toUint8Array(payload);
        if (boundId) {
          sessionStreamHub.emit(boundId, bytes);
        } else {
          buffered.push(bytes);
        }
      };

      const summary = await invokeTauri<SessionSummary>('session_connect', {
        config,
        onOutput,
      });
      boundId = summary.id;
      for (const chunk of buffered) {
        sessionStreamHub.emit(summary.id, chunk);
      }
      return summary;
    }

    const id = `mock-${crypto.randomUUID().slice(0, 8)}`;
    const summary: SessionSummary = {
      id,
      label: `${config.username}@${config.host}:${config.port ?? 22}`,
      host: config.host,
      port: config.port ?? 22,
      username: config.username,
      transport: 'ssh',
      state: 'connected',
    };
    mockSessions.set(id, {
      summary,
      lineBuffer: '',
      cols: config.cols ?? 80,
      rows: config.rows ?? 24,
    });
    emitMockBus({
      type: 'session_state_changed',
      session_id: id,
      state: 'connected',
      detail: 'browser preview mode',
    });
    const jumpNote = config.proxy_jump ? ` via ProxyJump ${config.proxy_jump}` : '';
    const banner =
      `\r\n\x1b[1;36mKorsh Browser Preview Shell\x1b[0m  \x1b[90m(${summary.label}${jumpNote})\x1b[0m\r\n` +
      `\x1b[90mRunning in Vite browser preview; run \`pnpm tauri:dev\` for native russh transport.\x1b[0m\r\n\r\n` +
      createMockPrompt(summary.username);
    sessionStreamHub.emit(id, encoder.encode(banner));
    return summary;
  },

  async connectSavedHost(params: {
    hostId: string;
    overrideSecret?: string | null;
    hostKeyPolicy?: HostKeyPolicy;
    cols?: number;
    rows?: number;
  }): Promise<SessionSummary> {
    if (isTauriRuntime()) {
      let boundId: string | null = null;
      const buffered: Uint8Array[] = [];
      const onOutput = new Channel<ArrayBuffer | Uint8Array | number[]>();
      onOutput.onmessage = (payload) => {
        const bytes = toUint8Array(payload);
        if (boundId) {
          sessionStreamHub.emit(boundId, bytes);
        } else {
          buffered.push(bytes);
        }
      };

      const summary = await invokeTauri<SessionSummary>('session_connect_saved_host', {
        hostId: params.hostId,
        overrideSecret: params.overrideSecret ?? null,
        hostKeyPolicy: params.hostKeyPolicy ?? 'known_hosts',
        cols: params.cols ?? 80,
        rows: params.rows ?? 24,
        onOutput,
      });
      boundId = summary.id;
      for (const chunk of buffered) {
        sessionStreamHub.emit(summary.id, chunk);
      }
      return summary;
    }

    const host = readPreviewSavedHosts().find((h) => h.id === params.hostId);
    if (!host) {
      throw new KorshBridgeError('vault_error', `Saved host ${params.hostId} not found`);
    }
    const summary = await this.connectSsh({
      host: host.host,
      port: host.port,
      username: host.username,
      proxy_jump: host.proxy_jump,
      cols: params.cols,
      rows: params.rows,
    });
    summary.label = host.name;
    return summary;
  },

  async writeSession(sessionId: string, data: Uint8Array): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('session_write', data, {
        headers: { 'x-korsh-session-id': sessionId },
      });
      return;
    }

    const state = mockSessions.get(sessionId);
    if (!state) return;

    const text = decoder.decode(data);
    let out = '';
    for (const ch of text) {
      if (ch === '\r' || ch === '\n') {
        out += '\r\n';
        const cmd = state.lineBuffer.trim();
        state.lineBuffer = '';
        if (cmd === 'clear') {
          out += '\x1b[2J\x1b[H';
        } else if (cmd === 'exit') {
          out += 'logout\r\n';
          sessionStreamHub.emit(sessionId, encoder.encode(out));
          await this.disconnectSession(sessionId);
          return;
        } else if (cmd.length > 0) {
          out += `\x1b[90mkorsh-preview:\x1b[0m \`${cmd}\`\r\n`;
        }
        out += createMockPrompt(state.summary.username);
      } else if (ch === '\x7f' || ch === '\x08') {
        if (state.lineBuffer.length > 0) {
          state.lineBuffer = state.lineBuffer.slice(0, -1);
          out += '\x08 \x08';
        }
      } else if (ch === '\x03') {
        state.lineBuffer = '';
        out += '^C\r\n' + createMockPrompt(state.summary.username);
      } else if (ch >= ' ') {
        state.lineBuffer += ch;
        out += ch;
      }
    }

    if (out) {
      sessionStreamHub.emit(sessionId, encoder.encode(out));
    }
  },

  async resizeSession(sessionId: string, cols: number, rows: number): Promise<void> {
    if (isTauriRuntime()) {
      await invokeTauri('session_resize', { sessionId, cols, rows });
      return;
    }
    const state = mockSessions.get(sessionId);
    if (state) {
      state.cols = cols;
      state.rows = rows;
    }
  },

  async disconnectSession(sessionId: string): Promise<void> {
    if (isTauriRuntime()) {
      await invokeTauri('session_disconnect', { sessionId });
      sessionStreamHub.clear(sessionId);
      return;
    }
    const state = mockSessions.get(sessionId);
    if (state) {
      state.summary.state = 'disconnected';
      emitMockBus({
        type: 'session_state_changed',
        session_id: sessionId,
        state: 'disconnected',
        detail: 'disconnected by client',
      });
    }
  },

  async dispatchCommand<T = unknown>(
    command: string,
    params: Record<string, unknown> = {},
  ): Promise<T> {
    if (isTauriRuntime()) {
      return invokeTauri<T>('command_dispatch', { command, params });
    }

    if (command === 'sftp.list_directory') {
      return {
        path: (params.path as string) ?? '/home/korsh',
        entries: [
          { name: '.ssh', kind: 'dir', size: 4096, permissions: 'drwx------' },
          { name: 'deployments', kind: 'dir', size: 4096, permissions: 'drwxr-xr-x' },
          { name: 'docker-compose.yml', kind: 'file', size: 1842, permissions: '-rw-r--r--' },
        ],
        status: 'ready',
      } as T;
    }
    if (command === 'tunnels.list') {
      return { tunnels: [...mockTunnels] } as T;
    }
    if (command === 'tunnels.create') {
      const created = {
        id: `tunnel-${crypto.randomUUID().slice(0, 8)}`,
        name: String(params.name ?? 'Custom Tunnel'),
        kind: (params.kind as string) ?? 'local',
        bind_addr: String(params.bind_addr ?? '127.0.0.1:18080'),
        target_addr: String(params.target_addr ?? '127.0.0.1:8080'),
        session_id: (params.session_id as string | null) ?? null,
        active: true,
      };
      mockTunnels.push(created);
      return { tunnel: created, tunnels: [...mockTunnels] } as T;
    }
    throw new KorshBridgeError('command_not_found', `Command not found: ${command}`);
  },

  async subscribeBus(listener: BusListener): Promise<() => void> {
    if (isTauriRuntime()) {
      return listen<CoreEvent>('korsh://bus', (event) => {
        listener(event.payload);
      });
    }
    mockBusListeners.add(listener);
    return () => {
      mockBusListeners.delete(listener);
    };
  },
};
