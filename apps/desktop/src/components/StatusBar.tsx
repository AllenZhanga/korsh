import { useEffect, useState } from 'react';
import { Command, Cpu, Palette } from 'lucide-react';
import { korshBridge } from '../bridge/korshBridge';
import { slotRegistry } from '../plugins/bootstrap';
import { useKorshStore } from '../store/useKorshStore';
import { getThemeById } from '../themes/builtins';

export function StatusBar() {
  const activeThemeId = useKorshStore((s) => s.activeThemeId);
  const sessions = useKorshStore((s) => s.sessions);
  const statusMessage = useKorshStore((s) => s.statusMessage);
  const statusLevel = useKorshStore((s) => s.statusLevel);
  const rendererMode = useKorshStore((s) => s.rendererMode);
  const runtimeInfo = useKorshStore((s) => s.runtimeInfo);
  const activeSession = useKorshStore((s) => s.getActiveSession());
  const cycleTheme = useKorshStore((s) => s.cycleTheme);
  const cycleRendererMode = useKorshStore((s) => s.cycleRendererMode);
  const setActiveSidebarPanel = useKorshStore((s) => s.setActiveSidebarPanel);
  const setCommandPaletteOpen = useKorshStore((s) => s.setCommandPaletteOpen);

  const [, setTick] = useState(0);
  useEffect(() => slotRegistry.subscribe(() => setTick((n) => n + 1)), []);

  const leftSlots = slotRegistry.getBySlot('statusbar.left');
  const rightSlots = slotRegistry.getBySlot('statusbar.right');
  const currentTheme = getThemeById(activeThemeId);
  const effectiveRenderer =
    rendererMode === 'auto' ? runtimeInfo.default_renderer : rendererMode;

  const ctx = {
    activeSession,
    sessions: Object.values(sessions),
    openSidebarPanel: setActiveSidebarPanel,
    closeCommandPalette: () => setCommandPaletteOpen(false),
  };

  return (
    <footer className="flex h-7 shrink-0 select-none items-center justify-between border-t border-[var(--korsh-border)] bg-[var(--korsh-bg-surface)] px-2.5 text-[11px] text-[var(--korsh-text-secondary)]">
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex items-center gap-1.5">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              activeSession?.state === 'connected'
                ? 'bg-[var(--korsh-success)]'
                : activeSession?.state === 'error'
                  ? 'bg-[var(--korsh-danger)]'
                  : 'bg-[var(--korsh-text-muted)]'
            }`}
          />
          <span className="font-mono text-[10px] text-[var(--korsh-text-muted)]">
            {korshBridge.isTauri() ? 'korsh-core' : 'browser-preview'}
          </span>
        </span>

        {leftSlots.map((slot) => (
          <div key={slot.id}>{slot.render(ctx)}</div>
        ))}

        {statusMessage && (
          <span
            className={`hidden truncate text-[11px] md:inline ${
              statusLevel === 'error'
                ? 'text-[var(--korsh-danger)]'
                : 'text-[var(--korsh-text-secondary)]'
            }`}
          >
            {statusMessage}
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {rightSlots.map((slot) => (
          <div key={slot.id}>{slot.render(ctx)}</div>
        ))}

        <button
          type="button"
          onClick={cycleRendererMode}
          title={`Terminal Renderer: ${rendererMode.toUpperCase()} (Active: ${effectiveRenderer.toUpperCase()})`}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] text-[var(--korsh-text-secondary)] transition-colors hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
        >
          <Cpu className="h-3 w-3 text-[var(--korsh-accent)]" />
          <span>
            {rendererMode === 'auto'
              ? `Auto(${effectiveRenderer.toUpperCase()})`
              : rendererMode.toUpperCase()}
          </span>
        </button>

        <button
          type="button"
          onClick={cycleTheme}
          title="Cycle Korsh Theme"
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[var(--korsh-text-secondary)] transition-colors hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
        >
          <Palette className="h-3 w-3 text-[var(--korsh-accent)]" />
          <span>{currentTheme.name}</span>
        </button>

        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          className="flex items-center gap-1 rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--korsh-text-secondary)] transition-colors hover:border-[var(--korsh-border-strong)] hover:text-[var(--korsh-text-primary)]"
        >
          <Command className="h-2.5 w-2.5" />
          <span className="font-mono">Ctrl/Cmd+K</span>
        </button>
      </div>
    </footer>
  );
}
