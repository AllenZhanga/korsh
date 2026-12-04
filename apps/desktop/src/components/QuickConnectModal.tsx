import { useState, type FormEvent } from 'react';
import { KeyRound, Terminal, X } from 'lucide-react';
import type { AuthMethod, SavedAuthKind, SessionConfig } from '@korsh/sdk';
import { useKorshStore } from '../store/useKorshStore';
import { AuthSegmentedControl } from './AuthSegmentedControl';

export function QuickConnectModal() {
  const open = useKorshStore((s) => s.quickConnectOpen);
  const discoveredKeys = useKorshStore((s) => s.discoveredKeys);
  const setOpen = useKorshStore((s) => s.setQuickConnectOpen);
  const openSshTab = useKorshStore((s) => s.openSshTab);
  const saveHost = useKorshStore((s) => s.saveHost);

  const [host, setHost] = useState('127.0.0.1');
  const [port, setPort] = useState('22');
  const [username, setUsername] = useState('root');
  const [authKind, setAuthKind] = useState<SavedAuthKind>('auto');
  const [password, setPassword] = useState('');
  const [keyPath, setKeyPath] = useState('~/.ssh/id_ed25519');
  const [passphrase, setPassphrase] = useState('');
  const [proxyJump, setProxyJump] = useState('');
  const [saveAsHost, setSaveAsHost] = useState(true);
  const [hostName, setHostName] = useState('');
  const [group, setGroup] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const parsedPort = Number(port.trim()) || 22;
    if (parsedPort < 1 || parsedPort > 65535) {
      setError('Port must be between 1 and 65535.');
      return;
    }

    setConnecting(true);
    setError(null);

    try {
      if (saveAsHost) {
        const saved = await saveHost(
          {
            name: hostName.trim() || `${username.trim() || 'root'}@${host.trim()}`,
            group: group.trim() || null,
            host: host.trim(),
            port: parsedPort,
            username: username.trim() || 'root',
            auth_kind: authKind,
            identity_file: authKind === 'private_key' ? keyPath.trim() : null,
            proxy_jump: proxyJump.trim() || null,
            secret:
              authKind === 'password'
                ? password
                : authKind === 'private_key' && passphrase
                  ? passphrase
                  : null,
          },
          true,
        );
        if (saved) {
          setOpen(false);
        }
        return;
      }

      let auth: AuthMethod = { type: 'auto' };
      if (authKind === 'password') {
        auth = { type: 'password', password };
      } else if (authKind === 'private_key') {
        auth = {
          type: 'private_key',
          path: keyPath.trim(),
          passphrase: passphrase || null,
        };
      } else if (authKind === 'agent') {
        auth = { type: 'agent' };
      }

      const config: SessionConfig = {
        host: host.trim(),
        port: parsedPort,
        username: username.trim() || 'root',
        auth,
        proxy_jump: proxyJump.trim() ? proxyJump.trim() : null,
        host_key_policy: 'known_hosts',
      };

      await openSshTab(config);
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setConnecting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onMouseDown={() => setOpen(false)}
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Quick Connect SSH"
        className="w-full max-w-md overflow-hidden rounded-lg border border-[var(--korsh-border-strong)] bg-[var(--korsh-bg-surface)] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--korsh-border)] px-4 py-3">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-[var(--korsh-accent)]" />
            <h3 className="text-xs font-semibold text-[var(--korsh-text-primary)]">
              Quick Connect SSH
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded p-1 text-[var(--korsh-text-muted)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3 p-4">
          <div className="grid grid-cols-6 gap-2">
            <label className="col-span-3 flex flex-col gap-1 text-[11px] text-[var(--korsh-text-secondary)]">
              <span>Host / IP</span>
              <input
                type="text"
                required
                value={host}
                onChange={(e) => setHost(e.target.value)}
                className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2.5 py-1.5 font-mono text-xs text-[var(--korsh-text-primary)] outline-none focus:border-[var(--korsh-accent)]"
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
              <span>Username</span>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2.5 py-1.5 font-mono text-xs text-[var(--korsh-text-primary)] outline-none focus:border-[var(--korsh-accent)]"
              />
            </label>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] text-[var(--korsh-text-secondary)]">Authentication</span>
            <AuthSegmentedControl value={authKind} onChange={setAuthKind} />
          </div>

          {authKind === 'password' && (
            <label className="flex flex-col gap-1 text-[11px] text-[var(--korsh-text-secondary)]">
              <span>Password</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2.5 py-1.5 font-mono text-xs text-[var(--korsh-text-primary)] outline-none focus:border-[var(--korsh-accent)]"
              />
            </label>
          )}

          {authKind === 'private_key' && (
            <div className="flex flex-col gap-2">
              <label className="flex flex-col gap-1 text-[11px] text-[var(--korsh-text-secondary)]">
                <span>Identity File Path</span>
                <input
                  type="text"
                  value={keyPath}
                  onChange={(e) => setKeyPath(e.target.value)}
                  className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2.5 py-1.5 font-mono text-xs text-[var(--korsh-text-primary)] outline-none focus:border-[var(--korsh-accent)]"
                />
              </label>
              {discoveredKeys.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <KeyRound className="h-3 w-3 text-[var(--korsh-text-muted)]" />
                  {discoveredKeys.map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setKeyPath(k)}
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                        keyPath === k
                          ? 'bg-[var(--korsh-accent)] text-[var(--korsh-accent-foreground)]'
                          : 'border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] text-[var(--korsh-text-secondary)] hover:bg-[var(--korsh-bg-hover)]'
                      }`}
                    >
                      {k.replace('~/.ssh/', '')}
                    </button>
                  ))}
                </div>
              )}
              <label className="flex flex-col gap-1 text-[11px] text-[var(--korsh-text-secondary)]">
                <span>Key Passphrase (Optional)</span>
                <input
                  type="password"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2.5 py-1.5 font-mono text-xs text-[var(--korsh-text-primary)] outline-none focus:border-[var(--korsh-accent)]"
                />
              </label>
            </div>
          )}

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

          <div className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] p-2.5">
            <label className="flex cursor-pointer items-center gap-2 text-[11px] font-medium text-[var(--korsh-text-primary)]">
              <input
                type="checkbox"
                checked={saveAsHost}
                onChange={(e) => setSaveAsHost(e.target.checked)}
                className="accent-[var(--korsh-accent)]"
              />
              <span>Save to Host Manager</span>
            </label>
            {saveAsHost && (
              <div className="mt-2 grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={hostName}
                  onChange={(e) => setHostName(e.target.value)}
                  placeholder="Host alias (optional)"
                  className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-surface)] px-2 py-1 text-xs text-[var(--korsh-text-primary)] placeholder:text-[var(--korsh-text-muted)] outline-none focus:border-[var(--korsh-accent)]"
                />
                <input
                  type="text"
                  value={group}
                  onChange={(e) => setGroup(e.target.value)}
                  placeholder="Group (e.g. Prod)"
                  className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-surface)] px-2 py-1 text-xs text-[var(--korsh-text-primary)] placeholder:text-[var(--korsh-text-muted)] outline-none focus:border-[var(--korsh-accent)]"
                />
              </div>
            )}
          </div>

          {error && (
            <div className="rounded border border-[var(--korsh-danger)]/40 bg-[var(--korsh-danger)]/10 px-2.5 py-1.5 text-[11px] text-[var(--korsh-danger)]">
              {error}
            </div>
          )}

          <div className="mt-1 flex items-center justify-end gap-2 border-t border-[var(--korsh-border)] pt-3">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded border border-[var(--korsh-border)] px-3 py-1.5 text-xs text-[var(--korsh-text-secondary)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={connecting}
              className="rounded bg-[var(--korsh-accent)] px-4 py-1.5 text-xs font-medium text-[var(--korsh-accent-foreground)] transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {connecting ? 'Connecting...' : saveAsHost ? 'Save & Connect' : 'Connect'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
