import { create } from 'zustand';
import {
  applyThemeToDocument,
  type CoreEvent,
  type HostEntry,
  type PluginInfo,
  type SessionConfig,
  type SessionSummary,
} from '@korsh/sdk';
import { korshBridge } from '../bridge/korshBridge';
import { BUILTIN_THEMES, getThemeById } from '../themes/builtins';
import {
  closePane,
  createLeaf,
  findFirstPaneId,
  findPane,
  listSessionIdsInTree,
  nextId,
  splitPane,
  type SplitDirection,
  type SplitNode,
} from './splitTree';

export interface WorkspaceTab {
  id: string;
  title: string;
  root: SplitNode;
  focusedPaneId: string;
}

interface KorshStoreState {
  hosts: HostEntry[];
  plugins: PluginInfo[];
  sessions: Record<string, SessionSummary>;
  tabs: WorkspaceTab[];
  activeTabId: string | null;
  activeSidebarPanelId: string;
  sidebarCollapsed: boolean;
  activeThemeId: string;
  commandPaletteOpen: boolean;
  quickConnectOpen: boolean;
  statusMessage: string | null;
  initialized: boolean;

  bootstrap: () => Promise<void>;
  refreshHosts: () => Promise<void>;
  openDemoTab: (label?: string) => Promise<void>;
  openSshTab: (config: SessionConfig, title?: string) => Promise<void>;
  connectHostEntry: (entry: HostEntry) => Promise<void>;
  splitActivePane: (direction: SplitDirection) => Promise<void>;
  closeWorkspacePane: (tabId: string, paneId: string) => Promise<void>;
  closeTab: (tabId: string) => Promise<void>;
  setActiveTab: (tabId: string) => void;
  focusPane: (tabId: string, paneId: string) => void;
  setActiveSidebarPanel: (panelId: string) => void;
  toggleSidebar: () => void;
  setTheme: (themeId: string) => void;
  cycleTheme: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setQuickConnectOpen: (open: boolean) => void;
  handleBusEvent: (event: CoreEvent) => void;
  getActiveSession: () => SessionSummary | null;
}

export const useKorshStore = create<KorshStoreState>((set, get) => ({
  hosts: [],
  plugins: [],
  sessions: {},
  tabs: [],
  activeTabId: null,
  activeSidebarPanelId: 'korsh.core.hosts',
  sidebarCollapsed: false,
  activeThemeId: BUILTIN_THEMES[0].id,
  commandPaletteOpen: false,
  quickConnectOpen: false,
  statusMessage: null,
  initialized: false,

  async bootstrap() {
    if (get().initialized) return;
    applyThemeToDocument(getThemeById(get().activeThemeId));

    const [hosts, plugins] = await Promise.all([
      korshBridge.listHosts().catch(() => [] as HostEntry[]),
      korshBridge.listPlugins().catch(() => [] as PluginInfo[]),
    ]);

    set({ hosts, plugins, initialized: true });
    await get().openDemoTab('korsh-demo@loopback');
  },

  async refreshHosts() {
    const hosts = await korshBridge.listHosts().catch(() => [] as HostEntry[]);
    set({ hosts });
  },

  async openDemoTab(label) {
    try {
      const summary = await korshBridge.connectDemo(label, 96, 28);
      const leaf = createLeaf(summary.id);
      const tabId = nextId('tab');
      const tab: WorkspaceTab = {
        id: tabId,
        title: summary.label,
        root: leaf,
        focusedPaneId: leaf.paneId,
      };
      set((state) => ({
        sessions: { ...state.sessions, [summary.id]: summary },
        tabs: [...state.tabs, tab],
        activeTabId: tabId,
        statusMessage: `Connected ${summary.label}`,
      }));
    } catch (err) {
      set({
        statusMessage: `Failed to launch demo session: ${
          err instanceof Error ? err.message : String(err)
        }`,
      });
    }
  },

  async openSshTab(config, title) {
    try {
      const summary = await korshBridge.connectSsh(config);
      const leaf = createLeaf(summary.id);
      const tabId = nextId('tab');
      const tab: WorkspaceTab = {
        id: tabId,
        title: title ?? summary.label,
        root: leaf,
        focusedPaneId: leaf.paneId,
      };
      set((state) => ({
        sessions: { ...state.sessions, [summary.id]: summary },
        tabs: [...state.tabs, tab],
        activeTabId: tabId,
        quickConnectOpen: false,
        statusMessage: `Connected ${summary.label}`,
      }));
    } catch (err) {
      set({
        statusMessage: `SSH error: ${err instanceof Error ? err.message : String(err)}`,
      });
      throw err;
    }
  },

  async connectHostEntry(entry) {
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
    await get().openSshTab(config, entry.alias);
  },

  async splitActivePane(direction) {
    const { tabs, activeTabId } = get();
    const activeTab = tabs.find((t) => t.id === activeTabId);
    if (!activeTab) {
      await get().openDemoTab();
      return;
    }

    const summary = await korshBridge.connectDemo(
      `split-${tabs.length + 1}@loopback`,
      80,
      24,
    );
    set((state) => {
      const nextTabs = state.tabs.map((tab) => {
        if (tab.id !== activeTab.id) return tab;
        const { tree, newPaneId } = splitPane(
          tab.root,
          tab.focusedPaneId,
          direction,
          summary.id,
        );
        return {
          ...tab,
          root: tree,
          focusedPaneId: newPaneId,
        };
      });
      return {
        sessions: { ...state.sessions, [summary.id]: summary },
        tabs: nextTabs,
      };
    });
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
      };
    });
  },

  setActiveTab(tabId) {
    set({ activeTabId: tabId });
  },

  focusPane(tabId, paneId) {
    set((state) => ({
      activeTabId: tabId,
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
    set({ activeThemeId: theme.id, statusMessage: `Theme: ${theme.name}` });
  },

  cycleTheme() {
    const currentId = get().activeThemeId;
    const idx = BUILTIN_THEMES.findIndex((t) => t.id === currentId);
    const next = BUILTIN_THEMES[(idx + 1) % BUILTIN_THEMES.length];
    get().setTheme(next.id);
  },

  setCommandPaletteOpen(open) {
    set({ commandPaletteOpen: open });
  },

  setQuickConnectOpen(open) {
    set({ quickConnectOpen: open });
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
        };
      });
    } else if (event.type === 'notification') {
      set({ statusMessage: `${event.title}: ${event.message}` });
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
}));
