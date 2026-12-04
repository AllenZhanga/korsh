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
      id: 'korsh.session.newDemo',
      title: 'New Demo Loopback Terminal',
      category: 'Session',
      shortcut: 'Alt+T',
      keywords: ['demo', 'loopback', 'terminal', 'shell'],
      run: () => useKorshStore.getState().openDemoTab(),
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
      title: 'Split Active Pane Right',
      category: 'Workspace',
      shortcut: 'Alt+\\',
      keywords: ['split', 'horizontal', 'pane'],
      run: () => useKorshStore.getState().splitActivePane('horizontal'),
    }),
    commandRegistry.register({
      id: 'korsh.pane.splitDown',
      title: 'Split Active Pane Down',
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

  // Activate official & community plugins using the unified @korsh/sdk PluginApi.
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
