import { afterEach, describe, expect, it } from 'vitest';
import {
  closePane,
  createLeaf,
  findFirstPaneId,
  listPaneIds,
  splitPane,
} from '../splitTree';
import {
  commandRegistry,
  initializeFrontendPlugins,
  resetFrontendPluginsForTest,
  slotRegistry,
} from '../../plugins/bootstrap';

describe('splitTree', () => {
  it('splits panes horizontally and vertically and collapses parents on close', () => {
    const root = createLeaf('sess-1', 'pane-1');
    const step1 = splitPane(root, 'pane-1', 'horizontal', 'sess-2', 'pane-2');
    expect(step1.didSplit).toBe(true);
    expect(listPaneIds(step1.tree)).toEqual(['pane-1', 'pane-2']);

    const step2 = splitPane(step1.tree, 'pane-2', 'vertical', 'sess-3', 'pane-3');
    expect(step2.didSplit).toBe(true);
    expect(listPaneIds(step2.tree)).toEqual(['pane-1', 'pane-2', 'pane-3']);

    // Closing pane-2 collapses its branch directly to pane-3.
    const afterClose2 = closePane(step2.tree, 'pane-2');
    expect(afterClose2).not.toBeNull();
    expect(listPaneIds(afterClose2!)).toEqual(['pane-1', 'pane-3']);

    // Closing pane-1 collapses root branch directly to pane-3 leaf.
    const afterClose1 = closePane(afterClose2!, 'pane-1');
    expect(afterClose1).toEqual({
      kind: 'leaf',
      paneId: 'pane-3',
      sessionId: 'sess-3',
    });
    expect(findFirstPaneId(afterClose1!)).toBe('pane-3');

    // Closing final pane returns null.
    expect(closePane(afterClose1!, 'pane-3')).toBeNull();
  });
});

describe('plugin bootstrap', () => {
  afterEach(() => {
    resetFrontendPluginsForTest();
  });

  it('registers core hosts slot and built-in sftp and tunnels plugins', () => {
    initializeFrontendPlugins();

    const sidebarSlots = slotRegistry.getBySlot('sidebar.panel');
    expect(sidebarSlots.map((s) => s.id)).toEqual([
      'korsh.core.hosts',
      'korsh.sftp.panel',
      'korsh.tunnels.panel',
    ]);

    const statusLeft = slotRegistry.getBySlot('statusbar.left');
    expect(statusLeft.map((s) => s.id)).toEqual(['korsh.tunnels.status']);

    const commandIds = commandRegistry.list().map((c) => c.id);
    expect(commandIds).toContain('korsh.hosts.new');
    expect(commandIds).toContain('korsh.hosts.dashboard');
    expect(commandIds).toContain('korsh.session.quickConnect');
    expect(commandIds).toContain('korsh.terminal.cycleRenderer');
    expect(commandIds).toContain('korsh.sftp.open');
    expect(commandIds).toContain('korsh.tunnels.open');
  });
});
