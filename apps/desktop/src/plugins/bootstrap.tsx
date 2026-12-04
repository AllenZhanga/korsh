import { Server } from 'lucide-react';
import {
  CommandRegistry,
  SlotRegistry,
  type KorshFrontendPlugin,
  type PluginApi,
} from '@korsh/sdk';
import { sftpPlugin } from '@korsh/plugin-sftp';
import { tunnelsPlugin } from '@korsh/plugin-tunnels';
import { korshBridge } from '../bridge/korshBridge';
import { HostsPanel } from '../components/HostsPanel';
import { useKorshStore } from '../store/useKorshStore';
import { BUILTIN_THEMES } from '../themes/builtins';

export const slotRegistry = new SlotRegistry();
export const commandRegistry = new CommandRegistry();

let pluginsMounted = false;
const disposers: Array<() => void> = [];

export function createPluginApi(): PluginApi {
  return {
    registerSlot: (registration) => slotRegistry.register(registration),
    registerCommand: (command) => commandRegistry.register(command),
    dispatchBackendCommand: (command, params) =>
      korshBridge.dispatchCommand(command, params ?? {}),
    pickUploadFiles: () => korshBridge.pickUploadFiles(),
    pickDownloadPath: (defaultName) => korshBridge.pickDownloadPath(defaultName),
    getActiveSession: () => useKorshStore.getState().getActiveSession(),
    focusSidebarPanel: (panelId) => {
      const store = useKorshStore.getState();
      if (store.sidebarCollapsed || store.activeSidebarPanelId !== panelId) {
        useKorshStore.setState({
          activeSidebarPanelId: panelId,
          sidebarCollapsed: false,
        });
      }
    },
  };
}

export function initializeFrontendPlugins(
  extraPlugins: KorshFrontendPlugin[] = [sftpPlugin, tunnelsPlugin],
): void {
  if (pluginsMounted) return;
  pluginsMounted = true;

  const api = createPluginApi();

  // Register core Hosts panel using the exact same SlotRegistry contract as plugins.
  disposers.push(
    slotRegistry.register({
      id: 'korsh.core.hosts',
      slot: 'sidebar.panel',
      pluginId: 'korsh.core',
      label: 'Hosts',
      order: 10,
      icon: <Server className="h-4 w-4" />,
      render: () => <HostsPanel />,
    }),
  );

  // Register core workbench commands.
  disposers.push(
    commandRegistry.register({
      id: 'korsh.hosts.new',
      title: 'New SSH Host...',
      category: 'Hosts',
      shortcut: 'Alt+H',
      keywords: ['new', 'add', 'host', 'ssh', 'save'],
      run: () => useKorshStore.getState().openNewHostEditor(),
    }),
    commandRegistry.register({
      id: 'korsh.hosts.dashboard',
      title: 'Open Hosts Dashboard',
      category: 'View',
      keywords: ['hosts', 'dashboard', 'home', 'manager'],
      run: () => useKorshStore.getState().setShowDashboard(true),
    }),
    commandRegistry.register({
      id: 'korsh.session.quickConnect',
      title: 'Quick Connect SSH Host...',
      category: 'Session',
      shortcut: 'Alt+N',
      keywords: ['ssh', 'connect', 'host', 'proxyjump'],
      run: () => useKorshStore.getState().setQuickConnectOpen(true),
    }),
    commandRegistry.register({
      id: 'korsh.pane.splitRight',
      title: 'Duplicate Session Split Right',
      category: 'Workspace',
      shortcut: 'Alt+\\',
      keywords: ['split', 'horizontal', 'pane'],
      run: () => useKorshStore.getState().splitActivePane('horizontal'),
    }),
    commandRegistry.register({
      id: 'korsh.pane.splitDown',
      title: 'Duplicate Session Split Down',
      category: 'Workspace',
      shortcut: 'Alt+-',
      keywords: ['split', 'vertical', 'pane'],
      run: () => useKorshStore.getState().splitActivePane('vertical'),
    }),
    commandRegistry.register({
      id: 'korsh.view.toggleSidebar',
      title: 'Toggle Sidebar Visibility',
      category: 'View',
      shortcut: 'Alt+B',
      keywords: ['sidebar', 'panel', 'collapse'],
      run: () => useKorshStore.getState().toggleSidebar(),
    }),
    commandRegistry.register({
      id: 'korsh.terminal.cycleRenderer',
      title: 'Cycle Terminal Renderer (Auto / DOM / WebGL)',
      category: 'Performance',
      keywords: ['renderer', 'dom', 'webgl', 'performance', 'lag'],
      run: () => useKorshStore.getState().cycleRendererMode(),
    }),
    commandRegistry.register({
      id: 'korsh.hosts.open',
      title: 'Focus Hosts Explorer',
      category: 'View',
      keywords: ['hosts', 'ssh', 'config', 'vault'],
      run: () => api.focusSidebarPanel('korsh.core.hosts'),
    }),
  );

  for (const theme of BUILTIN_THEMES) {
    disposers.push(
      commandRegistry.register({
        id: `korsh.theme.${theme.id}`,
        title: `Switch Theme: ${theme.name}`,
        category: 'Theme',
        keywords: ['theme', 'color', theme.appearance, theme.name.toLowerCase()],
        run: () => useKorshStore.getState().setTheme(theme.id),
      }),
    );
  }

  for (const plugin of extraPlugins) {
    const cleanup = plugin.activate(api);
    if (cleanup) {
      disposers.push(cleanup);
    }
  }
}

export function resetFrontendPluginsForTest(): void {
  while (disposers.length > 0) {
    const dispose = disposers.pop();
    dispose?.();
  }
  pluginsMounted = false;
}
