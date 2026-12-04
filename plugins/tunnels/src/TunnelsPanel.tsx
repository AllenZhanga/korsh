import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowLeftRight, Plus } from 'lucide-react';
import type { PluginApi, SessionSummary } from '@korsh/sdk';

interface TunnelDescriptor {
  id: string;
  name: string;
  kind: 'local' | 'remote' | 'dynamic';
  bind_addr: string;
  target_addr: string;
  session_id: string | null;
  active: boolean;
}

interface TunnelsPanelProps {
  api: PluginApi;
  activeSession: SessionSummary | null;
  onTunnelCountChange?: (count: number) => void;
}

export function TunnelsPanel({
  api,
  activeSession,
  onTunnelCountChange,
}: TunnelsPanelProps) {
  const [tunnels, setTunnels] = useState<TunnelDescriptor[]>([]);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'local' | 'remote' | 'dynamic'>('local');
  const [bindAddr, setBindAddr] = useState('127.0.0.1:18080');
  const [targetAddr, setTargetAddr] = useState('127.0.0.1:8080');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await api.dispatchBackendCommand<{ tunnels: TunnelDescriptor[] }>(
        'tunnels.list',
        {},
      );
      const list = res.tunnels ?? [];
      setTunnels(list);
      onTunnelCountChange?.(list.filter((t) => t.active).length);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [api, onTunnelCountChange]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!bindAddr.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.dispatchBackendCommand<{ tunnels: TunnelDescriptor[] }>(
        'tunnels.create',
        {
          name: name.trim() || `${kind.toUpperCase()} Forward`,
          kind,
          bind_addr: bindAddr.trim(),
          target_addr: targetAddr.trim(),
          session_id: activeSession?.id ?? null,
        },
      );
      const list = res.tunnels ?? [];
      setTunnels(list);
      onTunnelCountChange?.(list.filter((t) => t.active).length);
      setName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <form
        onSubmit={(e) => void handleCreate(e)}
        className="flex flex-col gap-2 border-b border-[var(--korsh-border)] p-3"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--korsh-text-muted)]">
            Add Tunnel
          </span>
          <div className="flex items-center gap-0.5 rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] p-0.5">
            {(
              [
                ['local', '-L'],
                ['remote', '-R'],
                ['dynamic', '-D'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setKind(val)}
                className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                  kind === val
                    ? 'bg-[var(--korsh-accent)] text-[var(--korsh-accent-foreground)]'
                    : 'text-[var(--korsh-text-secondary)] hover:text-[var(--korsh-text-primary)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Rule label (e.g. Staging API)"
          className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2 py-1 text-xs text-[var(--korsh-text-primary)] placeholder:text-[var(--korsh-text-muted)] outline-none focus:border-[var(--korsh-accent)]"
        />

        <div className="grid grid-cols-1 gap-1.5">
          <input
            type="text"
            value={bindAddr}
            onChange={(e) => setBindAddr(e.target.value)}
            placeholder="Bind 127.0.0.1:18080"
            className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2 py-1 font-mono text-[11px] text-[var(--korsh-text-primary)] outline-none focus:border-[var(--korsh-accent)]"
          />
          {kind !== 'dynamic' && (
            <input
              type="text"
              value={targetAddr}
              onChange={(e) => setTargetAddr(e.target.value)}
              placeholder="Target 10.0.0.5:8080"
              className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2 py-1 font-mono text-[11px] text-[var(--korsh-text-primary)] outline-none focus:border-[var(--korsh-accent)]"
            />
          )}
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="flex items-center justify-center gap-1.5 rounded bg-[var(--korsh-accent)] px-2.5 py-1.5 text-xs font-medium text-[var(--korsh-accent-foreground)] transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{submitting ? 'Creating...' : 'Create Rule'}</span>
        </button>
      </form>

      {error && (
        <div className="border-b border-[var(--korsh-border)] px-3 py-2 text-[11px] text-[var(--korsh-danger)]">
          {error}
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-2">
        {tunnels.map((tunnel) => (
          <div
            key={tunnel.id}
            className="mb-1.5 rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-elevated)] p-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-xs font-medium text-[var(--korsh-text-primary)]">
                {tunnel.name}
              </span>
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  tunnel.active
                    ? 'bg-[var(--korsh-success)]'
                    : 'bg-[var(--korsh-text-muted)]'
                }`}
                title={tunnel.active ? 'Active' : 'Idle'}
              />
            </div>
            <div className="mt-1 flex items-center gap-1 font-mono text-[10px] text-[var(--korsh-text-secondary)]">
              <span className="uppercase text-[var(--korsh-accent)]">{tunnel.kind}</span>
              <span className="truncate">{tunnel.bind_addr}</span>
              {tunnel.kind !== 'dynamic' && (
                <>
                  <ArrowLeftRight className="h-2.5 w-2.5 shrink-0 text-[var(--korsh-text-muted)]" />
                  <span className="truncate">{tunnel.target_addr}</span>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
