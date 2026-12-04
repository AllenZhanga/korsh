import { Plus, Terminal } from 'lucide-react';
import { listPaneIds, type SplitNode } from '../store/splitTree';
import { useKorshStore } from '../store/useKorshStore';
import { TerminalPane } from './TerminalPane';

function SplitTreeView({
  tabId,
  node,
  focusedPaneId,
  canClosePane,
}: {
  tabId: string;
  node: SplitNode;
  focusedPaneId: string;
  canClosePane: boolean;
}) {
  if (node.kind === 'leaf') {
    return (
      <div className="min-h-0 min-w-0 flex-1">
        <TerminalPane
          tabId={tabId}
          paneId={node.paneId}
          sessionId={node.sessionId}
          focused={node.paneId === focusedPaneId}
          canClosePane={canClosePane}
        />
      </div>
    );
  }

  const isHorizontal = node.direction === 'horizontal';
  return (
    <div
      className={`flex min-h-0 min-w-0 flex-1 gap-1 ${
        isHorizontal ? 'flex-row' : 'flex-col'
      }`}
    >
      <div
        className="flex min-h-0 min-w-0"
        style={{ flexGrow: node.ratio, flexBasis: 0 }}
      >
        <SplitTreeView
          tabId={tabId}
          node={node.first}
          focusedPaneId={focusedPaneId}
          canClosePane={canClosePane}
        />
      </div>
      <div
        className="flex min-h-0 min-w-0"
        style={{ flexGrow: 1 - node.ratio, flexBasis: 0 }}
      >
        <SplitTreeView
          tabId={tabId}
          node={node.second}
          focusedPaneId={focusedPaneId}
          canClosePane={canClosePane}
        />
      </div>
    </div>
  );
}

export function SplitWorkspace() {
  const tabs = useKorshStore((s) => s.tabs);
  const activeTabId = useKorshStore((s) => s.activeTabId);
  const openDemoTab = useKorshStore((s) => s.openDemoTab);
  const setQuickConnectOpen = useKorshStore((s) => s.setQuickConnectOpen);

  if (tabs.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center bg-[var(--korsh-bg-base)] p-6 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-[var(--korsh-border-strong)] bg-[var(--korsh-bg-surface)] text-[var(--korsh-accent)]">
          <Terminal className="h-5 w-5" />
        </div>
        <h2 className="mt-4 text-sm font-semibold text-[var(--korsh-text-primary)]">
          No Active Terminal Session
        </h2>
        <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-[var(--korsh-text-secondary)]">
          Select a host from the sidebar, open Quick Connect for SSH / ProxyJump, or launch the built-in Rust loopback PTY.
        </p>
        <div className="mt-5 flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => void openDemoTab()}
            className="flex items-center gap-1.5 rounded border border-[var(--korsh-border-strong)] bg-[var(--korsh-bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--korsh-text-primary)] transition-colors hover:bg-[var(--korsh-bg-hover)]"
          >
            <Terminal className="h-3.5 w-3.5 text-[var(--korsh-accent)]" />
            <span>Launch Demo PTY</span>
          </button>
          <button
            type="button"
            onClick={() => setQuickConnectOpen(true)}
            className="flex items-center gap-1.5 rounded bg-[var(--korsh-accent)] px-3 py-1.5 text-xs font-medium text-[var(--korsh-accent-foreground)] transition-opacity hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Quick SSH</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <main className="relative flex min-h-0 min-w-0 flex-1 bg-[var(--korsh-bg-base)] p-1">
      {tabs.map((tab) => {
        const isActive = tab.id === activeTabId;
        const paneCount = listPaneIds(tab.root).length;
        return (
          <div
            key={tab.id}
            className={`min-h-0 min-w-0 flex-1 ${isActive ? 'flex' : 'hidden'}`}
          >
            <SplitTreeView
              tabId={tab.id}
              node={tab.root}
              focusedPaneId={tab.focusedPaneId}
              canClosePane={paneCount > 1}
            />
          </div>
        );
      })}
    </main>
  );
}
