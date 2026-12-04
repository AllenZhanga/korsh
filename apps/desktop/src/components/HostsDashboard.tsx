import { useMemo, useState } from 'react';
import {
  Download,
  FolderOpen,
  KeyRound,
  Lock,
  Pencil,
  Pin,
  Play,
  Plus,
  Search,
  Server,
  Shield,
  Terminal,
  Trash2,
  Zap,
} from 'lucide-react';
import type { SavedHost } from '@korsh/sdk';
import { useKorshStore } from '../store/useKorshStore';
import { KorshLogo } from './KorshLogo';

function formatAuthLabel(kind: SavedHost['auth_kind']): string {
  switch (kind) {
    case 'private_key':
      return 'Key';
    case 'password':
      return 'Password';
    case 'agent':
      return 'Agent';
    default:
      return 'Auto';
  }
}

function formatRelativeTime(epochSecs: number | null): string {
  if (!epochSecs) return 'Never connected';
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - epochSecs);
  if (diff < 60) return 'Just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export function HostsDashboard() {
  const savedHosts = useKorshStore((s) => s.savedHosts);
  const sshConfigHosts = useKorshStore((s) => s.sshConfigHosts);
  const sessions = useKorshStore((s) => s.sessions);
  const sessionTargets = useKorshStore((s) => s.sessionTargets);
  const openNewHostEditor = useKorshStore((s) => s.openNewHostEditor);
  const openEditHostEditor = useKorshStore((s) => s.openEditHostEditor);
  const setQuickConnectOpen = useKorshStore((s) => s.setQuickConnectOpen);
  const connectSavedHost = useKorshStore((s) => s.connectSavedHost);
  const connectSshConfigHost = useKorshStore((s) => s.connectSshConfigHost);
  const importSshConfigHost = useKorshStore((s) => s.importSshConfigHost);
  const togglePinHost = useKorshStore((s) => s.togglePinHost);
  const deleteHost = useKorshStore((s) => s.deleteHost);

  const [query, setQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<string>('__all__');
  const [connectingId, setConnectingId] = useState<string | null>(null);

  const activeHostIds = useMemo(() => {
    const ids = new Set<string>();
    for (const [sid, target] of Object.entries(sessionTargets)) {
      if (target.kind === 'saved' && sessions[sid]?.state === 'connected') {
        ids.add(target.hostId);
      }
    }
    return ids;
  }, [sessions, sessionTargets]);

  const groups = useMemo(() => {
    const set = new Set<string>();
    for (const h of savedHosts) {
      if (h.group) set.add(h.group);
    }
    return Array.from(set).sort();
  }, [savedHosts]);

  const filteredSavedHosts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return savedHosts.filter((h) => {
      if (activeFilter === '__pinned__' && !h.pinned) return false;
      if (
        activeFilter !== '__all__' &&
        activeFilter !== '__pinned__' &&
        activeFilter !== '__ssh_config__' &&
        h.group !== activeFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        h.name.toLowerCase().includes(q) ||
        h.host.toLowerCase().includes(q) ||
        h.username.toLowerCase().includes(q) ||
        (h.group ?? '').toLowerCase().includes(q) ||
        h.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [savedHosts, query, activeFilter]);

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

  const handleConnectSaved = async (host: SavedHost) => {
    setConnectingId(host.id);
    try {
      await connectSavedHost(host);
    } catch {
      // Status bar already displays error.
    } finally {
      setConnectingId(null);
    }
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-[var(--korsh-bg-base)]">
      {/* Header */}
      <div className="border-b border-[var(--korsh-border)] bg-[var(--korsh-bg-surface)] px-6 py-4">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <KorshLogo className="h-8 w-8 shrink-0" />
            <div>
              <h1 className="text-sm font-semibold tracking-tight text-[var(--korsh-text-primary)]">
                SSH Connections
              </h1>
              <p className="mt-0.5 text-xs text-[var(--korsh-text-secondary)]">
                {savedHosts.length} saved {savedHosts.length === 1 ? 'host' : 'hosts'} ·{' '}
                {sshConfigHosts.length} in ~/.ssh/config
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--korsh-text-muted)]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search hosts, IPs, tags..."
                className="w-56 rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] py-1.5 pl-8 pr-2.5 text-xs text-[var(--korsh-text-primary)] placeholder:text-[var(--korsh-text-muted)] outline-none focus:border-[var(--korsh-accent)]"
              />
            </div>

            <button
              type="button"
              onClick={() => setQuickConnectOpen(true)}
              className="flex items-center gap-1.5 rounded border border-[var(--korsh-border-strong)] bg-[var(--korsh-bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--korsh-text-primary)] hover:bg-[var(--korsh-bg-hover)]"
            >
              <Zap className="h-3.5 w-3.5 text-[var(--korsh-accent)]" />
              <span>Quick Connect</span>
            </button>

            <button
              type="button"
              onClick={openNewHostEditor}
              className="flex items-center gap-1.5 rounded bg-[var(--korsh-accent)] px-3 py-1.5 text-xs font-medium text-[var(--korsh-accent-foreground)] hover:opacity-90"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Host</span>
            </button>
          </div>
        </div>

        {/* Filter pills */}
        <div className="mx-auto mt-3 flex max-w-5xl flex-wrap items-center gap-1.5">
          {[
            { id: '__all__', label: `All (${savedHosts.length})` },
            {
              id: '__pinned__',
              label: `Pinned (${savedHosts.filter((h) => h.pinned).length})`,
            },
            ...groups.map((g) => ({
              id: g,
              label: g,
            })),
            ...(sshConfigHosts.length > 0
              ? [{ id: '__ssh_config__', label: `~/.ssh/config (${sshConfigHosts.length})` }]
              : []),
          ].map((pill) => {
            const active = activeFilter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => setActiveFilter(pill.id)}
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                  active
                    ? 'bg-[var(--korsh-accent)] text-[var(--korsh-accent-foreground)]'
                    : 'border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] text-[var(--korsh-text-secondary)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]'
                }`}
              >
                {pill.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main grid */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-5xl">
          {activeFilter !== '__ssh_config__' && (
            <>
              {filteredSavedHosts.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[var(--korsh-border-strong)] bg-[var(--korsh-bg-surface)] px-6 py-12 text-center">
                  <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-[var(--korsh-border-strong)] bg-[var(--korsh-bg-elevated)] text-[var(--korsh-accent)]">
                    <Server className="h-5 w-5" />
                  </div>
                  <h2 className="mt-3 text-sm font-semibold text-[var(--korsh-text-primary)]">
                    {savedHosts.length === 0
                      ? 'No Saved SSH Hosts Yet'
                      : 'No Matching Hosts Found'}
                  </h2>
                  <p className="mt-1 max-w-md text-xs leading-relaxed text-[var(--korsh-text-secondary)]">
                    {savedHosts.length === 0
                      ? 'Add your servers with groups, tags, ProxyJump, and encrypted password storage, or connect directly with Quick Connect.'
                      : 'Try clearing your search query or switching group filters.'}
                  </p>
                  {savedHosts.length === 0 && (
                    <div className="mt-4 flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={openNewHostEditor}
                        className="flex items-center gap-1.5 rounded bg-[var(--korsh-accent)] px-3.5 py-1.5 text-xs font-medium text-[var(--korsh-accent-foreground)] hover:opacity-90"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>Add SSH Host</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setQuickConnectOpen(true)}
                        className="flex items-center gap-1.5 rounded border border-[var(--korsh-border-strong)] bg-[var(--korsh-bg-elevated)] px-3.5 py-1.5 text-xs font-medium text-[var(--korsh-text-primary)] hover:bg-[var(--korsh-bg-hover)]"
                      >
                        <Terminal className="h-3.5 w-3.5 text-[var(--korsh-accent)]" />
                        <span>Quick Connect</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredSavedHosts.map((host) => {
                    const isOnline = activeHostIds.has(host.id);
                    const isConnecting = connectingId === host.id;
                    return (
                      <div
                        key={host.id}
                        onDoubleClick={() => void handleConnectSaved(host)}
                        className="group relative flex flex-col justify-between rounded-lg border border-[var(--korsh-border)] bg-[var(--korsh-bg-surface)] p-3.5 transition-colors hover:border-[var(--korsh-border-strong)] hover:bg-[var(--korsh-bg-elevated)]"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <span
                                className="h-2.5 w-2.5 shrink-0 rounded-full"
                                style={{
                                  backgroundColor:
                                    host.color ??
                                    (isOnline ? 'var(--korsh-success)' : 'var(--korsh-accent)'),
                                }}
                              />
                              <span className="truncate text-xs font-semibold text-[var(--korsh-text-primary)]">
                                {host.name}
                              </span>
                            </div>

                            <div className="flex shrink-0 items-center gap-0.5">
                              <button
                                type="button"
                                onClick={() => void togglePinHost(host)}
                                title={host.pinned ? 'Unpin' : 'Pin'}
                                className={`rounded p-1 transition-colors ${
                                  host.pinned
                                    ? 'text-[var(--korsh-accent)]'
                                    : 'text-[var(--korsh-text-muted)] opacity-0 hover:bg-[var(--korsh-bg-hover)] group-hover:opacity-100'
                                }`}
                              >
                                <Pin className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditHostEditor(host)}
                                title="Edit Host"
                                className="rounded p-1 text-[var(--korsh-text-muted)] opacity-0 transition-colors hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)] group-hover:opacity-100"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void deleteHost(host.id)}
                                title="Delete Host"
                                className="rounded p-1 text-[var(--korsh-text-muted)] opacity-0 transition-colors hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-danger)] group-hover:opacity-100"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </div>

                          <div className="mt-1.5 truncate font-mono text-[11px] text-[var(--korsh-text-secondary)]">
                            {host.username}@{host.host}:{host.port}
                          </div>

                          {host.proxy_jump && (
                            <div className="mt-1 truncate font-mono text-[10px] text-[var(--korsh-text-muted)]">
                              via {host.proxy_jump}
                            </div>
                          )}

                          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                            {host.group && (
                              <span className="inline-flex items-center gap-1 rounded bg-[var(--korsh-bg-base)] px-1.5 py-0.5 text-[10px] text-[var(--korsh-text-secondary)]">
                                <FolderOpen className="h-2.5 w-2.5" />
                                {host.group}
                              </span>
                            )}
                            <span className="inline-flex items-center gap-1 rounded bg-[var(--korsh-bg-base)] px-1.5 py-0.5 text-[10px] text-[var(--korsh-text-muted)]">
                              {host.auth_kind === 'private_key' ? (
                                <KeyRound className="h-2.5 w-2.5" />
                              ) : host.auth_kind === 'password' ? (
                                <Lock className="h-2.5 w-2.5" />
                              ) : (
                                <Shield className="h-2.5 w-2.5" />
                              )}
                              {formatAuthLabel(host.auth_kind)}
                            </span>
                            {host.tags.slice(0, 3).map((tag) => (
                              <span
                                key={tag}
                                className="rounded border border-[var(--korsh-border)] px-1.5 py-0.5 text-[10px] text-[var(--korsh-text-muted)]"
                              >
                                #{tag}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="mt-3 flex items-center justify-between border-t border-[var(--korsh-border)] pt-2.5">
                          <span className="text-[10px] text-[var(--korsh-text-muted)]">
                            {isOnline ? (
                              <span className="font-medium text-[var(--korsh-success)]">
                                Active session
                              </span>
                            ) : (
                              formatRelativeTime(host.last_connected_at)
                            )}
                          </span>

                          <button
                            type="button"
                            disabled={isConnecting}
                            onClick={() => void handleConnectSaved(host)}
                            className="flex items-center gap-1 rounded bg-[var(--korsh-accent)] px-2.5 py-1 text-[11px] font-medium text-[var(--korsh-accent-foreground)] hover:opacity-90 disabled:opacity-50"
                          >
                            <Play className="h-2.5 w-2.5" />
                            <span>{isConnecting ? 'Connecting...' : 'Connect'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* ~/.ssh/config discovered hosts */}
          {(activeFilter === '__all__' || activeFilter === '__ssh_config__') &&
            filteredSshConfig.length > 0 && (
              <div className="mt-7">
                <div className="mb-2.5 flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--korsh-text-secondary)]">
                    Discovered from ~/.ssh/config
                  </h2>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredSshConfig.map((entry) => (
                    <div
                      key={entry.alias}
                      className="flex items-center justify-between rounded-md border border-[var(--korsh-border)] bg-[var(--korsh-bg-surface)] px-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-xs font-medium text-[var(--korsh-text-primary)]">
                          {entry.alias}
                        </div>
                        <div className="truncate font-mono text-[10px] text-[var(--korsh-text-muted)]">
                          {entry.user ? `${entry.user}@` : ''}
                          {entry.hostname}:{entry.port}
                        </div>
                      </div>
                      <div className="ml-2 flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void importSshConfigHost(entry.alias)}
                          title="Import to Host Manager"
                          className="rounded border border-[var(--korsh-border)] p-1.5 text-[var(--korsh-text-secondary)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
                        >
                          <Download className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void connectSshConfigHost(entry)}
                          title="Connect"
                          className="rounded bg-[var(--korsh-bg-elevated)] px-2 py-1 text-[11px] font-medium text-[var(--korsh-accent)] hover:bg-[var(--korsh-bg-hover)]"
                        >
                          Connect
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
        </div>
      </div>
    </div>
  );
}
