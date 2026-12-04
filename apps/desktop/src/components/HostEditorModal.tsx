import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { KeyRound, Lock, Pin, Server, ShieldCheck, X } from 'lucide-react';
import type { SavedAuthKind } from '@korsh/sdk';
import { useKorshStore } from '../store/useKorshStore';
import { AuthSegmentedControl } from './AuthSegmentedControl';

const HOST_COLORS = [
  { label: 'None', value: null },
  { label: 'Sky', value: '#38bdf8' },
  { label: 'Emerald', value: '#34d399' },
  { label: 'Amber', value: '#fbbf24' },
  { label: 'Rose', value: '#fb7185' },
  { label: 'Violet', value: '#a78bfa' },
  { label: 'Teal', value: '#2dd4bf' },
];

export function HostEditorModal() {
  const open = useKorshStore((s) => s.hostEditorOpen);
  const editingHost = useKorshStore((s) => s.editingHost);
  const savedHosts = useKorshStore((s) => s.savedHosts);
  const discoveredKeys = useKorshStore((s) => s.discoveredKeys);
  const closeHostEditor = useKorshStore((s) => s.closeHostEditor);
  const saveHost = useKorshStore((s) => s.saveHost);

  const [name, setName] = useState('');
  const [group, setGroup] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('22');
  const [username, setUsername] = useState('root');
  const [authKind, setAuthKind] = useState<SavedAuthKind>('auto');
  const [identityFile, setIdentityFile] = useState('~/.ssh/id_ed25519');
  const [secret, setSecret] = useState('');
  const [clearSecret, setClearSecret] = useState(false);
  const [proxyJump, setProxyJump] = useState('');
  const [tagsRaw, setTagsRaw] = useState('');
  const [color, setColor] = useState<string | null>(null);
  const [pinned, setPinned] = useState(false);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSecret('');
    setClearSecret(false);

    if (editingHost) {
      setName(editingHost.name);
      setGroup(editingHost.group ?? '');
      setHost(editingHost.host);
      setPort(String(editingHost.port));
      setUsername(editingHost.username);
      setAuthKind(editingHost.auth_kind);
      setIdentityFile(editingHost.identity_file ?? discoveredKeys[0] ?? '~/.ssh/id_ed25519');
      setProxyJump(editingHost.proxy_jump ?? '');
      setTagsRaw(editingHost.tags.join(', '));
      setColor(editingHost.color ?? null);
      setPinned(editingHost.pinned);
      setNotes(editingHost.notes ?? '');
    } else {
      setName('');
      setGroup('');
      setHost('');
      setPort('22');
      setUsername('root');
      setAuthKind('auto');
      setIdentityFile(discoveredKeys[0] ?? '~/.ssh/id_ed25519');
      setProxyJump('');
      setTagsRaw('');
      setColor('#38bdf8');
      setPinned(false);
      setNotes('');
    }
  }, [open, editingHost, discoveredKeys]);

  const existingGroups = useMemo(() => {
    const set = new Set<string>();
    for (const h of savedHosts) {
      if (h.group) set.add(h.group);
    }
    return Array.from(set).sort();
  }, [savedHosts]);

  const jumpCandidates = useMemo(
    () => savedHosts.filter((h) => h.id !== editingHost?.id).slice(0, 6),
    [savedHosts, editingHost?.id],
  );

  if (!open) return null;

  const submit = async (andConnect: boolean) => {
    const parsedPort = Number(port.trim());
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      setError('Port must be a number between 1 and 65535.');
      return;
    }
    if (!host.trim()) {
      setError('Host / IP is required.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const effectiveName = name.trim() || `${username.trim() || 'root'}@${host.trim()}`;
      const tags = tagsRaw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      await saveHost(
        {
          id: editingHost?.id ?? null,
          name: effectiveName,
          group: group.trim() || null,
          tags,
          color,
          pinned,
          host: host.trim(),
          port: parsedPort,
          username: username.trim() || 'root',
          auth_kind: authKind,
          identity_file: authKind === 'private_key' ? identityFile.trim() || null : null,
          proxy_jump: proxyJump.trim() || null,
          notes: notes.trim() || null,
          secret: secret.length > 0 ? secret : null,
          clear_secret: clearSecret,
        },
        andConnect,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(false);
  };

  const showKeyringHint =
    editingHost?.has_saved_secret && !clearSecret && (authKind === 'password' || authKind === 'private_key');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onMouseDown={closeHostEditor}
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={editingHost ? 'Edit SSH Host' : 'New SSH Host'}
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-lg border border-[var(--korsh-border-strong)] bg-[var(--korsh-bg-surface)] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--korsh-border)] px-4 py-3">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-[var(--korsh-accent)]" />
            <h3 className="text-xs font-semibold text-[var(--korsh-text-primary)]">
              {editingHost ? `Edit Host · ${editingHost.name}` : 'New SSH Host'}
            </h3>
          </div>
          <button
            type="button"
            onClick={closeHostEditor}
            className="rounded p-1 text-[var(--korsh-text-muted)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <form onSubmit={handleFormSubmit} className="flex flex-col gap-3 overflow-y-auto p-4">
          {/* Name & Group */}
          <div className="grid grid-cols-2 gap-2.5">
            <label className="flex flex-col gap-1 text-[11px] text-[var(--korsh-text-secondary)]">
              <span>Display Name</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Prod API 01"
                className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2.5 py-1.5 text-xs text-[var(--korsh-text-primary)] placeholder:text-[var(--korsh-text-muted)] outline-none focus:border-[var(--korsh-accent)]"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-[var(--korsh-text-secondary)]">
              <span>Group / Folder</span>
              <input
                type="text"
                value={group}
                onChange={(e) => setGroup(e.target.value)}
                placeholder="e.g. Production"
                className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2.5 py-1.5 text-xs text-[var(--korsh-text-primary)] placeholder:text-[var(--korsh-text-muted)] outline-none focus:border-[var(--korsh-accent)]"
              />
            </label>
          </div>

          {existingGroups.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[10px] text-[var(--korsh-text-muted)]">Groups:</span>
              {existingGroups.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGroup(g)}
                  className={`rounded px-1.5 py-0.5 text-[10px] transition-colors ${
                    group === g
                      ? 'bg-[var(--korsh-accent)] text-[var(--korsh-accent-foreground)]'
                      : 'border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] text-[var(--korsh-text-secondary)] hover:bg-[var(--korsh-bg-hover)]'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
          )}

          {/* Host / Port / Username */}
          <div className="grid grid-cols-6 gap-2.5">
            <label className="col-span-3 flex flex-col gap-1 text-[11px] text-[var(--korsh-text-secondary)]">
              <span>Host / IP *</span>
              <input
                type="text"
                required
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder="192.168.1.10"
                className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2.5 py-1.5 font-mono text-xs text-[var(--korsh-text-primary)] placeholder:text-[var(--korsh-text-muted)] outline-none focus:border-[var(--korsh-accent)]"
              />
            </label>
            <label className="col-span-1 flex flex-col gap-1 text-[11px] text-[var(--korsh-text-secondary)]">
              <span>Port</span>
              <input
                type="text"
                inputMode="numeric"
                value={port}
                onChange={(e) => setPort(e.target.value.replace(/[^0-9]/g, ''))}
                className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2.5 py-1.5 font-mono text-xs text-[var(--korsh-text-primary)] outline-none focus:border-[var(--korsh-accent)]"
              />
            </label>
            <label className="col-span-2 flex flex-col gap-1 text-[11px] text-[var(--korsh-text-secondary)]">
              <span>Username *</span>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2.5 py-1.5 font-mono text-xs text-[var(--korsh-text-primary)] outline-none focus:border-[var(--korsh-accent)]"
              />
            </label>
          </div>

          {/* Auth Method */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] text-[var(--korsh-text-secondary)]">Authentication</span>
            <AuthSegmentedControl value={authKind} onChange={setAuthKind} />
          </div>

          {authKind === 'private_key' && (
            <div className="flex flex-col gap-2">
              <label className="flex flex-col gap-1 text-[11px] text-[var(--korsh-text-secondary)]">
                <span>Identity File</span>
                <input
                  type="text"
                  value={identityFile}
                  onChange={(e) => setIdentityFile(e.target.value)}
                  placeholder="~/.ssh/id_ed25519"
                  className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2.5 py-1.5 font-mono text-xs text-[var(--korsh-text-primary)] outline-none focus:border-[var(--korsh-accent)]"
                />
              </label>
              {discoveredKeys.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <KeyRound className="h-3 w-3 text-[var(--korsh-text-muted)]" />
                  {discoveredKeys.map((keyPath) => (
                    <button
                      key={keyPath}
                      type="button"
                      onClick={() => setIdentityFile(keyPath)}
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                        identityFile === keyPath
                          ? 'bg-[var(--korsh-accent)] text-[var(--korsh-accent-foreground)]'
                          : 'border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] text-[var(--korsh-text-secondary)] hover:bg-[var(--korsh-bg-hover)]'
                      }`}
                    >
                      {keyPath.replace('~/.ssh/', '')}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {(authKind === 'password' || authKind === 'private_key') && (
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between text-[11px] text-[var(--korsh-text-secondary)]">
                <span>
                  {authKind === 'password' ? 'Password (Encrypted)' : 'Key Passphrase (Optional)'}
                </span>
                {showKeyringHint && (
                  <span className="flex items-center gap-1 text-[10px] text-[var(--korsh-success)]">
                    <ShieldCheck className="h-3 w-3" />
                    <span>Saved (Encrypted)</span>
                    <button
                      type="button"
                      onClick={() => {
                        setClearSecret(true);
                        setSecret('');
                      }}
                      className="ml-1 text-[var(--korsh-danger)] underline"
                    >
                      Clear
                    </button>
                  </span>
                )}
              </div>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--korsh-text-muted)]" />
                <input
                  type="password"
                  value={secret}
                  onChange={(e) => {
                    setSecret(e.target.value);
                    if (e.target.value.length > 0) setClearSecret(false);
                  }}
                  placeholder={
                    showKeyringHint
                      ? '•••••••• (leave blank to keep saved secret)'
                      : authKind === 'password'
                        ? 'Enter SSH password'
                        : 'Leave empty if key has no passphrase'
                  }
                  className="w-full rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] py-1.5 pl-8 pr-2.5 font-mono text-xs text-[var(--korsh-text-primary)] placeholder:text-[var(--korsh-text-muted)] outline-none focus:border-[var(--korsh-accent)]"
                />
              </div>
            </div>
          )}

          {/* ProxyJump */}
          <div className="flex flex-col gap-1">
            <label className="flex flex-col gap-1 text-[11px] text-[var(--korsh-text-secondary)]">
              <span>ProxyJump (Optional, e.g. ops@bastion:2222)</span>
              <input
                type="text"
                value={proxyJump}
                onChange={(e) => setProxyJump(e.target.value)}
                placeholder="None"
                className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2.5 py-1.5 font-mono text-xs text-[var(--korsh-text-primary)] placeholder:text-[var(--korsh-text-muted)] outline-none focus:border-[var(--korsh-accent)]"
              />
            </label>
            {jumpCandidates.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[10px] text-[var(--korsh-text-muted)]">Jump via:</span>
                {jumpCandidates.map((cand) => {
                  const spec = `${cand.username}@${cand.host}:${cand.port}`;
                  return (
                    <button
                      key={cand.id}
                      type="button"
                      onClick={() => setProxyJump(spec)}
                      className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-1.5 py-0.5 text-[10px] text-[var(--korsh-text-secondary)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
                    >
                      {cand.name}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Tags, Color, Pin */}
          <div className="grid grid-cols-2 gap-2.5">
            <label className="flex flex-col gap-1 text-[11px] text-[var(--korsh-text-secondary)]">
              <span>Tags (comma separated)</span>
              <input
                type="text"
                value={tagsRaw}
                onChange={(e) => setTagsRaw(e.target.value)}
                placeholder="k8s, gpu, eu-west"
                className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2.5 py-1.5 text-xs text-[var(--korsh-text-primary)] placeholder:text-[var(--korsh-text-muted)] outline-none focus:border-[var(--korsh-accent)]"
              />
            </label>
            <div className="flex flex-col justify-between gap-1 text-[11px] text-[var(--korsh-text-secondary)]">
              <span>Accent & Pin</span>
              <div className="flex h-[30px] items-center justify-between rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2">
                <div className="flex items-center gap-1.5">
                  {HOST_COLORS.map((item) => {
                    const selected = color === item.value;
                    return (
                      <button
                        key={item.label}
                        type="button"
                        title={item.label}
                        onClick={() => setColor(item.value)}
                        className={`h-3.5 w-3.5 rounded-full border transition-transform ${
                          selected
                            ? 'scale-110 border-[var(--korsh-text-primary)]'
                            : 'border-[var(--korsh-border-strong)] opacity-75 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: item.value ?? 'transparent' }}
                      />
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => setPinned((p) => !p)}
                  title="Pin Host"
                  className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] ${
                    pinned
                      ? 'bg-[var(--korsh-accent)]/20 text-[var(--korsh-accent)]'
                      : 'text-[var(--korsh-text-muted)] hover:text-[var(--korsh-text-primary)]'
                  }`}
                >
                  <Pin className="h-3 w-3" />
                  <span>Pin</span>
                </button>
              </div>
            </div>
          </div>

          <label className="flex flex-col gap-1 text-[11px] text-[var(--korsh-text-secondary)]">
            <span>Notes</span>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional notes..."
              className="resize-none rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2.5 py-1.5 text-xs text-[var(--korsh-text-primary)] placeholder:text-[var(--korsh-text-muted)] outline-none focus:border-[var(--korsh-accent)]"
            />
          </label>

          {error && (
            <div className="rounded border border-[var(--korsh-danger)]/40 bg-[var(--korsh-danger)]/10 px-2.5 py-1.5 text-[11px] text-[var(--korsh-danger)]">
              {error}
            </div>
          )}

          <div className="mt-1 flex items-center justify-end gap-2 border-t border-[var(--korsh-border)] pt-3">
            <button
              type="button"
              onClick={closeHostEditor}
              className="rounded border border-[var(--korsh-border)] px-3 py-1.5 text-xs text-[var(--korsh-text-secondary)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded border border-[var(--korsh-border-strong)] bg-[var(--korsh-bg-elevated)] px-3.5 py-1.5 text-xs font-medium text-[var(--korsh-text-primary)] hover:bg-[var(--korsh-bg-hover)] disabled:opacity-50"
            >
              Save
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void submit(true)}
              className="rounded bg-[var(--korsh-accent)] px-4 py-1.5 text-xs font-medium text-[var(--korsh-accent-foreground)] hover:opacity-90 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save & Connect'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
