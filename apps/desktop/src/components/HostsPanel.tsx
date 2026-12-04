import { useMemo, useState } from 'react';
import { Play, Plus, RefreshCw, Search, Server, Terminal } from 'lucide-react';
import { useKorshStore } from '../store/useKorshStore';

export function HostsPanel() {
  const hosts = useKorshStore((s) => s.hosts);
  const refreshHosts = useKorshStore((s) => s.refreshHosts);
  const connectHostEntry = useKorshStore((s) => s.connectHostEntry);
  const openDemoTab = useKorshStore((s) => s.openDemoTab);
  const setQuickConnectOpen = useKorshStore((s) => s.setQuickConnectOpen);

  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return hosts;
    return hosts.filter(
      (h) =>
        h.alias.toLowerCase().includes(q) ||
        h.hostname.toLowerCase().includes(q) ||
        (h.user ?? '').toLowerCase().includes(q),
    );
  }, [hosts, query]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshHosts();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1.5 border-b border-[var(--korsh-border)] px-2.5 py-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--korsh-text-muted)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter ~/.ssh/config..."
            aria-label="Filter hosts"
            className="w-full rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] py-1 pl-7 pr-2 text-xs text-[var(--korsh-text-primary)] placeholder:text-[var(--korsh-text-muted)] outline-none focus:border-[var(--korsh-accent)]"
          />
        </div>
        <button
          type="button"
          onClick={() => void handleRefresh()}
          title="Reload ~/.ssh/config"
          className="rounded p-1.5 text-[var(--korsh-text-secondary)] transition-colors hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="grid grid-cols-2 gap-1.5 border-b border-[var(--korsh-border)] p-2">
        <button
          type="button"
          onClick={() => void openDemoTab()}
          className="flex items-center justify-center gap-1.5 rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-elevated)] px-2 py-1.5 text-[11px] font-medium text-[var(--korsh-text-primary)] transition-colors hover:border-[var(--korsh-border-strong)] hover:bg-[var(--korsh-bg-hover)]"
        >
          <Terminal className="h-3 w-3 text-[var(--korsh-accent)]" />
          <span>Demo PTY</span>
        </button>
        <button
          type="button"
          onClick={() => setQuickConnectOpen(true)}
          className="flex items-center justify-center gap-1.5 rounded bg-[var(--korsh-accent)] px-2 py-1.5 text-[11px] font-medium text-[var(--korsh-accent-foreground)] transition-opacity hover:opacity-90"
        >
          <Plus className="h-3 w-3" />
          <span>Quick SSH</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-1.5">
        {filtered.length === 0 ? (
          <div className="px-2 py-6 text-center text-xs text-[var(--korsh-text-muted)]">
            {hosts.length === 0
              ? 'No concrete hosts found in ~/.ssh/config.'
              : 'No hosts match your filter.'}
          </div>
        ) : (
          filtered.map((host) => (
            <button
              key={host.alias}
              type="button"
              onClick={() => void connectHostEntry(host)}
              className="group mb-1 flex w-full items-start justify-between rounded border border-transparent px-2.5 py-2 text-left transition-colors hover:border-[var(--korsh-border)] hover:bg-[var(--korsh-bg-elevated)]"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <Server className="h-3.5 w-3.5 shrink-0 text-[var(--korsh-text-muted)] group-hover:text-[var(--korsh-accent)]" />
                  <span className="truncate text-xs font-medium text-[var(--korsh-text-primary)]">
                    {host.alias}
                  </span>
                </div>
                <div className="mt-0.5 truncate pl-5 font-mono text-[10px] text-[var(--korsh-text-secondary)]">
                  {host.user ? `${host.user}@` : ''}
                  {host.hostname}:{host.port}
                </div>
                {host.proxy_jump && (
                  <div className="mt-0.5 truncate pl-5 font-mono text-[10px] text-[var(--korsh-text-muted)]">
                    via {host.proxy_jump}
                  </div>
                )}
              </div>
              <Play className="mt-0.5 h-3 w-3 shrink-0 text-[var(--korsh-text-muted)] opacity-0 transition-opacity group-hover:text-[var(--korsh-accent)] group-hover:opacity-100" />
            </button>
          ))
        )}
      </div>
    </div>
  );
}
