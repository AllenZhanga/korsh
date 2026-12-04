interface KorshLogoProps {
  className?: string;
}

export function KorshLogo({ className = 'h-5 w-5' }: KorshLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="korsh-ui-bg" x1="256" y1="24" x2="256" y2="488" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#171e29" />
          <stop offset="100%" stopColor="#0b0e14" />
        </linearGradient>
        <linearGradient id="korsh-ui-accent" x1="190" y1="130" x2="350" y2="380" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7dd3fc" />
          <stop offset="50%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#0284c7" />
        </linearGradient>
        <linearGradient id="korsh-ui-stem" x1="140" y1="130" x2="140" y2="382" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f8fafc" />
          <stop offset="100%" stopColor="#94a3b8" />
        </linearGradient>
      </defs>
      <rect x="24" y="24" width="464" height="464" rx="108" fill="url(#korsh-ui-bg)" stroke="#2b3748" strokeWidth="14" />
      <rect x="38" y="38" width="436" height="436" rx="94" stroke="#ffffff" strokeOpacity="0.06" strokeWidth="2" />
      <rect x="118" y="136" width="44" height="240" rx="22" fill="url(#korsh-ui-stem)" />
      <path
        d="M312 156L208 256L312 356"
        stroke="url(#korsh-ui-accent)"
        strokeWidth="44"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="334" y="340" width="64" height="36" rx="18" fill="#38bdf8" />
    </svg>
  );
}
