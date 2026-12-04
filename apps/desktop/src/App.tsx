import { useEffect } from 'react';
import { korshBridge } from './bridge/korshBridge';
import { CommandPalette } from './components/CommandPalette';
import { HostEditorModal } from './components/HostEditorModal';
import { HostKeyModal } from './components/HostKeyModal';
import { PasswordPromptModal } from './components/PasswordPromptModal';
import { QuickConnectModal } from './components/QuickConnectModal';
import { Sidebar } from './components/Sidebar';
import { SplitWorkspace } from './components/SplitWorkspace';
import { StatusBar } from './components/StatusBar';
import { TopBar } from './components/TopBar';
import { initializeFrontendPlugins } from './plugins/bootstrap';
import { useKorshStore } from './store/useKorshStore';

initializeFrontendPlugins();

export function App() {
  const bootstrap = useKorshStore((s) => s.bootstrap);
  const handleBusEvent = useKorshStore((s) => s.handleBusEvent);

  useEffect(() => {
    void bootstrap();
    let disposeBus: (() => void) | undefined;
    void korshBridge.subscribeBus(handleBusEvent).then((unlisten) => {
      disposeBus = unlisten;
    });
    return () => {
      disposeBus?.();
    };
  }, [bootstrap, handleBusEvent]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--korsh-bg-base)] text-[var(--korsh-text-primary)]">
      <TopBar />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar />
        <SplitWorkspace />
      </div>
      <StatusBar />
      <CommandPalette />
      <QuickConnectModal />
      <HostEditorModal />
      <HostKeyModal />
      <PasswordPromptModal />
    </div>
  );
}

export default App;
