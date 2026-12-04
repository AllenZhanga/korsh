import { FolderTree } from 'lucide-react';
import type { KorshFrontendPlugin, PluginApi } from '@korsh/sdk';
import { SftpPanel } from './SftpPanel';

export const sftpPlugin: KorshFrontendPlugin = {
  id: 'korsh.sftp',
  name: 'SFTP File Browser',
  version: '0.1.0',
  description: 'Remote SFTP file browser registered via @korsh/sdk sidebar slot',
  permissions: [
    'ssh.session:read',
    'ssh.channel:open',
    'command:register',
    'ui.slot:*',
  ],
  activate(api: PluginApi) {
    const disposeSlot = api.registerSlot({
      id: 'korsh.sftp.panel',
      slot: 'sidebar.panel',
      pluginId: 'korsh.sftp',
      label: 'SFTP',
      order: 20,
      icon: <FolderTree className="h-4 w-4" />,
      render: (ctx) => <SftpPanel api={api} activeSession={ctx.activeSession} />,
    });

    const disposeCmd = api.registerCommand({
      id: 'korsh.sftp.open',
      title: 'Open SFTP File Browser',
      category: 'Plugins',
      keywords: ['sftp', 'files', 'remote', 'upload'],
      run: () => {
        api.focusSidebarPanel('korsh.sftp.panel');
      },
    });

    return () => {
      disposeSlot();
      disposeCmd();
    };
  },
};

export { SftpPanel };
