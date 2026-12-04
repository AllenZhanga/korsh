import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Columns2,
  Download,
  Pencil,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  Trash2,
  Zap,
} from 'lucide-react';
import type { SavedHost } from '@korsh/sdk';
import { useKorshStore } from '../store/useKorshStore';

export function HostsPanel() {
  const savedHosts = useKorshStore((s) => s.savedHosts);
  const sshConfigHosts = useKorshStore((s) => s.sshConfigHosts);
  const sessions = useKorshStore((s) => s.sessions);
  const sessionTargets = useKorshStore((s) => s.sessionTargets);
  const activeTabId = useKorshStore((s) => s.activeTabId);
  const refreshHosts = useKorshStore((s) => s.refreshHosts);
  const connectSavedHost = useKorshStore((s) => s.connectSavedHost);
  const connectSshConfigHost = useKorshStore((s) => s.connectSshConfigHost);
  const importSshConfigHost = useKorshStore((s) => s.importSshConfigHost);
  const deleteHost = useKorshStore((s) => s.deleteHost);
  const openNewHostEditor = useKorshStore((s) => s.openNewHostEditor);
  const openEditHostEditor = useKorshStore((s) => s.openEditHostEditor);
  const setQuickConnectOpen = useKorshStore((s) => s.setQuickConnectOpen);

  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const activeHostIds = useMemo(() => {
    const ids = new Set<string>();
    for (const [sid, target] of Object.entries(sessionTargets)) {
      if (target.kind === 'saved' && sessions[sid]?.state === 'connected') {
        ids.add(target.hostId);
      }
    }
    return ids;
  }, [sessions, sessionTargets]);

  const filteredSaved = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return savedHosts;
    return savedHosts.filter(
      (h) =>
        h.name.toLowerCase().includes(q) ||
        h.host.toLowerCase().includes(q) ||
        h.username.toLowerCase().includes(q) ||
        (h.group ?? '').toLowerCase().includes(q) ||
        h.tags.some((t) => t.toLowerCase().includes(q)),
    );
  }, [savedHosts, query]);

  const groupedSections = useMemo(() => {
    const pinned = filteredSaved.filter((h) => h.pinned);
    const map = new Map<string, SavedHost[]>();
    for (const h of filteredSaved) {
      if (h.pinned) continue;
      const groupName = h.group ?? 'Ungrouped';
      const list = map.get(groupName) ?? [];
      list.push(h);
      map.set(groupName, list);
    }
    const sections: Array<{ key: string; title: string; items: SavedHost[]; isPinned?: boolean }> =
      [];
    if (pinned.length > 0) {
      sections.push({ key: '__pinned__', title: 'Pinned', items: pinned, isPinned: true });
    }
    const sortedGroups = Array.from(map.keys()).sort((a, b) => {
      if (a === 'Ungrouped') return 1;
      if (b === 'Ungrouped') return -1;
      return a.localeCompare(b);
    });
    for (const g of sortedGroups) {
      sections.push({ key: g, title: g, items: map.get(g) ?? [] });
    }
    return sections;
  }, [filteredSaved]);

  const filteredSshConfig = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sshConfigHosts;
    return sshConfigHosts.filter(
      (h) =>
        h.alias.toLowerCase().includes(q) ||
        h.hostname.toLowerCase().includes(q) ||
        (h.user ?? '').toLowerCase().includes(q),
    );
  }, [sshConfigHosts, query]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshHosts();
    } finally {
      setRefreshing(false);
    }
  };

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="flex h-full flex-col">
      {/* Search + Refresh */}
      <div className="flex items-center gap-1.5 border-b border-[var(--korsh-border)] px-2.5 py-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--korsh-text-muted)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search hosts..."
            aria-label="Filter hosts"
            className="w-full rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] py-1 pl-7 pr-2 text-xs text-[var(--korsh-text-primary)] placeholder:text-[var(--korsh-text-muted)] outline-none focus:border-[var(--korsh-accent)]"
          />
        </div>
        <button
          type="button"
          onClick={() => void handleRefresh()}
          title="Refresh hosts & ~/.ssh/config"
          className="rounded p-1.5 text-[var(--korsh-text-secondary)] transition-colors hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Primary actions */}
      <div className="grid grid-cols-2 gap-1.5 border-b border-[var(--korsh-border)] p-2">
        <button
          type="button"
          onClick={openNewHostEditor}
          className="flex items-center justify-center gap-1.5 rounded bg-[var(--korsh-accent)] px-2 py-1.5 text-[11px] font-medium text-[var(--korsh-accent-foreground)] transition-opacity hover:opacity-90"
        >
          <Plus className="h-3 w-3" />
          <span>New Host</span>
        </button>
        <button
          type="button"
          onClick={() => setQuickConnectOpen(true)}
          className="flex items-center justify-center gap-1.5 rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-elevated)] px-2 py-1.5 text-[11px] font-medium text-[var(--korsh-text-primary)] transition-colors hover:border-[var(--korsh-border-strong)] hover:bg-[var(--korsh-bg-hover)]"
        >
          <Zap className="h-3 w-3 text-[var(--korsh-accent)]" />
          <span>Quick SSH</span>
        </button>
      </div>

      {/* Host tree */}
      <div className="flex-1 overflow-y-auto p-1.5">
        {groupedSections.length === 0 && filteredSshConfig.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-[var(--korsh-text-muted)]">
            {savedHosts.length === 0
              ? 'Click "+ New Host" or "Quick SSH" to add your first SSH server.'
              : 'No hosts match your filter.'}
          </div>
        ) : (
          <>
            {groupedSections.map((section) => {
              const collapsed = Boolean(collapsedGroups[section.key]);
              return (
                <div key={section.key} className="mb-2">
                  <button
                    type="button"
                    onClick={() => toggleGroup(section.key)}
                    className="flex w-full items-center justify-between rounded px-1.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--korsh-text-muted)] hover:text-[var(--korsh-text-secondary)]"
                  >
                    <span className="flex items-center gap-1">
                      {collapsed ? (
                        <ChevronRight className="h-3 w-3" />
                      ) : (
                        <ChevronDown className="h-3 w-3" />
                      )}
                      {section.isPinned && <Pin className="h-2.5 w-2.5 text-[var(--korsh-accent)]" />}
                      <span>{section.title}</span>
                    </span>
                    <span>{section.items.length}</span>
                  </button>

                  {!collapsed &&
                    section.items.map((host) => {
                      const isOnline = activeHostIds.has(host.id);
                      return (
                        <div
                          key={host.id}
                          onDoubleClick={() => void connectSavedHost(host).catch(() => {})}
                          className="group mb-0.5 flex items-center justify-between rounded border border-transparent px-2 py-1.5 transition-colors hover:border-[var(--korsh-border)] hover:bg-[var(--korsh-bg-elevated)]"
                        >
                          <button
                            type="button"
                            onClick={() => void connectSavedHost(host).catch(() => {})}
                            className="flex min-w-0 flex-1 items-start gap-2 text-left"
                          >
                            <span
                              className="mt-1 h-2 w-2 shrink-0 rounded-full"
                              style={{
                                backgroundColor: isOnline
                                  ? 'var(--korsh-success)'
                                  : host.color ?? 'var(--korsh-text-muted)',
                              }}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-medium text-[var(--korsh-text-primary)]">
                                {host.name}
                              </div>
                              <div className="truncate font-mono text-[10px] text-[var(--korsh-text-muted)]">
                                {host.username}@{host.host}:{host.port}
                              </div>
                            </div>
                          </button>

                          <div className="ml-1 flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                            {activeTabId && (
                              <button
                                type="button"
                                onClick={() =>
                                  void connectSavedHost(host, {
                                    splitDirection: 'horizontal',
                                  }).catch(() => {})
                                }
                                title="Open in Split Right"
                                className="rounded p-1 text-[var(--korsh-text-muted)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
                              >
                                <Columns2 className="h-3 w-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEditHostEditor(host)}
                              title="Edit Host"
                              className="rounded p-1 text-[var(--korsh-text-muted)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void deleteHost(host.id)}
                              title="Delete Host"
                              className="rounded p-1 text-[var(--korsh-text-muted)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-danger)]"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                </div>
              );
            })}

            {filteredSshConfig.length > 0 && (
              <div className="mt-2 border-t border-[var(--korsh-border)] pt-2">
                <button
                  type="button"
                  onClick={() => toggleGroup('__ssh_config__')}
                  className="flex w-full items-center justify-between rounded px-1.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--korsh-text-muted)] hover:text-[var(--korsh-text-secondary)]"
                >
                  <span className="flex items-center gap-1">
                    {collapsedGroups['__ssh_config__'] ? (
                      <ChevronRight className="h-3 w-3" />
                    ) : (
                      <ChevronDown className="h-3 w-3" />
                    )}
                    <span>~/.ssh/config</span>
                  </span>
                  <span>{filteredSshConfig.length}</span>
                </button>

                {!collapsedGroups['__ssh_config__'] &&
                  filteredSshConfig.map((entry) => (
                    <div
                      key={entry.alias}
                      className="group mb-0.5 flex items-center justify-between rounded border border-transparent px-2 py-1.5 hover:border-[var(--korsh-border)] hover:bg-[var(--korsh-bg-elevated)]"
                    >
                      <button
                        type="button"
                        onClick={() => void connectSshConfigHost(entry).catch(() => {})}
                        className="flex min-w-0 flex-1 items-start gap-2 text-left"
                      >
                        <Server className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--korsh-text-muted)] group-hover:text-[var(--korsh-accent)]" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-medium text-[var(--korsh-text-primary)]">
                            {entry.alias}
                          </div>
                          <div className="truncate font-mono text-[10px] text-[var(--korsh-text-muted)]">
                            {entry.user ? `${entry.user}@` : ''}
                            {entry.hostname}:{entry.port}
                          </div>
                        </div>
                      </button>

                      <div className="ml-1 flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                        <button
                          type="button"
                          onClick={() => void importSshConfigHost(entry.alias)}
                          title="Import to Host Manager"
                          className="rounded p-1 text-[var(--korsh-text-muted)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
                        >
                          <Download className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void connectSshConfigHost(entry).catch(() => {})}
                          title="Connect"
                          className="rounded p-1 text-[var(--korsh-text-muted)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-accent)]"
                        >
                          <Play className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
