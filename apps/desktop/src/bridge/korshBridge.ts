import { Channel, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type {
  CoreEvent,
  HostEntry,
  PluginInfo,
  SessionConfig,
  SessionSummary,
} from '@korsh/sdk';

export type OutputListener = (chunk: Uint8Array) => void;
export type BusListener = (event: CoreEvent) => void;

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

const MOCK_HOSTS: HostEntry[] = [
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
  {
    alias: 'staging-db',
    hostname: '10.0.4.18',
    user: 'postgres',
    port: 22,
    identity_files: ['~/.ssh/id_staging'],
    proxy_jump: 'bastion.prod',
    forward_agent: false,
    source: '~/.ssh/config',
  },
];

function emitMockBus(event: CoreEvent): void {
  for (const fn of mockBusListeners) {
    fn(event);
  }
}

function createMockPrompt(label: string): string {
  return `\x1b[38;5;39m${label}\x1b[0m:\x1b[38;5;245m~\x1b[0m$ `;
}

export const korshBridge = {
  isTauri: isTauriRuntime,

  async listHosts(): Promise<HostEntry[]> {
    if (isTauriRuntime()) {
      return invoke<HostEntry[]>('vault_list_hosts');
    }
    return MOCK_HOSTS;
  },

  async listPlugins(): Promise<PluginInfo[]> {
    if (isTauriRuntime()) {
      return invoke<PluginInfo[]>('plugin_list');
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

      const summary = await invoke<SessionSummary>('session_connect', {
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
      `\x1b[90mNote: Running in Vite browser preview; run \`pnpm tauri:dev\` for native russh transport.\x1b[0m\r\n` +
      `Type \x1b[33mhelp\x1b[0m to test interactive terminal I/O.\r\n\r\n` +
      createMockPrompt(summary.username);
    sessionStreamHub.emit(id, encoder.encode(banner));
    return summary;
  },

  async connectDemo(
    label: string | undefined,
    cols: number,
    rows: number,
  ): Promise<SessionSummary> {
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

      const summary = await invoke<SessionSummary>('session_connect_demo', {
        label: label ?? null,
        cols,
        rows,
        onOutput,
      });
      boundId = summary.id;
      for (const chunk of buffered) {
        sessionStreamHub.emit(summary.id, chunk);
      }
      return summary;
    }

    const id = `demo-${crypto.randomUUID().slice(0, 8)}`;
    const summary: SessionSummary = {
      id,
      label: label ?? 'korsh-demo@loopback',
      host: '127.0.0.1',
      port: 22,
      username: 'korsh',
      transport: 'loopback',
      state: 'connected',
    };
    mockSessions.set(id, {
      summary,
      lineBuffer: '',
      cols,
      rows,
    });
    emitMockBus({
      type: 'session_state_changed',
      session_id: id,
      state: 'connected',
      detail: 'loopback session ready',
    });
    const banner =
      `\r\n\x1b[1;36mKorsh Microkernel Loopback PTY\x1b[0m  \x1b[90m(${cols}x${rows})\x1b[0m\r\n` +
      `\x1b[90mInteractive xterm.js preview session\x1b[0m\r\n` +
      `Type \x1b[33mhelp\x1b[0m for built-in demo commands, or \x1b[33mexit\x1b[0m to close.\r\n\r\n` +
      createMockPrompt('korsh');
    sessionStreamHub.emit(id, encoder.encode(banner));
    return summary;
  },

  async writeSession(sessionId: string, data: Uint8Array): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('session_write', {
        sessionId,
        data: Array.from(data),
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
        if (cmd === 'help') {
          out +=
            'Available commands:\r\n' +
            '  \x1b[36mhelp\x1b[0m      Show this command summary\r\n' +
            '  \x1b[36mstatus\x1b[0m    Inspect active PTY dimensions\r\n' +
            '  \x1b[36muname -a\x1b[0m  Display Korsh runtime string\r\n' +
            '  \x1b[36mls\x1b[0m        List sample workspace files\r\n' +
            '  \x1b[36mclear\x1b[0m     Clear terminal screen\r\n' +
            '  \x1b[36mexit\x1b[0m      Close this session\r\n';
        } else if (cmd === 'status') {
          out += `session=${sessionId} transport=${state.summary.transport} pty=${state.cols}x${state.rows}\r\n`;
        } else if (cmd === 'uname -a' || cmd === 'uname') {
          out += 'Korsh korsh-core 0.1.0-alpha headless-microkernel\r\n';
        } else if (cmd === 'ls') {
          out += '\x1b[34mcrates/\x1b[0m  \x1b[34mpackages/\x1b[0m  \x1b[34mplugins/\x1b[0m  \x1b[34mapps/\x1b[0m  Cargo.toml  README.md\r\n';
        } else if (cmd === 'clear') {
          out += '\x1b[2J\x1b[H';
        } else if (cmd === 'exit') {
          out += 'logout\r\n';
          sessionStreamHub.emit(sessionId, encoder.encode(out));
          await this.disconnectSession(sessionId);
          return;
        } else if (cmd.length > 0) {
          out += `\x1b[90mkorsh:\x1b[0m executed \`${cmd}\`\r\n`;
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
      await invoke('session_resize', { sessionId, cols, rows });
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
      await invoke('session_disconnect', { sessionId });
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
      return invoke<T>('command_dispatch', { command, params });
    }

    if (command === 'sftp.list_directory') {
      return {
        path: (params.path as string) ?? '/home/korsh',
        entries: [
          { name: '.ssh', kind: 'dir', size: 4096, permissions: 'drwx------' },
          { name: 'deployments', kind: 'dir', size: 4096, permissions: 'drwxr-xr-x' },
          { name: 'docker-compose.yml', kind: 'file', size: 1842, permissions: '-rw-r--r--' },
          { name: 'service.log', kind: 'file', size: 48290, permissions: '-rw-r--r--' },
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
    throw new Error(`Command not found: ${command}`);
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
