import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { commandRegistry } from '../plugins/bootstrap';
import { useKorshStore } from '../store/useKorshStore';

export function CommandPalette() {
  const open = useKorshStore((s) => s.commandPaletteOpen);
  const savedHosts = useKorshStore((s) => s.savedHosts);
  const setOpen = useKorshStore((s) => s.setCommandPaletteOpen);
  const connectSavedHost = useKorshStore((s) => s.connectSavedHost);

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [, setTick] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => commandRegistry.subscribe(() => setTick((n) => n + 1)), []);

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!useKorshStore.getState().commandPaletteOpen);
      } else if (e.key === 'Escape' && useKorshStore.getState().commandPaletteOpen) {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [setOpen]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const items = useMemo(() => {
    const base = commandRegistry.search(query);
    const q = query.trim().toLowerCase();
    const hostCmds = savedHosts
      .filter((h) => {
        if (!q) return true;
        return (
          h.name.toLowerCase().includes(q) ||
          h.host.toLowerCase().includes(q) ||
          h.username.toLowerCase().includes(q) ||
          (h.group ?? '').toLowerCase().includes(q)
        );
      })
      .map((h) => ({
        id: `host.connect.${h.id}`,
        title: `Connect: ${h.name} (${h.username}@${h.host}:${h.port})`,
        category: h.group ?? 'Host',
        shortcut: undefined,
        run: () => connectSavedHost(h).catch(() => {}),
      }));
    return [...hostCmds, ...base];
  }, [query, savedHosts, connectSavedHost]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!open) return null;

  const executeSelected = async (index: number) => {
    const cmd = items[index];
    if (!cmd) return;
    setOpen(false);
    await cmd.run();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 pt-20"
      onMouseDown={() => setOpen(false)}
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Command Palette"
        className="w-full max-w-lg overflow-hidden rounded-lg border border-[var(--korsh-border-strong)] bg-[var(--korsh-bg-surface)] shadow-2xl"
      >
        <div className="flex items-center gap-2 border-b border-[var(--korsh-border)] px-3 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-[var(--korsh-text-muted)]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIndex((i) => (items.length ? (i + 1) % items.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIndex((i) =>
                  items.length ? (i - 1 + items.length) % items.length : 0,
                );
              } else if (e.key === 'Enter') {
                e.preventDefault();
                void executeSelected(selectedIndex);
              }
            }}
            placeholder="Type a command or search plugins..."
            className="w-full bg-transparent text-xs text-[var(--korsh-text-primary)] placeholder:text-[var(--korsh-text-muted)] outline-none"
          />
          <kbd className="rounded border border-[var(--korsh-border)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--korsh-text-muted)]">
            ESC
          </kbd>
        </div>

        <div className="max-h-72 overflow-y-auto p-1.5">
          {items.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-[var(--korsh-text-muted)]">
              No matching commands found.
            </div>
          ) : (
            items.map((cmd, index) => {
              const isSelected = index === selectedIndex;
              return (
                <button
                  key={cmd.id}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(index)}
                  onClick={() => void executeSelected(index)}
                  className={`flex w-full items-center justify-between rounded px-2.5 py-2 text-left text-xs transition-colors ${
                    isSelected
                      ? 'bg-[var(--korsh-bg-elevated)] text-[var(--korsh-text-primary)]'
                      : 'text-[var(--korsh-text-secondary)] hover:bg-[var(--korsh-bg-hover)]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="rounded bg-[var(--korsh-bg-base)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--korsh-accent)]">
                      {cmd.category}
                    </span>
                    <span className="truncate">{cmd.title}</span>
                  </div>
                  {cmd.shortcut && (
                    <kbd className="ml-3 shrink-0 rounded border border-[var(--korsh-border)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--korsh-text-muted)]">
                      {cmd.shortcut}
                    </kbd>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
