import { useEffect, useState } from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { slotRegistry } from '../plugins/bootstrap';
import { useKorshStore } from '../store/useKorshStore';

export function Sidebar() {
  const activePanelId = useKorshStore((s) => s.activeSidebarPanelId);
  const collapsed = useKorshStore((s) => s.sidebarCollapsed);
  const sessions = useKorshStore((s) => s.sessions);
  const activeSession = useKorshStore((s) => s.getActiveSession());
  const setActiveSidebarPanel = useKorshStore((s) => s.setActiveSidebarPanel);
  const toggleSidebar = useKorshStore((s) => s.toggleSidebar);
  const setCommandPaletteOpen = useKorshStore((s) => s.setCommandPaletteOpen);

  const [, setTick] = useState(0);
  useEffect(() => slotRegistry.subscribe(() => setTick((n) => n + 1)), []);

  const panels = slotRegistry.getBySlot('sidebar.panel');
  const activePanel = panels.find((p) => p.id === activePanelId) ?? panels[0];

  return (
    <aside className="flex h-full shrink-0 border-r border-[var(--korsh-border)] bg-[var(--korsh-bg-surface)]">
      {/* Activity Rail */}
      <div className="flex w-11 flex-col items-center justify-between border-r border-[var(--korsh-border)] py-2">
        <div className="flex flex-col items-center gap-1.5">
          {panels.map((panel) => {
            const isActive = !collapsed && activePanel?.id === panel.id;
            return (
              <button
                key={panel.id}
                type="button"
                onClick={() => setActiveSidebarPanel(panel.id)}
                title={panel.label}
                aria-label={panel.label}
                className={`flex h-8 w-8 items-center justify-center rounded transition-colors ${
                  isActive
                    ? 'border border-[var(--korsh-border-strong)] bg-[var(--korsh-bg-elevated)] text-[var(--korsh-accent)]'
                    : 'text-[var(--korsh-text-muted)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]'
                }`}
              >
                {panel.icon}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={toggleSidebar}
          title={collapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
          aria-label="Toggle Sidebar"
          className="flex h-8 w-8 items-center justify-center rounded text-[var(--korsh-text-muted)] transition-colors hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
        >
          {collapsed ? (
            <PanelLeftOpen className="h-4 w-4" />
          ) : (
            <PanelLeftClose className="h-4 w-4" />
          )}
        </button>
      </div>

      {/* Active Slot Drawer */}
      {!collapsed && activePanel && (
        <div className="flex h-full w-64 flex-col bg-[var(--korsh-bg-surface)]">
          <div className="flex h-8 shrink-0 items-center justify-between border-b border-[var(--korsh-border)] px-3">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--korsh-text-secondary)]">
              {activePanel.label}
            </span>
            <span className="font-mono text-[10px] text-[var(--korsh-text-muted)]">
              {activePanel.pluginId}
            </span>
          </div>
          <div className="min-h-0 flex-1 overflow-hidden">
            {activePanel.render({
              activeSession,
              sessions: Object.values(sessions),
              openSidebarPanel: setActiveSidebarPanel,
              closeCommandPalette: () => setCommandPaletteOpen(false),
            })}
          </div>
        </div>
      )}
    </aside>
  );
}
