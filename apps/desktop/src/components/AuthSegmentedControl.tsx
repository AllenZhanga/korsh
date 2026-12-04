import type { SavedAuthKind } from '@korsh/sdk';

const AUTH_OPTIONS: Array<{ value: SavedAuthKind; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'private_key', label: 'Private Key' },
  { value: 'password', label: 'Password' },
  { value: 'agent', label: 'SSH Agent' },
];

interface AuthSegmentedControlProps {
  value: SavedAuthKind;
  onChange: (value: SavedAuthKind) => void;
}

export function AuthSegmentedControl({ value, onChange }: AuthSegmentedControlProps) {
  return (
    <div
      role="radiogroup"
      aria-label="Authentication Method"
      className="grid grid-cols-4 gap-1 rounded-md border border-[var(--korsh-border)] bg-[var(--korsh-bg-base)] p-1"
    >
      {AUTH_OPTIONS.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(opt.value)}
            className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
              active
                ? 'bg-[var(--korsh-accent)] text-[var(--korsh-accent-foreground)]'
                : 'text-[var(--korsh-text-secondary)] hover:bg-[var(--korsh-bg-hover)] hover:text-[var(--korsh-text-primary)]'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
