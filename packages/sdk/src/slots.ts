import type { ReactNode } from 'react';
import type { SlotRenderContext } from './types';

export type SlotId =
  | 'sidebar.panel'
  | 'topbar.actions'
  | 'tab.view'
  | 'terminal.toolbar'
  | 'statusbar.left'
  | 'statusbar.right';

export interface SlotRegistration<T extends SlotId = SlotId> {
  id: string;
  slot: T;
  pluginId: string;
  label: string;
  icon?: ReactNode;
  order?: number;
  render: (ctx: SlotRenderContext) => ReactNode;
}

type SlotListener = () => void;

export class SlotRegistry {
  private entries = new Map<string, SlotRegistration>();
  private listeners = new Set<SlotListener>();

  register<T extends SlotId>(registration: SlotRegistration<T>): () => void {
    this.entries.set(registration.id, registration as SlotRegistration);
    this.emit();
    return () => this.unregister(registration.id);
  }

  unregister(id: string): boolean {
    const removed = this.entries.delete(id);
    if (removed) {
      this.emit();
    }
    return removed;
  }

  getBySlot(slot: SlotId): SlotRegistration[] {
    const list: SlotRegistration[] = [];
    for (const item of this.entries.values()) {
      if (item.slot === slot) {
        list.push(item);
      }
    }
    return list.sort((a, b) => {
      const orderDiff = (a.order ?? 100) - (b.order ?? 100);
      return orderDiff !== 0 ? orderDiff : a.id.localeCompare(b.id);
    });
  }

  subscribe(listener: SlotListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}
