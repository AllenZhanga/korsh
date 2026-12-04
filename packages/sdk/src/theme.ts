export interface KorshThemeColors {
  bgBase: string;
  bgSurface: string;
  bgElevated: string;
  bgHover: string;
  border: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentForeground: string;
  success: string;
  warning: string;
  danger: string;
}

export interface KorshTerminalPalette {
  background: string;
  foreground: string;
  cursor: string;
  cursorAccent: string;
  selectionBackground: string;
  black: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  white: string;
  brightBlack: string;
  brightRed: string;
  brightGreen: string;
  brightYellow: string;
  brightBlue: string;
  brightMagenta: string;
  brightCyan: string;
  brightWhite: string;
}

export interface KorshTheme {
  id: string;
  name: string;
  appearance: 'dark' | 'light';
  vibrancy?: {
    macos?: string;
    windows?: string;
    opacity?: number;
  };
  colors: KorshThemeColors;
  terminal: KorshTerminalPalette;
}

const CSS_TOKEN_MAP: Array<[keyof KorshThemeColors, string]> = [
  ['bgBase', '--korsh-bg-base'],
  ['bgSurface', '--korsh-bg-surface'],
  ['bgElevated', '--korsh-bg-elevated'],
  ['bgHover', '--korsh-bg-hover'],
  ['border', '--korsh-border'],
  ['borderStrong', '--korsh-border-strong'],
  ['textPrimary', '--korsh-text-primary'],
  ['textSecondary', '--korsh-text-secondary'],
  ['textMuted', '--korsh-text-muted'],
  ['accent', '--korsh-accent'],
  ['accentForeground', '--korsh-accent-foreground'],
  ['success', '--korsh-success'],
  ['warning', '--korsh-warning'],
  ['danger', '--korsh-danger'],
];

export function applyThemeToDocument(
  theme: KorshTheme,
  root: HTMLElement | null = typeof document !== 'undefined' ? document.documentElement : null,
): void {
  if (!root) {
    return;
  }
  root.setAttribute('data-korsh-appearance', theme.appearance);
  root.setAttribute('data-korsh-theme', theme.id);
  root.style.colorScheme = theme.appearance;
  for (const [key, cssVar] of CSS_TOKEN_MAP) {
    root.style.setProperty(cssVar, theme.colors[key]);
  }
}
