import { create } from 'zustand';
import {
  applyThemeToDocument,
  type AppRuntimeInfo,
  type CoreEvent,
  type HostEntry,
  type HostKeyChallenge,
  type HostKeyPolicy,
  type PluginInfo,
  type SavedHost,
  type SavedHostInput,
  type SessionConfig,
  type SessionSummary,
  type TerminalRendererMode,
} from '@korsh/sdk';
import { korshBridge, normalizeBridgeError } from '../bridge/korshBridge';
import { BUILTIN_THEMES, getThemeById } from '../themes/builtins';
import {
  closePane,
  createLeaf,
  findFirstPaneId,
  findPane,
  listSessionIdsInTree,
  nextId,
  splitPane,
  updatePaneSession,
  type SplitDirection,
  type SplitNode,
} from './splitTree';

const RENDERER_STORAGE_KEY = 'korsh.terminal.renderer';

function loadInitialRendererMode(): TerminalRendererMode {
  if (typeof localStorage === 'undefined') return 'auto';
  const saved = localStorage.getItem(RENDERER_STORAGE_KEY);
  if (saved === 'dom' || saved === 'webgl' || saved === 'auto') {
    return saved;
  }
  return 'auto';
}

export interface WorkspaceTab {
  id: string;
  title: string;
  root: SplitNode;
  focusedPaneId: string;
}

export type SessionTarget =
  | { kind: 'saved'; hostId: string; title: string }
  | { kind: 'adhoc'; config: SessionConfig; title: string };

export interface PendingHostKeyState {
  challenge: HostKeyChallenge;
  resolving: boolean;
  retry: (policy: HostKeyPolicy) => Promise<void>;
}

export interface PendingPasswordState {
  host: SavedHost;
  retry: (password: string, saveToKeyring: boolean) => Promise<void>;
}

interface ConnectSavedHostOptions {
  splitDirection?: SplitDirection;
  hostKeyPolicy?: HostKeyPolicy;
  overrideSecret?: string;
  replaceTarget?: { tabId: string; paneId: string };
}

interface OpenSshTabOptions {
  splitDirection?: SplitDirection;
  replaceTarget?: { tabId: string; paneId: string };
}

interface KorshStoreState {
  savedHosts: SavedHost[];
  sshConfigHosts: HostEntry[];
  discoveredKeys: string[];
  plugins: PluginInfo[];
  sessions: Record<string, SessionSummary>;
  sessionTargets: Record<string, SessionTarget>;
  tabs: WorkspaceTab[];
  activeTabId: string | null;
  showDashboard: boolean;
  activeSidebarPanelId: string;
  sidebarCollapsed: boolean;
  activeThemeId: string;
  runtimeInfo: AppRuntimeInfo;
  rendererMode: TerminalRendererMode;
  commandPaletteOpen: boolean;
  quickConnectOpen: boolean;
  hostEditorOpen: boolean;
  editingHost: SavedHost | null;
  pendingHostKey: PendingHostKeyState | null;
  pendingPasswordPrompt: PendingPasswordState | null;
  statusMessage: string | null;
  statusLevel: 'info' | 'error';
  initialized: boolean;

  bootstrap: () => Promise<void>;
  refreshHosts: () => Promise<void>;
  saveHost: (input: SavedHostInput, andConnect?: boolean) => Promise<SavedHost>;
  deleteHost: (id: string) => Promise<void>;
  togglePinHost: (host: SavedHost) => Promise<void>;
  importSshConfigHost: (alias: string) => Promise<SavedHost>;

  connectSavedHost: (host: SavedHost, options?: ConnectSavedHostOptions) => Promise<void>;
  openSshTab: (
    config: SessionConfig,
    title?: string,
    options?: OpenSshTabOptions,
  ) => Promise<void>;
  connectSshConfigHost: (entry: HostEntry, splitDirection?: SplitDirection) => Promise<void>;
  reconnectPane: (tabId: string, paneId: string, oldSessionId: string) => Promise<void>;
  splitActivePane: (direction: SplitDirection) => Promise<void>;
  closeWorkspacePane: (tabId: string, paneId: string) => Promise<void>;
  closeTab: (tabId: string) => Promise<void>;

