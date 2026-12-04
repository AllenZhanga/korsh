import { useState, type FormEvent } from 'react';
import { Terminal, X } from 'lucide-react';
import type { AuthMethod, SessionConfig } from '@korsh/sdk';
import { useKorshStore } from '../store/useKorshStore';

export function QuickConnectModal() {
  const open = useKorshStore((s) => s.quickConnectOpen);
  const setOpen = useKorshStore((s) => s.setQuickConnectOpen);
  const openSshTab = useKorshStore((s) => s.openSshTab);
  const openDemoTab = useKorshStore((s) => s.openDemoTab);

  const [host, setHost] = useState('127.0.0.1');
  const [port, setPort] = useState('22');
  const [username, setUsername] = useState('root');
  const [authMode, setAuthMode] = useState<'auto' | 'password' | 'private_key'>('auto');
  const [password, setPassword] = useState('');
  const [keyPath, setKeyPath] = useState('~/.ssh/id_ed25519');
  const [proxyJump, setProxyJump] = useState('');
  const [acceptUnknownHostKey, setAcceptUnknownHostKey] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setConnecting(true);
    setError(null);

    let auth: AuthMethod = { type: 'auto' };
    if (authMode === 'password') {
      auth = { type: 'password', password };
    } else if (authMode === 'private_key') {
      auth = { type: 'private_key', path: keyPath.trim(), passphrase: null };
    }

    const config: SessionConfig = {
      host: host.trim(),
      port: Number(port) || 22,
      username: username.trim() || 'root',
      auth,
      proxy_jump: proxyJump.trim() ? proxyJump.trim() : null,
      host_key_policy: acceptUnknownHostKey ? 'accept_all' : 'known_hosts',
    };

    try {
      await openSshTab(config);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setConnecting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[1px]"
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
          <div className="grid grid-cols-3 gap-2">
            <label className="col-span-2 flex flex-col gap-1 text-[11px] text-[var(--korsh-text-secondary)]">
              <span>Host / IP</span>
              <input
                type="text"
                required
                value={host}
                onChange={(e) => setHost(e.target.value)}
                className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2.5 py-1.5 font-mono text-xs text-[var(--korsh-text-primary)] outline-none focus:border-[var(--korsh-accent)]"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-[var(--korsh-text-secondary)]">
              <span>Port</span>
              <input
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => setPort(e.target.value)}
                className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2.5 py-1.5 font-mono text-xs text-[var(--korsh-text-primary)] outline-none focus:border-[var(--korsh-accent)]"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1 text-[11px] text-[var(--korsh-text-secondary)]">
              <span>Username</span>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2.5 py-1.5 font-mono text-xs text-[var(--korsh-text-primary)] outline-none focus:border-[var(--korsh-accent)]"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-[var(--korsh-text-secondary)]">
              <span>Authentication</span>
              <select
                value={authMode}
                onChange={(e) =>
                  setAuthMode(e.target.value as 'auto' | 'password' | 'private_key')
                }
                className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2 py-1.5 text-xs text-[var(--korsh-text-primary)] outline-none focus:border-[var(--korsh-accent)]"
              >
                <option value="auto">Auto (~/.ssh keys)</option>
                <option value="private_key">Private Key</option>
                <option value="password">Password</option>
              </select>
            </label>
          </div>

          {authMode === 'password' && (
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

          {authMode === 'private_key' && (
            <label className="flex flex-col gap-1 text-[11px] text-[var(--korsh-text-secondary)]">
              <span>Identity File Path</span>
              <input
                type="text"
                value={keyPath}
                onChange={(e) => setKeyPath(e.target.value)}
                className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2.5 py-1.5 font-mono text-xs text-[var(--korsh-text-primary)] outline-none focus:border-[var(--korsh-accent)]"
              />
            </label>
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

          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[var(--korsh-text-secondary)]">
            <input
              type="checkbox"
              checked={acceptUnknownHostKey}
              onChange={(e) => setAcceptUnknownHostKey(e.target.checked)}
              className="accent-[var(--korsh-accent)]"
            />
            <span>Trust unverified host key (dev / lab hosts only)</span>
          </label>

          {error && (
            <div className="rounded border border-[var(--korsh-danger)]/40 bg-[var(--korsh-danger)]/10 px-2.5 py-1.5 text-[11px] text-[var(--korsh-danger)]">
              {error}
            </div>
          )}

          <div className="mt-1 flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                void openDemoTab();
              }}
              className="rounded border border-[var(--korsh-border)] px-3 py-1.5 text-xs text-[var(--korsh-text-secondary)] transition-colors hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
            >
              Launch Demo PTY
            </button>
            <button
              type="submit"
              disabled={connecting}
              className="rounded bg-[var(--korsh-accent)] px-4 py-1.5 text-xs font-medium text-[var(--korsh-accent-foreground)] transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {connecting ? 'Connecting...' : 'Connect'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
