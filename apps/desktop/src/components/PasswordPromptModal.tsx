import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Lock, X } from 'lucide-react';
import { useKorshStore } from '../store/useKorshStore';

export function PasswordPromptModal() {
  const pending = useKorshStore((s) => s.pendingPasswordPrompt);
  const resolvePendingPassword = useKorshStore((s) => s.resolvePendingPassword);
  const cancelPendingPassword = useKorshStore((s) => s.cancelPendingPassword);

  const [password, setPassword] = useState('');
  const [saveToKeyring, setSaveToKeyring] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (pending) {
      setPassword('');
      setSaveToKeyring(true);
      setError(null);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [pending]);

  if (!pending) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!password) return;
    setSubmitting(true);
    setError(null);
    try {
      await resolvePendingPassword(password, saveToKeyring);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onMouseDown={cancelPendingPassword}
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Enter SSH Password"
        className="w-full max-w-sm overflow-hidden rounded-lg border border-[var(--korsh-border-strong)] bg-[var(--korsh-bg-surface)] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--korsh-border)] px-4 py-3">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-[var(--korsh-accent)]" />
            <h3 className="text-xs font-semibold text-[var(--korsh-text-primary)]">
              Password Required
            </h3>
          </div>
          <button
            type="button"
            onClick={cancelPendingPassword}
            className="rounded p-1 text-[var(--korsh-text-muted)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3 p-4">
          <div className="text-[11px] text-[var(--korsh-text-secondary)]">
            Enter SSH password for{' '}
            <span className="font-mono text-[var(--korsh-text-primary)]">
              {pending.host.username}@{pending.host.host}:{pending.host.port}
            </span>
          </div>

          <input
            ref={inputRef}
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            className="rounded border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] px-2.5 py-1.5 font-mono text-xs text-[var(--korsh-text-primary)] placeholder:text-[var(--korsh-text-muted)] outline-none focus:border-[var(--korsh-accent)]"
          />

          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[var(--korsh-text-secondary)]">
            <input
              type="checkbox"
              checked={saveToKeyring}
              onChange={(e) => setSaveToKeyring(e.target.checked)}
              className="accent-[var(--korsh-accent)]"
            />
            <span>Save password (encrypted)</span>
          </label>

          {error && (
            <div className="rounded border border-[var(--korsh-danger)]/40 bg-[var(--korsh-danger)]/10 px-2.5 py-1.5 text-[11px] text-[var(--korsh-danger)]">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={cancelPendingPassword}
              className="rounded border border-[var(--korsh-border)] px-3 py-1.5 text-xs text-[var(--korsh-text-secondary)] hover:bg-[var(--korsh-bg-hover)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded bg-[var(--korsh-accent)] px-4 py-1.5 text-xs font-medium text-[var(--korsh-accent-foreground)] hover:opacity-90 disabled:opacity-50"
            >
              {submitting ? 'Connecting...' : 'Connect'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
