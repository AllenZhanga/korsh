import { useCallback, useEffect, useState } from 'react';
import { FileText, Folder, RefreshCw } from 'lucide-react';
import type { PluginApi, SessionSummary } from '@korsh/sdk';

interface SftpEntry {
  name: string;
  kind: 'dir' | 'file' | string;
  size: number;
  permissions: string;
}

interface SftpListResponse {
  path: string;
  entries: SftpEntry[];
  status?: string;
}

interface SftpPanelProps {
  api: PluginApi;
  activeSession: SessionSummary | null;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function SftpPanel({ api, activeSession }: SftpPanelProps) {
  const [path, setPath] = useState('/home/korsh');
  const [entries, setEntries] = useState<SftpEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDirectory = useCallback(
    async (targetPath: string) => {
      if (!activeSession) {
        setEntries([]);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const res = await api.dispatchBackendCommand<SftpListResponse>(
          'sftp.list_directory',
          {
            session_id: activeSession.id,
            path: targetPath,
          },
        );
        setEntries(res.entries ?? []);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [api, activeSession],
  );

  useEffect(() => {
    void loadDirectory(path);
  }, [loadDirectory, path]);

  if (!activeSession) {
    return (
      <div className="flex flex-col gap-2 px-3 py-6 text-xs text-[var(--korsh-text-muted)]">
        <p className="font-medium text-[var(--korsh-text-secondary)]">
          No active session selected
        </p>
        <p className="leading-relaxed">
          Connect to an SSH host or launch the demo loopback terminal to inspect remote directories via SFTP.
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-[var(--korsh-border)] px-3 py-2">
        <div className="min-w-0">
          <div className="truncate text-[11px] font-medium text-[var(--korsh-text-primary)]">
            {activeSession.label}
          </div>
          <div className="truncate font-mono text-[10px] text-[var(--korsh-text-muted)]">
            {path}
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadDirectory(path)}
          title="Refresh directory"
          className="rounded p-1 text-[var(--korsh-text-secondary)] transition-colors hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="flex items-center gap-1 border-b border-[var(--korsh-border)] px-2 py-1.5">
        <input
          type="text"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              void loadDirectory(path);
            }
          }}
          aria-label="Remote path"
          className="w-full rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2 py-1 font-mono text-[11px] text-[var(--korsh-text-primary)] outline-none focus:border-[var(--korsh-accent)]"
        />
      </div>

      {error && (
        <div className="border-b border-[var(--korsh-border)] px-3 py-2 text-[11px] text-[var(--korsh-danger)]">
          {error}
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-1.5 py-1.5">
        {entries.map((entry) => {
          const isDir = entry.kind === 'dir';
          return (
            <button
              key={entry.name}
              type="button"
              onClick={() => {
                if (isDir) {
                  const next = path.endsWith('/')
                    ? `${path}${entry.name}`
                    : `${path}/${entry.name}`;
                  setPath(next);
                }
              }}
              className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs transition-colors hover:bg-[var(--korsh-bg-hover)]"
            >
              <span className="flex min-w-0 items-center gap-2">
                {isDir ? (
                  <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--korsh-accent)]" />
                ) : (
                  <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--korsh-text-muted)]" />
                )}
                <span className="truncate font-mono text-[11px] text-[var(--korsh-text-primary)]">
                  {entry.name}
                </span>
              </span>
              <span className="ml-2 shrink-0 font-mono text-[10px] text-[var(--korsh-text-muted)]">
                {isDir ? 'dir' : formatSize(entry.size)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
