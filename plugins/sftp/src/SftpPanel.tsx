import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowUp,
  Check,
  Download,
  Eye,
  EyeOff,
  FileCode,
  FileText,
  Folder,
  FolderPlus,
  Home,
  Pencil,
  RefreshCw,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { PluginApi, SessionSummary } from '@korsh/sdk';

interface SftpEntry {
  name: string;
  path: string;
  kind: 'dir' | 'file' | 'symlink' | string;
  size: number;
  permissions: string;
  mtime?: number | null;
}

interface SftpListResponse {
  path: string;
  entries: SftpEntry[];
  status?: string;
}

interface SftpReadTextResponse {
  path: string;
  content: string;
  size: number;
  truncated: boolean;
}

interface SftpTransferResponse {
  bytes_transferred: number;
}

interface SftpPanelProps {
  api: PluginApi;
  activeSession: SessionSummary | null;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function parentPathOf(p: string): string {
  if (!p || p === '/') return '/';
  const trimmed = p.endsWith('/') && p.length > 1 ? p.slice(0, -1) : p;
  const idx = trimmed.lastIndexOf('/');
  if (idx <= 0) return '/';
  return trimmed.slice(0, idx);
}

function joinPosix(dir: string, name: string): string {
  if (dir === '/') return `/${name}`;
  return dir.endsWith('/') ? `${dir}${name}` : `${dir}/${name}`;
}

function basenameOfLocalPath(localPath: string): string {
  const normalized = localPath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

export function SftpPanel({ api, activeSession }: SftpPanelProps) {
  const [currentPath, setCurrentPath] = useState('.');
  const [pathInput, setPathInput] = useState('.');
  const [entries, setEntries] = useState<SftpEntry[]>([]);
  const [showHidden, setShowHidden] = useState(false);
  const [loading, setLoading] = useState(false);
  const [transferMsg, setTransferMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [creatingDir, setCreatingDir] = useState(false);
  const [newDirName, setNewDirName] = useState('');
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);

  const [editorState, setEditorState] = useState<{
    path: string;
    name: string;
    content: string;
    truncated: boolean;
    saving: boolean;
  } | null>(null);

  const activeSessionId = activeSession?.id ?? null;
  const isConnected = activeSession?.state === 'connected';

  const loadDirectory = useCallback(
    async (targetPath: string) => {
      if (!activeSessionId || !isConnected) {
        setEntries([]);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const res = await api.dispatchBackendCommand<SftpListResponse>(
          'sftp.list_directory',
          {
            session_id: activeSessionId,
            path: targetPath,
          },
        );
        const resolved = res.path || targetPath;
        setCurrentPath(resolved);
        setPathInput(resolved);
        setEntries(res.entries ?? []);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [api, activeSessionId, isConnected],
  );

  useEffect(() => {
    setCreatingDir(false);
    setRenamingPath(null);
    setConfirmDeletePath(null);
    setTransferMsg(null);
    setError(null);
    if (activeSessionId && isConnected) {
      void loadDirectory('.');
    } else {
      setEntries([]);
    }
  }, [activeSessionId, isConnected, loadDirectory]);

  const visibleEntries = useMemo(() => {
    if (showHidden) return entries;
    return entries.filter((e) => !e.name.startsWith('.'));
  }, [entries, showHidden]);

  const handleUpload = async () => {
    if (!activeSessionId || !api.pickUploadFiles) return;
    setError(null);
    try {
      const files = await api.pickUploadFiles();
      if (!files || files.length === 0) return;

      for (const localPath of files) {
        const filename = basenameOfLocalPath(localPath);
        if (!filename) continue;
        const remotePath = joinPosix(currentPath, filename);
        setTransferMsg(`Uploading ${filename}...`);
        const res = await api.dispatchBackendCommand<SftpTransferResponse>(
          'sftp.upload_file',
          {
            session_id: activeSessionId,
            local_path: localPath,
            remote_path: remotePath,
          },
        );
        setTransferMsg(`Uploaded ${filename} (${formatSize(res.bytes_transferred)})`);
      }
      await loadDirectory(currentPath);
    } catch (err) {
      setTransferMsg(null);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDownload = async (entry: SftpEntry) => {
    if (!activeSessionId || !api.pickDownloadPath) return;
    setError(null);
    try {
      const localPath = await api.pickDownloadPath(entry.name);
      if (!localPath) return;
      setTransferMsg(`Downloading ${entry.name}...`);
      const res = await api.dispatchBackendCommand<SftpTransferResponse>(
        'sftp.download_file',
        {
          session_id: activeSessionId,
          remote_path: entry.path || joinPosix(currentPath, entry.name),
          local_path: localPath,
        },
      );
      setTransferMsg(`Downloaded ${entry.name} (${formatSize(res.bytes_transferred)})`);
    } catch (err) {
      setTransferMsg(null);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateDir = async (e: FormEvent) => {
    e.preventDefault();
    const name = newDirName.trim();
    if (!activeSessionId || !name) return;
    setError(null);
    try {
      await api.dispatchBackendCommand('sftp.mkdir', {
        session_id: activeSessionId,
        path: joinPosix(currentPath, name),
      });
      setCreatingDir(false);
      setNewDirName('');
      await loadDirectory(currentPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRenameSubmit = async (entry: SftpEntry) => {
    const nextName = renameValue.trim();
    if (!activeSessionId || !nextName || nextName === entry.name) {
      setRenamingPath(null);
      return;
    }
    setError(null);
    try {
      const oldPath = entry.path || joinPosix(currentPath, entry.name);
      const newPath = joinPosix(parentPathOf(oldPath), nextName);
      await api.dispatchBackendCommand('sftp.rename', {
        session_id: activeSessionId,
        old_path: oldPath,
        new_path: newPath,
      });
      setRenamingPath(null);
      await loadDirectory(currentPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async (entry: SftpEntry) => {
    if (!activeSessionId) return;
    setError(null);
    try {
      await api.dispatchBackendCommand('sftp.delete', {
        session_id: activeSessionId,
        path: entry.path || joinPosix(currentPath, entry.name),
        kind: entry.kind,
        recursive: true,
      });
      setConfirmDeletePath(null);
      setTransferMsg(`Deleted ${entry.name}`);
      await loadDirectory(currentPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenTextFile = async (entry: SftpEntry) => {
    if (!activeSessionId) return;
    setError(null);
    const targetPath = entry.path || joinPosix(currentPath, entry.name);
    try {
      const res = await api.dispatchBackendCommand<SftpReadTextResponse>(
        'sftp.read_text',
        {
          session_id: activeSessionId,
          path: targetPath,
        },
      );
      setEditorState({
        path: res.path,
        name: entry.name,
        content: res.content,
        truncated: res.truncated,
        saving: false,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveTextFile = async () => {
    if (!activeSessionId || !editorState) return;
    setEditorState({ ...editorState, saving: true });
    try {
      await api.dispatchBackendCommand('sftp.write_text', {
        session_id: activeSessionId,
        path: editorState.path,
        content: editorState.content,
      });
      setTransferMsg(`Saved ${editorState.name}`);
      setEditorState(null);
      await loadDirectory(currentPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setEditorState((prev) => (prev ? { ...prev, saving: false } : null));
    }
  };

  if (!activeSession) {
    return (
      <div className="flex flex-col gap-2 px-3 py-6 text-xs text-[var(--korsh-text-muted)]">
        <p className="font-medium text-[var(--korsh-text-secondary)]">
          No active SSH session
        </p>
        <p className="leading-relaxed">
          Connect to an SSH host to browse, upload, download, and manage remote files over SFTP.
        </p>
      </div>
    );
  }

  if (!isConnected) {
    return (
      <div className="flex flex-col gap-2 px-3 py-6 text-xs text-[var(--korsh-text-muted)]">
        <p className="font-medium text-[var(--korsh-text-secondary)]">
          Session disconnected
        </p>
        <p className="leading-relaxed">
          Reconnect the terminal session ({activeSession.label}) to resume SFTP file operations.
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* Session + toolbar */}
      <div className="flex items-center justify-between border-b border-[var(--korsh-border)] px-2.5 py-2">
        <div className="min-w-0">
          <div className="truncate text-[11px] font-medium text-[var(--korsh-text-primary)]">
            {activeSession.label}
          </div>
          <div className="truncate font-mono text-[10px] text-[var(--korsh-text-muted)]">
            {activeSession.username}@{activeSession.host}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => void loadDirectory(parentPathOf(currentPath))}
            title="Parent directory"
            className="rounded p-1 text-[var(--korsh-text-secondary)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void loadDirectory('.')}
            title="Home directory"
            className="rounded p-1 text-[var(--korsh-text-secondary)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
          >
            <Home className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowHidden((v) => !v)}
            title={showHidden ? 'Hide dotfiles' : 'Show dotfiles'}
            className="rounded p-1 text-[var(--korsh-text-secondary)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
          >
            {showHidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => {
              setCreatingDir((v) => !v);
              setNewDirName('');
            }}
            title="New folder"
            className="rounded p-1 text-[var(--korsh-text-secondary)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleUpload()}
            title="Upload file(s)"
            className="rounded p-1 text-[var(--korsh-accent)] hover:bg-[var(--korsh-bg-hover)]"
          >
            <Upload className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void loadDirectory(currentPath)}
            title="Refresh"
            className="rounded p-1 text-[var(--korsh-text-secondary)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Path input */}
      <div className="border-b border-[var(--korsh-border)] px-2 py-1.5">
        <input
          type="text"
          value={pathInput}
          onChange={(e) => setPathInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              void loadDirectory(pathInput.trim() || '.');
            }
          }}
          aria-label="Remote path"
          className="w-full rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2 py-1 font-mono text-[11px] text-[var(--korsh-text-primary)] outline-none focus:border-[var(--korsh-accent)]"
        />
      </div>

      {/* Inline New Folder row */}
      {creatingDir && (
        <form
          onSubmit={(e) => void handleCreateDir(e)}
          className="flex items-center gap-1 border-b border-[var(--korsh-border)] bg-[var(--korsh-bg-elevated)] px-2 py-1.5"
        >
          <input
            type="text"
            autoFocus
            value={newDirName}
            onChange={(e) => setNewDirName(e.target.value)}
            placeholder="New folder name..."
            className="min-w-0 flex-1 rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2 py-1 text-[11px] text-[var(--korsh-text-primary)] placeholder:text-[var(--korsh-text-muted)] outline-none focus:border-[var(--korsh-accent)]"
          />
          <button
            type="submit"
            title="Create"
            className="rounded bg-[var(--korsh-accent)] p-1 text-[var(--korsh-accent-foreground)]"
          >
            <Check className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => setCreatingDir(false)}
            title="Cancel"
            className="rounded p-1 text-[var(--korsh-text-muted)] hover:bg-[var(--korsh-bg-hover)]"
          >
            <X className="h-3 w-3" />
          </button>
        </form>
      )}

      {transferMsg && (
        <div className="flex items-center justify-between border-b border-[var(--korsh-border)] bg-[var(--korsh-bg-elevated)] px-2.5 py-1 text-[10px] text-[var(--korsh-success)]">
          <span className="truncate">{transferMsg}</span>
          <button
            type="button"
            onClick={() => setTransferMsg(null)}
            className="ml-1 text-[var(--korsh-text-muted)] hover:text-[var(--korsh-text-primary)]"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-start justify-between gap-1 border-b border-[var(--korsh-border)] bg-[var(--korsh-danger)]/10 px-2.5 py-1.5 text-[11px] text-[var(--korsh-danger)]">
          <span className="break-words">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="shrink-0 hover:opacity-80"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Directory entries */}
      <div className="flex-1 overflow-y-auto px-1.5 py-1.5">
        {visibleEntries.length === 0 && !loading ? (
          <div className="px-2 py-6 text-center text-[11px] text-[var(--korsh-text-muted)]">
            {entries.length > 0 ? 'Only hidden dotfiles in this directory.' : 'Directory is empty.'}
          </div>
        ) : (
          visibleEntries.map((entry) => {
            const isDir = entry.kind === 'dir';
            const entryPath = entry.path || joinPosix(currentPath, entry.name);
            const isRenaming = renamingPath === entryPath;
            const isConfirmDelete = confirmDeletePath === entryPath;

            if (isRenaming) {
              return (
                <div
                  key={entryPath}
                  className="mb-0.5 flex items-center gap-1 rounded border border-[var(--korsh-border-strong)] bg-[var(--korsh-bg-elevated)] px-1.5 py-1"
                >
                  <input
                    type="text"
                    autoFocus
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleRenameSubmit(entry);
                      if (e.key === 'Escape') setRenamingPath(null);
                    }}
                    className="min-w-0 flex-1 rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--korsh-text-primary)] outline-none focus:border-[var(--korsh-accent)]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleRenameSubmit(entry)}
                    className="rounded bg-[var(--korsh-accent)] p-1 text-[var(--korsh-accent-foreground)]"
                  >
                    <Check className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setRenamingPath(null)}
                    className="rounded p-1 text-[var(--korsh-text-muted)] hover:bg-[var(--korsh-bg-hover)]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            }

            if (isConfirmDelete) {
              return (
                <div
                  key={entryPath}
                  className="mb-0.5 flex items-center justify-between gap-1.5 rounded border border-[var(--korsh-danger)]/40 bg-[var(--korsh-danger)]/10 px-2 py-1.5 text-[11px]"
                >
                  <span className="truncate text-[var(--korsh-danger)]">
                    Delete {entry.name}?
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleDelete(entry)}
                      className="rounded bg-[var(--korsh-danger)] px-1.5 py-0.5 text-[10px] font-medium text-white"
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeletePath(null)}
                      className="rounded border border-[var(--korsh-border)] px-1.5 py-0.5 text-[10px] text-[var(--korsh-text-secondary)]"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={entryPath}
                title={`${entry.permissions} · ${isDir ? 'Directory' : formatSize(entry.size)}`}
                className="group mb-0.5 flex items-center justify-between rounded px-1.5 py-1 transition-colors hover:bg-[var(--korsh-bg-hover)]"
              >
                <button
                  type="button"
                  onClick={() => {
                    if (isDir) {
                      void loadDirectory(entryPath);
                    } else {
                      void handleOpenTextFile(entry);
                    }
                  }}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  {isDir ? (
                    <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--korsh-accent)]" />
                  ) : (
                    <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--korsh-text-muted)]" />
                  )}
                  <span className="truncate font-mono text-[11px] text-[var(--korsh-text-primary)]">
                    {entry.name}
                  </span>
                </button>

                <span className="ml-1.5 shrink-0 font-mono text-[10px] text-[var(--korsh-text-muted)] group-hover:hidden">
                  {isDir ? 'dir' : formatSize(entry.size)}
                </span>

                <div className="ml-1 hidden shrink-0 items-center gap-0.5 group-hover:flex">
                  {!isDir && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleOpenTextFile(entry)}
                        title="View / Edit text"
                        className="rounded p-1 text-[var(--korsh-text-muted)] hover:bg-[var(--korsh-bg-elevated)] hover:text-[var(--korsh-text-primary)]"
                      >
                        <FileCode className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDownload(entry)}
                        title="Download"
                        className="rounded p-1 text-[var(--korsh-text-muted)] hover:bg-[var(--korsh-bg-elevated)] hover:text-[var(--korsh-accent)]"
                      >
                        <Download className="h-3 w-3" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setRenamingPath(entryPath);
                      setRenameValue(entry.name);
                      setConfirmDeletePath(null);
                    }}
                    title="Rename"
                    className="rounded p-1 text-[var(--korsh-text-muted)] hover:bg-[var(--korsh-bg-elevated)] hover:text-[var(--korsh-text-primary)]"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDeletePath(entryPath);
                      setRenamingPath(null);
                    }}
                    title="Delete"
                    className="rounded p-1 text-[var(--korsh-text-muted)] hover:bg-[var(--korsh-bg-elevated)] hover:text-[var(--korsh-danger)]"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Quick Text View/Edit Modal */}
      {editorState && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
          onMouseDown={() => setEditorState(null)}
        >
          <div
            onMouseDown={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={`Edit ${editorState.name}`}
            className="flex h-[78vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-[var(--korsh-border-strong)] bg-[var(--korsh-bg-surface)] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--korsh-border)] px-4 py-2.5">
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-[var(--korsh-text-primary)]">
                  {editorState.name}
                </div>
                <div className="truncate font-mono text-[10px] text-[var(--korsh-text-muted)]">
                  {editorState.path}
                  {editorState.truncated ? ' (truncated at 256 KB — read only)' : ''}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {!editorState.truncated && (
                  <button
                    type="button"
                    disabled={editorState.saving}
                    onClick={() => void handleSaveTextFile()}
                    className="flex items-center gap-1 rounded bg-[var(--korsh-accent)] px-3 py-1 text-xs font-medium text-[var(--korsh-accent-foreground)] hover:opacity-90 disabled:opacity-50"
                  >
                    <Save className="h-3 w-3" />
                    <span>{editorState.saving ? 'Saving...' : 'Save'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setEditorState(null)}
                  className="rounded p-1 text-[var(--korsh-text-muted)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <textarea
              value={editorState.content}
              readOnly={editorState.truncated}
              onChange={(e) =>
                setEditorState((prev) =>
                  prev ? { ...prev, content: e.target.value } : null,
                )
              }
              spellCheck={false}
              className="min-h-0 flex-1 resize-none bg-[var(--korsh-bg-base)] p-3 font-mono text-xs leading-relaxed text-[var(--korsh-text-primary)] outline-none"
            />
          </div>
        </div>
      )}
    </div>
  );
}
