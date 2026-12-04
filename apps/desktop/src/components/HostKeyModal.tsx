import { AlertTriangle, Check, Copy, ShieldAlert, ShieldQuestion, X } from 'lucide-react';
import { useState } from 'react';
import { useKorshStore } from '../store/useKorshStore';

export function HostKeyModal() {
  const pending = useKorshStore((s) => s.pendingHostKey);
  const resolvePendingHostKey = useKorshStore((s) => s.resolvePendingHostKey);
  const cancelPendingHostKey = useKorshStore((s) => s.cancelPendingHostKey);
  const [copied, setCopied] = useState(false);

  if (!pending) return null;

  const { challenge, resolving } = pending;
  const isChanged = challenge.status === 'changed';

  const handleCopy = () => {
    void navigator.clipboard?.writeText(challenge.fingerprint);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onMouseDown={cancelPendingHostKey}
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="SSH Host Key Verification"
        className="w-full max-w-md overflow-hidden rounded-lg border border-[var(--korsh-border-strong)] bg-[var(--korsh-bg-surface)] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--korsh-border)] px-4 py-3">
          <div className="flex items-center gap-2">
            {isChanged ? (
              <ShieldAlert className="h-4 w-4 text-[var(--korsh-danger)]" />
            ) : (
              <ShieldQuestion className="h-4 w-4 text-[var(--korsh-warning)]" />
            )}
            <h3 className="text-xs font-semibold text-[var(--korsh-text-primary)]">
              {isChanged ? 'WARNING: Host Key Changed!' : 'Verify SSH Host Key'}
            </h3>
          </div>
          <button
            type="button"
            onClick={cancelPendingHostKey}
            className="rounded p-1 text-[var(--korsh-text-muted)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex flex-col gap-3 p-4 text-xs">
          {isChanged ? (
            <div className="flex items-start gap-2 rounded border border-[var(--korsh-danger)]/40 bg-[var(--korsh-danger)]/10 p-2.5 text-[11px] leading-relaxed text-[var(--korsh-danger)]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                The host key for{' '}
                <strong className="font-mono">
                  {challenge.host}:{challenge.port}
                </strong>{' '}
                differs from the one recorded in <code className="font-mono">~/.ssh/known_hosts</code>
                {challenge.known_hosts_line ? ` (line ${challenge.known_hosts_line})` : ''}. Proceed only if the server was reinstalled or keys were intentionally rotated.
              </span>
            </div>
          ) : (
            <p className="text-[11px] leading-relaxed text-[var(--korsh-text-secondary)]">
              The authenticity of{' '}
              <strong className="font-mono text-[var(--korsh-text-primary)]">
                {challenge.host}:{challenge.port}
              </strong>{' '}
              cannot be established yet. Verify the fingerprint below before trusting this server.
            </p>
          )}

          <div className="flex flex-col gap-2 rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] p-3">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[var(--korsh-text-muted)]">Endpoint</span>
              <span className="font-mono text-[var(--korsh-text-primary)]">
                {challenge.host}:{challenge.port}
              </span>
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[var(--korsh-text-muted)]">Key Algorithm</span>
              <span className="font-mono text-[var(--korsh-text-primary)]">
                {challenge.key_type}
              </span>
            </div>
            <div className="flex flex-col gap-1 border-t border-[var(--korsh-border)] pt-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--korsh-text-muted)]">SHA-256 Fingerprint</span>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="flex items-center gap-1 text-[10px] text-[var(--korsh-accent)] hover:underline"
                >
                  {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <code className="break-all font-mono text-[11px] text-[var(--korsh-text-primary)]">
                {challenge.fingerprint}
              </code>
            </div>
          </div>

          <div className="mt-1 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={resolving}
              onClick={cancelPendingHostKey}
              className="rounded border border-[var(--korsh-border)] px-3 py-1.5 text-xs text-[var(--korsh-text-secondary)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={resolving}
              onClick={() => void resolvePendingHostKey('accept_all')}
              className="rounded border border-[var(--korsh-border-strong)] bg-[var(--korsh-bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--korsh-text-primary)] hover:bg-[var(--korsh-bg-hover)] disabled:opacity-50"
            >
              Connect Once
            </button>
            <button
              type="button"
              disabled={resolving}
              onClick={() => void resolvePendingHostKey('trust_and_save')}
              className={`rounded px-3.5 py-1.5 text-xs font-medium hover:opacity-90 disabled:opacity-50 ${
                isChanged
                  ? 'bg-[var(--korsh-danger)] text-white'
                  : 'bg-[var(--korsh-accent)] text-[var(--korsh-accent-foreground)]'
              }`}
            >
              {resolving ? 'Connecting...' : 'Trust & Save'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
