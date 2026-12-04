import { listPaneIds, type SplitNode } from '../store/splitTree';
import { useKorshStore } from '../store/useKorshStore';
import { HostsDashboard } from './HostsDashboard';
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
  const showDashboard = useKorshStore((s) => s.showDashboard);

  const showingDashboard = showDashboard || tabs.length === 0;

  return (
    <main className="relative flex min-h-0 min-w-0 flex-1 bg-[var(--korsh-bg-base)]">
      {showingDashboard && <HostsDashboard />}

      {tabs.map((tab) => {
        const isActive = !showingDashboard && tab.id === activeTabId;
        const paneCount = listPaneIds(tab.root).length;
        return (
          <div
            key={tab.id}
            className={`min-h-0 min-w-0 flex-1 p-1 ${isActive ? 'flex' : 'hidden'}`}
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
