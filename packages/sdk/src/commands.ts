export interface CommandDefinition {
  id: string;
  title: string;
  category: string;
  shortcut?: string;
  keywords?: string[];
  run: () => void | Promise<void>;
}

type CommandListener = () => void;

export class CommandRegistry {
  private commands = new Map<string, CommandDefinition>();
  private listeners = new Set<CommandListener>();

  register(command: CommandDefinition): () => void {
    this.commands.set(command.id, command);
    this.emit();
    return () => this.unregister(command.id);
  }

  unregister(id: string): boolean {
    const removed = this.commands.delete(id);
    if (removed) {
      this.emit();
    }
    return removed;
  }

  list(): CommandDefinition[] {
    return Array.from(this.commands.values()).sort((a, b) => {
      const catDiff = a.category.localeCompare(b.category);
      return catDiff !== 0 ? catDiff : a.title.localeCompare(b.title);
    });
  }

  search(query: string): CommandDefinition[] {
    const q = query.trim().toLowerCase();
    const all = this.list();
    if (!q) {
      return all;
    }
    return all.filter((cmd) => {
      const haystack = [cmd.title, cmd.category, cmd.id, ...(cmd.keywords ?? [])]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }

  async execute(id: string): Promise<void> {
    const cmd = this.commands.get(id);
    if (!cmd) {
      throw new Error(`Command not found: ${id}`);
    }
    await cmd.run();
  }

  subscribe(listener: CommandListener): () => void {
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
