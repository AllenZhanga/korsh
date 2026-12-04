import { memo, useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import { RotateCw, X } from 'lucide-react';
import { korshBridge, sessionStreamHub } from '../bridge/korshBridge';
import { slotRegistry } from '../plugins/bootstrap';
import { useKorshStore } from '../store/useKorshStore';
import { getThemeById } from '../themes/builtins';

interface TerminalPaneProps {
  tabId: string;
  paneId: string;
  sessionId: string | null;
  focused: boolean;
  canClosePane: boolean;
}

export const TerminalPane = memo(function TerminalPane({
  tabId,
  paneId,
  sessionId,
  focused,
  canClosePane,
}: TerminalPaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<XTerm | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const lastSizeRef = useRef<{ cols: number; rows: number }>({ cols: 0, rows: 0 });

  const activeThemeId = useKorshStore((s) => s.activeThemeId);
  const session = useKorshStore((s) => (sessionId ? s.sessions[sessionId] ?? null : null));
  const effectiveRenderer = useKorshStore((s) =>
    s.rendererMode === 'auto' ? s.runtimeInfo.default_renderer : s.rendererMode,
  );
  const focusPane = useKorshStore((s) => s.focusPane);
  const reconnectPane = useKorshStore((s) => s.reconnectPane);
  const closeWorkspacePane = useKorshStore((s) => s.closeWorkspacePane);
  const setActiveSidebarPanel = useKorshStore((s) => s.setActiveSidebarPanel);
  const setCommandPaletteOpen = useKorshStore((s) => s.setCommandPaletteOpen);

  const [, setSlotTick] = useState(0);
  const [reconnecting, setReconnecting] = useState(false);

  useEffect(() => slotRegistry.subscribe(() => setSlotTick((n) => n + 1)), []);

  const toolbarSlots = slotRegistry.getBySlot('terminal.toolbar');

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const theme = getThemeById(useKorshStore.getState().activeThemeId);
    const term = new XTerm({
      cursorBlink: true,
      fontSize: 13,
      lineHeight: 1.32,
      fontFamily: '"JetBrains Mono", "SF Mono", "Fira Code", Menlo, Consolas, monospace',
      theme: theme.terminal,
      allowProposedApi: true,
      scrollback: 5000,
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.loadAddon(new WebLinksAddon());
    term.open(container);

    let webglAddon: WebglAddon | null = null;
    if (effectiveRenderer === 'webgl') {
      try {
        webglAddon = new WebglAddon();
        webglAddon.onContextLoss(() => {
          webglAddon?.dispose();
          webglAddon = null;
        });
        term.loadAddon(webglAddon);
      } catch {
        // Fall back cleanly to DOM renderer if WebGL context creation fails.
      }
    }

    const syncFit = () => {
      if (container.clientWidth === 0 || container.clientHeight === 0) return;
      try {
        fitAddon.fit();
        if (
          sessionId &&
          term.cols > 0 &&
          term.rows > 0 &&
          (lastSizeRef.current.cols !== term.cols || lastSizeRef.current.rows !== term.rows)
        ) {
          lastSizeRef.current = { cols: term.cols, rows: term.rows };
          void korshBridge.resizeSession(sessionId, term.cols, term.rows);
        }
      } catch {
        // Ignore transient layout fit errors.
      }
    };

    lastSizeRef.current = { cols: 0, rows: 0 };
    syncFit();

    terminalRef.current = term;
    fitAddonRef.current = fitAddon;

    const encoder = new TextEncoder();
    const inputDisposable = term.onData((data) => {
      if (sessionId) {
        void korshBridge.writeSession(sessionId, encoder.encode(data));
      }
    });

    const unsubscribeOutput = sessionId
      ? sessionStreamHub.subscribe(sessionId, (chunk) => {
          term.write(chunk);
        })
      : () => {};

    let rafId: number | null = null;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const observer = new ResizeObserver(() => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (debounceTimer !== null) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        rafId = requestAnimationFrame(() => {
          rafId = null;
          syncFit();
        });
      }, 40);
    });
    observer.observe(container);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (debounceTimer !== null) clearTimeout(debounceTimer);
      observer.disconnect();
      unsubscribeOutput();
      inputDisposable.dispose();
      webglAddon?.dispose();
      term.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
    };
  }, [sessionId, effectiveRenderer]);

  useEffect(() => {
    if (terminalRef.current) {
      terminalRef.current.options.theme = getThemeById(activeThemeId).terminal;
    }
  }, [activeThemeId]);

  useEffect(() => {
    if (focused) {
      requestAnimationFrame(() => {
        terminalRef.current?.focus();
      });
    }
  }, [focused]);

  const handleReconnect = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!sessionId || reconnecting) return;
    setReconnecting(true);
    try {
      await reconnectPane(tabId, paneId, sessionId);
    } finally {
      setReconnecting(false);
    }
  };

  return (
    <div
      onMouseDown={() => focusPane(tabId, paneId)}
      className={`relative flex h-full w-full flex-col overflow-hidden border ${
        focused
          ? 'border-[var(--korsh-border-strong)]'
          : 'border-[var(--korsh-border)]'
      } bg-[var(--korsh-bg-base)]`}
    >
      {/* Pane header */}
      <div className="flex h-7 shrink-0 items-center justify-between border-b border-[var(--korsh-border)] bg-[var(--korsh-bg-surface)] px-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              session?.state === 'connected'
                ? 'bg-[var(--korsh-success)]'
                : session?.state === 'error'
                  ? 'bg-[var(--korsh-danger)]'
                  : 'bg-[var(--korsh-text-muted)]'
            }`}
          />
          <span className="truncate font-mono text-[11px] text-[var(--korsh-text-primary)]">
            {session ? session.label : 'Unbound Pane'}
          </span>
          {session && (
            <span className="hidden truncate font-mono text-[10px] text-[var(--korsh-text-muted)] sm:inline">
              {session.username}@{session.host}:{session.port}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {session && (session.state === 'disconnected' || session.state === 'error') && (
            <button
              type="button"
              onClick={(e) => void handleReconnect(e)}
              disabled={reconnecting}
              className="flex items-center gap-1 rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-elevated)] px-2 py-0.5 text-[10px] font-medium text-[var(--korsh-accent)] transition-colors hover:bg-[var(--korsh-bg-hover)] disabled:opacity-50"
            >
              <RotateCw className={`h-2.5 w-2.5 ${reconnecting ? 'animate-spin' : ''}`} />
              <span>Reconnect</span>
            </button>
          )}
          {toolbarSlots.map((slot) => (
            <div key={slot.id}>
              {slot.render({
                activeSession: session,
                sessions: session ? [session] : [],
                openSidebarPanel: setActiveSidebarPanel,
                closeCommandPalette: () => setCommandPaletteOpen(false),
              })}
            </div>
          ))}
          {canClosePane && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void closeWorkspacePane(tabId, paneId);
              }}
              title="Close Pane"
              aria-label="Close Pane"
              className="rounded p-0.5 text-[var(--korsh-text-muted)] transition-colors hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* xterm.js surface */}
      <div ref={containerRef} className="min-h-0 flex-1 w-full overflow-hidden" />
    </div>
  );
});
