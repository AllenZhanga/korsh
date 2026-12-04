import { useEffect, useState } from 'react';
import {
  Columns2,
  LayoutGrid,
  Plus,
  Rows2,
  Terminal,
  X,
} from 'lucide-react';
import { slotRegistry } from '../plugins/bootstrap';
import { findPane } from '../store/splitTree';
import { useKorshStore } from '../store/useKorshStore';
import { KorshLogo } from './KorshLogo';

export function TopBar() {
  const tabs = useKorshStore((s) => s.tabs);
  const activeTabId = useKorshStore((s) => s.activeTabId);
  const showDashboard = useKorshStore((s) => s.showDashboard);
  const sessions = useKorshStore((s) => s.sessions);
  const setActiveTab = useKorshStore((s) => s.setActiveTab);
  const setShowDashboard = useKorshStore((s) => s.setShowDashboard);
  const closeTab = useKorshStore((s) => s.closeTab);
  const setQuickConnectOpen = useKorshStore((s) => s.setQuickConnectOpen);
  const splitActivePane = useKorshStore((s) => s.splitActivePane);
  const setActiveSidebarPanel = useKorshStore((s) => s.setActiveSidebarPanel);
  const setCommandPaletteOpen = useKorshStore((s) => s.setCommandPaletteOpen);

  const [, setTick] = useState(0);
  useEffect(() => slotRegistry.subscribe(() => setTick((n) => n + 1)), []);

  const topbarSlots = slotRegistry.getBySlot('topbar.actions');
  const activeSession = useKorshStore((s) => s.getActiveSession());
  const isDashboardActive = showDashboard || tabs.length === 0;

  return (
    <header className="flex h-10 shrink-0 select-none items-center justify-between border-b border-[var(--korsh-border)] bg-[var(--korsh-bg-surface)] px-2">
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        <div className="mr-1.5 flex items-center gap-1.5 pl-1 pr-1.5">
          <KorshLogo className="h-5 w-5 shrink-0" />
          <span className="text-xs font-semibold tracking-tight text-[var(--korsh-text-primary)]">
            Korsh
          </span>
        </div>

        <button
          type="button"
          onClick={() => setShowDashboard(true)}
          title="Hosts Dashboard"
          className={`flex h-7 items-center gap-1.5 rounded px-2.5 text-xs transition-colors ${
            isDashboardActive
              ? 'border border-[var(--korsh-border-strong)] bg-[var(--korsh-bg-elevated)] text-[var(--korsh-text-primary)]'
              : 'border border-transparent text-[var(--korsh-text-secondary)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]'
          }`}
        >
          <LayoutGrid className="h-3.5 w-3.5 text-[var(--korsh-accent)]" />
          <span className="text-[11px] font-medium">Hosts</span>
        </button>

        {tabs.map((tab) => {
          const isActive = !isDashboardActive && tab.id === activeTabId;
          const activeSessionId =
            findPane(tab.root, tab.focusedPaneId)?.sessionId ?? null;
          const sessionState = activeSessionId
            ? sessions[activeSessionId]?.state
            : undefined;
          const dotColor =
            sessionState === 'connected'
              ? 'bg-[var(--korsh-success)]'
              : sessionState === 'error'
                ? 'bg-[var(--korsh-danger)]'
                : 'bg-[var(--korsh-text-muted)]';

          return (
            <div
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              role="tab"
              aria-selected={isActive}
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  setActiveTab(tab.id);
                }
              }}
              className={`group flex h-7 max-w-[210px] cursor-pointer items-center gap-2 rounded px-2.5 text-xs transition-colors ${
                isActive
                  ? 'border border-[var(--korsh-border-strong)] bg-[var(--korsh-bg-elevated)] text-[var(--korsh-text-primary)]'
                  : 'border border-transparent text-[var(--korsh-text-secondary)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]'
              }`}
            >
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotColor}`} />
              <span className="truncate font-mono text-[11px]">{tab.title}</span>
              <button
                type="button"
                aria-label={`Close ${tab.title}`}
                onClick={(e) => {
                  e.stopPropagation();
                  void closeTab(tab.id);
                }}
                className="ml-auto rounded p-0.5 text-[var(--korsh-text-muted)] opacity-60 transition-opacity hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)] group-hover:opacity-100"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          onClick={() => setQuickConnectOpen(true)}
          title="Quick Connect SSH"
          aria-label="Quick Connect SSH"
          className="flex h-7 items-center gap-1 rounded px-2 text-xs text-[var(--korsh-text-secondary)] transition-colors hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="ml-2 flex shrink-0 items-center gap-1">
        {!isDashboardActive && (
          <>
            <button
              type="button"
              onClick={() => void splitActivePane('horizontal')}
              title="Duplicate Session Split Right"
              aria-label="Split Right"
              className="rounded p-1.5 text-[var(--korsh-text-secondary)] transition-colors hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
            >
              <Columns2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void splitActivePane('vertical')}
              title="Duplicate Session Split Down"
              aria-label="Split Down"
              className="rounded p-1.5 text-[var(--korsh-text-secondary)] transition-colors hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
            >
              <Rows2 className="h-3.5 w-3.5" />
            </button>
          </>
        )}
        <button
          type="button"
          onClick={() => setQuickConnectOpen(true)}
          className="ml-1 flex items-center gap-1.5 rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--korsh-text-primary)] transition-colors hover:border-[var(--korsh-border-strong)] hover:bg-[var(--korsh-bg-hover)]"
        >
          <Terminal className="h-3 w-3 text-[var(--korsh-accent)]" />
          <span>Quick Connect</span>
        </button>

        {topbarSlots.map((slot) => (
          <div key={slot.id}>
            {slot.render({
              activeSession,
              sessions: Object.values(sessions),
              openSidebarPanel: setActiveSidebarPanel,
              closeCommandPalette: () => setCommandPaletteOpen(false),
            })}
          </div>
        ))}
      </div>
    </header>
  );
}
