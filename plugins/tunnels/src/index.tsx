import { useEffect, useState } from 'react';
import { ArrowLeftRight, Network } from 'lucide-react';
import type { KorshFrontendPlugin, PluginApi } from '@korsh/sdk';
import { TunnelsPanel } from './TunnelsPanel';

function TunnelStatusBadge({
  api,
  onFocus,
}: {
  api: PluginApi;
  onFocus: () => void;
}) {
  const [activeCount, setActiveCount] = useState(0);

  useEffect(() => {
    let mounted = true;
    void api
      .dispatchBackendCommand<{ tunnels: Array<{ active: boolean }> }>(
        'tunnels.list',
        {},
      )
      .then((res) => {
        if (mounted) {
          setActiveCount((res.tunnels ?? []).filter((t) => t.active).length);
        }
      })
      .catch(() => {
        // Ignore transient status badge errors during initialization.
      });
    return () => {
      mounted = false;
    };
  }, [api]);

  return (
    <button
      type="button"
      onClick={onFocus}
      className="flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[11px] text-[var(--korsh-text-secondary)] transition-colors hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
      title="Open Port Forwarding panel"
    >
      <ArrowLeftRight className="h-3 w-3 text-[var(--korsh-accent)]" />
      <span>Tunnels: {activeCount}</span>
    </button>
  );
}

export const tunnelsPlugin: KorshFrontendPlugin = {
  id: 'korsh.tunnels',
  name: 'Port Forwarding',
  version: '0.1.0',
  description: 'Local, remote, and SOCKS5 port forwarding manager via @korsh/sdk',
  permissions: ['ssh.session:read', 'command:register', 'ui.slot:*', 'net.listen'],
  activate(api: PluginApi) {
    const disposeSidebar = api.registerSlot({
      id: 'korsh.tunnels.panel',
      slot: 'sidebar.panel',
      pluginId: 'korsh.tunnels',
      label: 'Tunnels',
      order: 30,
      icon: <Network className="h-4 w-4" />,
      render: (ctx) => <TunnelsPanel api={api} activeSession={ctx.activeSession} />,
    });

    const disposeStatus = api.registerSlot({
      id: 'korsh.tunnels.status',
      slot: 'statusbar.left',
      pluginId: 'korsh.tunnels',
      label: 'Tunnels',
      order: 20,
      render: (ctx) => (
        <TunnelStatusBadge
          api={api}
          onFocus={() => ctx.openSidebarPanel('korsh.tunnels.panel')}
        />
      ),
    });

    const disposeCmd = api.registerCommand({
      id: 'korsh.tunnels.open',
      title: 'Open Port Forwarding Manager',
      category: 'Plugins',
      keywords: ['tunnel', 'port', 'forward', 'socks'],
      run: () => {
        api.focusSidebarPanel('korsh.tunnels.panel');
      },
    });

    return () => {
      disposeSidebar();
      disposeStatus();
      disposeCmd();
    };
  },
};

export { TunnelsPanel };
