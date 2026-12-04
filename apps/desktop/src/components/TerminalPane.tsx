import { useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import { X } from 'lucide-react';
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

export function TerminalPane({
  tabId,
  paneId,
  sessionId,
  focused,
  canClosePane,
}: TerminalPaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<XTerm | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);

  const activeThemeId = useKorshStore((s) => s.activeThemeId);
  const sessions = useKorshStore((s) => s.sessions);
  const focusPane = useKorshStore((s) => s.focusPane);
  const closeWorkspacePane = useKorshStore((s) => s.closeWorkspacePane);
  const setActiveSidebarPanel = useKorshStore((s) => s.setActiveSidebarPanel);
  const setCommandPaletteOpen = useKorshStore((s) => s.setCommandPaletteOpen);

  const [, setSlotTick] = useState(0);
  useEffect(() => slotRegistry.subscribe(() => setSlotTick((n) => n + 1)), []);

  const session = sessionId ? sessions[sessionId] ?? null : null;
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
    try {
      webglAddon = new WebglAddon();
      webglAddon.onContextLoss(() => {
        webglAddon?.dispose();
        webglAddon = null;
      });
      term.loadAddon(webglAddon);
    } catch {
      // Fall back cleanly to default xterm renderer in software/headless WebViews.
    }

    try {
      fitAddon.fit();
    } catch {
      // Ignore initial layout fit errors if container has zero size during mount.
    }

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

    const observer = new ResizeObserver(() => {
      try {
        fitAddon.fit();
        if (sessionId && term.cols > 0 && term.rows > 0) {
          void korshBridge.resizeSession(sessionId, term.cols, term.rows);
        }
      } catch {
        // Ignore transient resize errors.
      }
    });
    observer.observe(container);

    if (sessionId && term.cols > 0 && term.rows > 0) {
      void korshBridge.resizeSession(sessionId, term.cols, term.rows);
    }

    return () => {
      observer.disconnect();
      unsubscribeOutput();
      inputDisposable.dispose();
      webglAddon?.dispose();
      term.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
    };
  }, [sessionId]);

  useEffect(() => {
    if (terminalRef.current) {
      terminalRef.current.options.theme = getThemeById(activeThemeId).terminal;
    }
  }, [activeThemeId]);

  useEffect(() => {
    if (focused) {
      terminalRef.current?.focus();
    }
  }, [focused]);

  return (
    <div
      onMouseDown={() => focusPane(tabId, paneId)}
      className={`relative flex h-full w-full flex-col overflow-hidden border transition-colors ${
        focused
          ? 'border-[var(--korsh-border-strong)]'
          : 'border-[var(--korsh-border)]'
      } bg-[var(--korsh-bg-base)]`}
    >
      {/* Subtle pane header / toolbar slot */}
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
          <span className="truncate font-mono text-[11px] text-[var(--korsh-text-secondary)]">
            {session ? session.label : 'Unbound Pane'}
          </span>
          {session && (
            <span className="rounded bg-[var(--korsh-bg-elevated)] px-1.5 py-0.5 font-mono text-[9px] uppercase text-[var(--korsh-text-muted)]">
              {session.transport}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {toolbarSlots.map((slot) => (
            <div key={slot.id}>
              {slot.render({
                activeSession: session,
                sessions: Object.values(sessions),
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

      {/* xterm.js WebGL / Canvas mount surface */}
      <div ref={containerRef} className="min-h-0 flex-1 w-full overflow-hidden" />
    </div>
  );
}