  setActiveTab: (tabId: string) => void;
  setShowDashboard: (show: boolean) => void;
  focusPane: (tabId: string, paneId: string) => void;
  setActiveSidebarPanel: (panelId: string) => void;
  toggleSidebar: () => void;
  setTheme: (themeId: string) => void;
  cycleTheme: () => void;
  setRendererMode: (mode: TerminalRendererMode) => void;
  cycleRendererMode: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setQuickConnectOpen: (open: boolean) => void;
  openNewHostEditor: () => void;
  openEditHostEditor: (host: SavedHost) => void;
  closeHostEditor: () => void;
  resolvePendingHostKey: (policy: HostKeyPolicy) => Promise<void>;
  cancelPendingHostKey: () => void;
  resolvePendingPassword: (password: string, saveToKeyring: boolean) => Promise<void>;
  cancelPendingPassword: () => void;
  handleBusEvent: (event: CoreEvent) => void;
  getActiveSession: () => SessionSummary | null;
}

export const useKorshStore = create<KorshStoreState>((set, get) => {
  const attachSessionToWorkspace = (
    summary: SessionSummary,
    title: string,
    target: SessionTarget,
    options?: {
      splitDirection?: SplitDirection;
      replaceTarget?: { tabId: string; paneId: string };
    },
  ) => {
    set((state) => {
      const nextSessions = { ...state.sessions, [summary.id]: summary };
      const nextTargets = { ...state.sessionTargets, [summary.id]: target };

      if (options?.replaceTarget) {
        const { tabId, paneId } = options.replaceTarget;
        return {
          sessions: nextSessions,
          sessionTargets: nextTargets,
          tabs: state.tabs.map((tab) =>
            tab.id === tabId
              ? {
                  ...tab,
                  root: updatePaneSession(tab.root, paneId, summary.id),
                  focusedPaneId: paneId,
                }
              : tab,
          ),
          activeTabId: tabId,
          showDashboard: false,
          quickConnectOpen: false,
          statusMessage: `Reconnected ${title}`,
          statusLevel: 'info',
        };
      }

      if (options?.splitDirection && state.activeTabId) {
        const activeTab = state.tabs.find((t) => t.id === state.activeTabId);
        if (activeTab) {
          const { tree, newPaneId, didSplit } = splitPane(
            activeTab.root,
            activeTab.focusedPaneId,
            options.splitDirection,
            summary.id,
          );
          if (didSplit) {
            return {
              sessions: nextSessions,
              sessionTargets: nextTargets,
              tabs: state.tabs.map((tab) =>
                tab.id === activeTab.id
                  ? { ...tab, root: tree, focusedPaneId: newPaneId }
                  : tab,
              ),
              showDashboard: false,
              quickConnectOpen: false,
              statusMessage: `Connected ${title}`,
              statusLevel: 'info',
            };
          }
        }
      }

      const leaf = createLeaf(summary.id);
      const tabId = nextId('tab');
      const tab: WorkspaceTab = {
        id: tabId,
        title,
        root: leaf,
        focusedPaneId: leaf.paneId,
      };
      return {
        sessions: nextSessions,
        sessionTargets: nextTargets,
        tabs: [...state.tabs, tab],
        activeTabId: tabId,
        showDashboard: false,
        quickConnectOpen: false,
        statusMessage: `Connected ${title}`,
        statusLevel: 'info',
      };
    });
  };

  return {
    savedHosts: [],
    sshConfigHosts: [],
    discoveredKeys: [],
    plugins: [],
    sessions: {},
    sessionTargets: {},
    tabs: [],
    activeTabId: null,
    showDashboard: true,
    activeSidebarPanelId: 'korsh.core.hosts',
    sidebarCollapsed: false,
    activeThemeId: BUILTIN_THEMES[0].id,
    runtimeInfo: {
      platform: 'linux',
      webkit_dmabuf_disabled: false,
      default_renderer: 'dom',
    },
    rendererMode: loadInitialRendererMode(),
    commandPaletteOpen: false,
    quickConnectOpen: false,
    hostEditorOpen: false,
    editingHost: null,
    pendingHostKey: null,
    pendingPasswordPrompt: null,
    statusMessage: null,
    statusLevel: 'info',
    initialized: false,

    async bootstrap() {
      if (get().initialized) return;
      applyThemeToDocument(getThemeById(get().activeThemeId));

      const [runtimeInfo, savedHosts, sshConfigHosts, discoveredKeys, plugins] =
        await Promise.all([
          korshBridge.getRuntimeInfo().catch(() => get().runtimeInfo),
          korshBridge.listSavedHosts().catch(() => [] as SavedHost[]),
          korshBridge.listHosts().catch(() => [] as HostEntry[]),
          korshBridge.discoverSshKeys().catch(() => [] as string[]),
          korshBridge.listPlugins().catch(() => [] as PluginInfo[]),
        ]);

      set({
        runtimeInfo,
        savedHosts,
        sshConfigHosts,
        discoveredKeys,
        plugins,
        initialized: true,
        showDashboard: true,
      });
    },

    async refreshHosts() {
      const [savedHosts, sshConfigHosts, discoveredKeys] = await Promise.all([
        korshBridge.listSavedHosts().catch(() => get().savedHosts),
        korshBridge.listHosts().catch(() => get().sshConfigHosts),
        korshBridge.discoverSshKeys().catch(() => get().discoveredKeys),
      ]);
      set({ savedHosts, sshConfigHosts, discoveredKeys });
    },

    async saveHost(input, andConnect = false) {
      const saved = await korshBridge.upsertSavedHost(input);
      const savedHosts = await korshBridge.listSavedHosts().catch(() => get().savedHosts);
      set({
        savedHosts,
        hostEditorOpen: false,
        editingHost: null,
        statusMessage: `Saved host ${saved.name}`,
        statusLevel: 'info',
      });
      if (andConnect) {
        await get().connectSavedHost(saved);
      }
      return saved;
    },

    async deleteHost(id) {
      const target = get().savedHosts.find((h) => h.id === id);
      await korshBridge.deleteSavedHost(id);
      const savedHosts = await korshBridge.listSavedHosts().catch(() => []);
      set({
        savedHosts,
        statusMessage: target ? `Deleted host ${target.name}` : 'Deleted host',
        statusLevel: 'info',
      });
    },

    async togglePinHost(host) {
      await korshBridge.upsertSavedHost({
        id: host.id,
        name: host.name,
        group: host.group,
        tags: host.tags,
        color: host.color,
        pinned: !host.pinned,
        host: host.host,
        port: host.port,
        username: host.username,
        auth_kind: host.auth_kind,
        identity_file: host.identity_file,
        proxy_jump: host.proxy_jump,
        notes: host.notes,
      });
      const savedHosts = await korshBridge.listSavedHosts().catch(() => get().savedHosts);
      set({ savedHosts });
    },

    async importSshConfigHost(alias) {
      const saved = await korshBridge.importSshConfigHost(alias);
      const savedHosts = await korshBridge.listSavedHosts().catch(() => get().savedHosts);
      set({
        savedHosts,
        statusMessage: `Imported ${saved.name} from ~/.ssh/config`,
        statusLevel: 'info',
      });
      return saved;
    },

    async connectSavedHost(host, options) {
      if (
        host.auth_kind === 'password' &&
        !host.has_saved_secret &&
        !options?.overrideSecret
      ) {
        set({
          pendingPasswordPrompt: {
            host,
            retry: async (password, saveToKeyring) => {
              if (saveToKeyring && password) {
                await korshBridge.upsertSavedHost({
                  id: host.id,
                  name: host.name,
                  group: host.group,
                  tags: host.tags,
                  color: host.color,
                  pinned: host.pinned,
                  host: host.host,
                  port: host.port,
                  username: host.username,
                  auth_kind: host.auth_kind,
                  identity_file: host.identity_file,
                  proxy_jump: host.proxy_jump,
                  notes: host.notes,
                  secret: password,
                });
                const refreshed = await korshBridge.listSavedHosts().catch(() => get().savedHosts);
                set({ savedHosts: refreshed });
              }
              await get().connectSavedHost(host, {
                ...options,
                overrideSecret: password,
              });
            },
          },
        });
        return;
      }

      set({
        statusMessage: `Connecting to ${host.name} (${host.username}@${host.host}:${host.port})...`,
        statusLevel: 'info',
      });

      try {
        const summary = await korshBridge.connectSavedHost({
          hostId: host.id,
          overrideSecret: options?.overrideSecret ?? null,
          hostKeyPolicy: options?.hostKeyPolicy ?? 'known_hosts',
          cols: 100,
          rows: 30,
        });

        attachSessionToWorkspace(
          summary,
          host.name,
          { kind: 'saved', hostId: host.id, title: host.name },
          {
            splitDirection: options?.splitDirection,
            replaceTarget: options?.replaceTarget,
          },
        );

        const savedHosts = await korshBridge.listSavedHosts().catch(() => get().savedHosts);
        set({ savedHosts });
      } catch (rawErr) {
        const err = normalizeBridgeError(rawErr);
        if (err.code === 'host_key_verification_required' && err.hostKey) {
          set({
            pendingHostKey: {
              challenge: err.hostKey,
              resolving: false,
              retry: async (policy) => {
                await get().connectSavedHost(host, {
                  ...options,
                  hostKeyPolicy: policy,
                });
              },
            },
            statusMessage: `Host key verification required for ${err.hostKey.host}:${err.hostKey.port}`,
            statusLevel: 'info',
          });
          return;
        }
        set({
          statusMessage: err.message,
          statusLevel: 'error',
        });
        throw err;
      }
    },

    async openSshTab(config, title, options) {
      const displayTitle = title ?? `${config.username}@${config.host}`;
      set({
        statusMessage: `Connecting to ${displayTitle}...`,
        statusLevel: 'info',
      });

      try {
        const summary = await korshBridge.connectSsh(config);
        const safeConfig: SessionConfig = {
          ...config,
          host_key_policy: 'known_hosts',
        };
        attachSessionToWorkspace(
          summary,
          displayTitle,
          { kind: 'adhoc', config: safeConfig, title: displayTitle },
          options,
        );
      } catch (rawErr) {
        const err = normalizeBridgeError(rawErr);
        if (err.code === 'host_key_verification_required' && err.hostKey) {
          set({
            pendingHostKey: {
              challenge: err.hostKey,
              resolving: false,
              retry: async (policy) => {
                await get().openSshTab(
                  { ...config, host_key_policy: policy },
                  title,
                  options,
                );
              },
            },
            statusMessage: `Host key verification required for ${err.hostKey.host}:${err.hostKey.port}`,
            statusLevel: 'info',
          });
          return;
        }
        set({
          statusMessage: err.message,
          statusLevel: 'error',
        });
        throw err;
      }
    },

    async connectSshConfigHost(entry, splitDirection) {
      const config: SessionConfig = {
        host: entry.hostname,
        port: entry.port,
        username: entry.user ?? 'root',
        proxy_jump: entry.proxy_jump,
        auth: entry.identity_files[0]
          ? { type: 'private_key', path: entry.identity_files[0], passphrase: null }
          : { type: 'auto' },
        host_key_policy: 'known_hosts',
      };
      await get().openSshTab(config, entry.alias, { splitDirection });
    },

    async reconnectPane(tabId, paneId, oldSessionId) {
      const target = get().sessionTargets[oldSessionId];
      if (!target) {
        set({ quickConnectOpen: true });
        return;
      }
      await korshBridge.disconnectSession(oldSessionId).catch(() => {});

      if (target.kind === 'saved') {
        const host = get().savedHosts.find((h) => h.id === target.hostId);
        if (host) {
          await get().connectSavedHost(host, { replaceTarget: { tabId, paneId } });
          return;
        }
      } else {
        await get().openSshTab(target.config, target.title, {
          replaceTarget: { tabId, paneId },
        });
        return;
      }

      set({
        statusMessage: 'Original host profile no longer exists; please connect again.',
        statusLevel: 'error',
      });
    },

    async splitActivePane(direction) {
      const { tabs, activeTabId, sessionTargets, savedHosts } = get();
      const activeTab = tabs.find((t) => t.id === activeTabId);
      if (!activeTab) {
        set({ quickConnectOpen: true });
        return;
      }
      const focused = findPane(activeTab.root, activeTab.focusedPaneId);
      const target = focused?.sessionId ? sessionTargets[focused.sessionId] : undefined;

      if (!target) {
        set({ quickConnectOpen: true });
        return;
      }

      if (target.kind === 'saved') {
        const host = savedHosts.find((h) => h.id === target.hostId);
        if (host) {
          await get().connectSavedHost(host, { splitDirection: direction });
          return;
        }
      } else {
        await get().openSshTab(target.config, target.title, { splitDirection: direction });
        return;
      }

      set({ quickConnectOpen: true });
    },

    async closeWorkspacePane(tabId, paneId) {
      const tab = get().tabs.find((t) => t.id === tabId);
      if (!tab) return;

      const targetLeaf = findPane(tab.root, paneId);
      if (targetLeaf?.sessionId) {
        await korshBridge.disconnectSession(targetLeaf.sessionId).catch(() => {});
      }

      const nextRoot = closePane(tab.root, paneId);
      if (!nextRoot) {
        await get().closeTab(tabId);
        return;
      }

      set((state) => ({
        tabs: state.tabs.map((t) =>
          t.id === tabId
            ? {
                ...t,
                root: nextRoot,
                focusedPaneId:
                  t.focusedPaneId === paneId ? findFirstPaneId(nextRoot) : t.focusedPaneId,
              }
            : t,
        ),
      }));
    },

    async closeTab(tabId) {
      const tab = get().tabs.find((t) => t.id === tabId);
      if (!tab) return;

      const sessionIds = listSessionIdsInTree(tab.root);
      await Promise.all(
        sessionIds.map((sid) => korshBridge.disconnectSession(sid).catch(() => {})),
      );

      set((state) => {
        const remaining = state.tabs.filter((t) => t.id !== tabId);
        let nextActive = state.activeTabId;
        if (state.activeTabId === tabId) {
          nextActive = remaining.length > 0 ? remaining[remaining.length - 1].id : null;
        }
        return {
          tabs: remaining,
          activeTabId: nextActive,
          showDashboard: remaining.length === 0 ? true : state.showDashboard,
        };
      });
    },

    setActiveTab(tabId) {
      set({ activeTabId: tabId, showDashboard: false });
    },

    setShowDashboard(show) {
      set({ showDashboard: show });
    },

    focusPane(tabId, paneId) {
      set((state) => ({
        activeTabId: tabId,
        showDashboard: false,
        tabs: state.tabs.map((t) =>
          t.id === tabId ? { ...t, focusedPaneId: paneId } : t,
        ),
      }));
    },

    setActiveSidebarPanel(panelId) {
      set((state) => {
        if (state.activeSidebarPanelId === panelId && !state.sidebarCollapsed) {
          return { sidebarCollapsed: true };
        }
        return { activeSidebarPanelId: panelId, sidebarCollapsed: false };
      });
    },

    toggleSidebar() {
      set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed }));
    },

    setTheme(themeId) {
      const theme = getThemeById(themeId);
      applyThemeToDocument(theme);
      set({
        activeThemeId: theme.id,
        statusMessage: `Theme: ${theme.name}`,
        statusLevel: 'info',
      });
    },

    cycleTheme() {
      const currentId = get().activeThemeId;
      const idx = BUILTIN_THEMES.findIndex((t) => t.id === currentId);
      const next = BUILTIN_THEMES[(idx + 1) % BUILTIN_THEMES.length];
      get().setTheme(next.id);
    },

    setRendererMode(mode) {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(RENDERER_STORAGE_KEY, mode);
      }
      set({
        rendererMode: mode,
        statusMessage: `Terminal renderer: ${mode.toUpperCase()}`,
        statusLevel: 'info',
      });
    },

    cycleRendererMode() {
      const order: TerminalRendererMode[] = ['auto', 'dom', 'webgl'];
      const current = get().rendererMode;
      const next = order[(order.indexOf(current) + 1) % order.length];
      get().setRendererMode(next);
    },

    setCommandPaletteOpen(open) {
      set({ commandPaletteOpen: open });
    },

    setQuickConnectOpen(open) {
      set({ quickConnectOpen: open });
    },

    openNewHostEditor() {
      set({ hostEditorOpen: true, editingHost: null });
    },

    openEditHostEditor(host) {
      set({ hostEditorOpen: true, editingHost: host });
    },

    closeHostEditor() {
      set({ hostEditorOpen: false, editingHost: null });
    },

    async resolvePendingHostKey(policy) {
      const pending = get().pendingHostKey;
      if (!pending) return;
      set({ pendingHostKey: { ...pending, resolving: true } });
      try {
        await pending.retry(policy);
        set({ pendingHostKey: null });
      } catch (err) {
        const normalized = normalizeBridgeError(err);
        set({
          pendingHostKey: null,
          statusMessage: normalized.message,
          statusLevel: 'error',
        });
      }
    },

    cancelPendingHostKey() {
      set({
        pendingHostKey: null,
        statusMessage: 'Host key verification cancelled',
        statusLevel: 'info',
      });
    },

    async resolvePendingPassword(password, saveToKeyring) {
      const pending = get().pendingPasswordPrompt;
      if (!pending) return;
      set({ pendingPasswordPrompt: null });
      await pending.retry(password, saveToKeyring);
    },

    cancelPendingPassword() {
      set({
        pendingPasswordPrompt: null,
        statusMessage: 'Connection cancelled',
        statusLevel: 'info',
      });
    },

    handleBusEvent(event) {
      if (event.type === 'session_state_changed') {
        set((state) => {
          const existing = state.sessions[event.session_id];
          if (!existing) return state;
          return {
            sessions: {
              ...state.sessions,
              [event.session_id]: {
                ...existing,
                state: event.state,
              },
            },
            statusMessage: event.detail ?? state.statusMessage,
            statusLevel: event.state === 'error' ? 'error' : 'info',
          };
        });
      } else if (event.type === 'notification') {
        set({
          statusMessage: `${event.title}: ${event.message}`,
          statusLevel: event.level === 'error' ? 'error' : 'info',
        });
      }
    },

    getActiveSession() {
      const { tabs, activeTabId, sessions } = get();
      const activeTab = tabs.find((t) => t.id === activeTabId);
      if (!activeTab) return null;
      const focused = findPane(activeTab.root, activeTab.focusedPaneId);
      if (!focused?.sessionId) return null;
      return sessions[focused.sessionId] ?? null;
    },
  };
});
