import { describe, expect, it, vi } from 'vitest';
import {
  applyThemeToDocument,
  CommandRegistry,
  SlotRegistry,
  type KorshTheme,
} from '../index';

describe('@korsh/sdk SlotRegistry', () => {
  it('registers, sorts by order, notifies listeners, and unregisters', () => {
    const registry = new SlotRegistry();
    const listener = vi.fn();
    const unsub = registry.subscribe(listener);

    const disposeSecond = registry.register({
      id: 'z.panel',
      slot: 'sidebar.panel',
      pluginId: 'test.z',
      label: 'Z Panel',
      order: 30,
      render: () => null,
    });

    registry.register({
      id: 'a.panel',
      slot: 'sidebar.panel',
      pluginId: 'test.a',
      label: 'A Panel',
      order: 10,
      render: () => null,
    });

    const ordered = registry.getBySlot('sidebar.panel');
    expect(ordered.map((s) => s.id)).toEqual(['a.panel', 'z.panel']);
    expect(listener).toHaveBeenCalledTimes(2);

    disposeSecond();
    expect(registry.getBySlot('sidebar.panel').map((s) => s.id)).toEqual(['a.panel']);
    expect(listener).toHaveBeenCalledTimes(3);

    unsub();
  });
});

describe('@korsh/sdk CommandRegistry', () => {
  it('registers, searches by keywords/category, and executes commands', async () => {
    const registry = new CommandRegistry();
    const spy = vi.fn();

    registry.register({
      id: 'sftp.open',
      title: 'Open SFTP Browser',
      category: 'Plugins',
      keywords: ['files', 'remote'],
      run: spy,
    });

    registry.register({
      id: 'theme.obsidian',
      title: 'Switch Theme: Obsidian',
      category: 'Theme',
      run: () => {},
    });

    expect(registry.search('remote').map((c) => c.id)).toEqual(['sftp.open']);
    expect(registry.search('theme').map((c) => c.id)).toEqual(['theme.obsidian']);

    await registry.execute('sftp.open');
    expect(spy).toHaveBeenCalledOnce();

    await expect(registry.execute('missing.cmd')).rejects.toThrow('Command not found');
  });
});

describe('@korsh/sdk Theme Engine', () => {
  it('applies CSS tokens and appearance attributes to target element', () => {
    const attrs = new Map<string, string>();
    const props = new Map<string, string>();
    const fakeElement = {
      setAttribute: (k: string, v: string) => attrs.set(k, v),
      style: {
        setProperty: (k: string, v: string) => props.set(k, v),
      },
    } as unknown as HTMLElement;

    const theme: KorshTheme = {
      id: 'test-theme',
      name: 'Test Theme',
      appearance: 'dark',
      colors: {
        bgBase: '#111111',
        bgSurface: '#181818',
        bgElevated: '#202020',
        bgHover: '#282828',
        border: '#303030',
        borderStrong: '#404040',
        textPrimary: '#ffffff',
        textSecondary: '#bbbbbb',
        textMuted: '#777777',
        accent: '#38bdf8',
        accentForeground: '#000000',
        success: '#34d399',
        warning: '#fbbf24',
        danger: '#f87171',
      },
      terminal: {
        background: '#111111',
        foreground: '#ffffff',
        cursor: '#38bdf8',
        cursorAccent: '#111111',
        selectionBackground: '#38bdf844',
        black: '#000000',
        red: '#ff0000',
        green: '#00ff00',
        yellow: '#ffff00',
        blue: '#0000ff',
        magenta: '#ff00ff',
        cyan: '#00ffff',
        white: '#ffffff',
        brightBlack: '#666666',
        brightRed: '#ff6666',
        brightGreen: '#66ff66',
        brightYellow: '#ffff66',
        brightBlue: '#6666ff',
        brightMagenta: '#ff66ff',
        brightCyan: '#66ffff',
        brightWhite: '#ffffff',
      },
    };

    applyThemeToDocument(theme, fakeElement);
    expect(attrs.get('data-korsh-appearance')).toBe('dark');
    expect(attrs.get('data-korsh-theme')).toBe('test-theme');
    expect(fakeElement.style.colorScheme).toBe('dark');
    expect(props.get('--korsh-bg-base')).toBe('#111111');
    expect(props.get('--korsh-accent')).toBe('#38bdf8');
  });
});
