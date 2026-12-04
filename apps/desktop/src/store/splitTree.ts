export type SplitDirection = 'horizontal' | 'vertical';

export interface SplitLeafNode {
  kind: 'leaf';
  paneId: string;
  sessionId: string | null;
}

export interface SplitBranchNode {
  kind: 'branch';
  branchId: string;
  direction: SplitDirection;
  first: SplitNode;
  second: SplitNode;
  ratio: number;
}

export type SplitNode = SplitLeafNode | SplitBranchNode;

let idCounter = 1;
export function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${idCounter}-${Math.random().toString(36).slice(2, 6)}`;
}

export function createLeaf(sessionId: string | null, paneId = nextId('pane')): SplitLeafNode {
  return { kind: 'leaf', paneId, sessionId };
}

export function splitPane(
  tree: SplitNode,
  targetPaneId: string,
  direction: SplitDirection,
  newSessionId: string | null,
  newPaneId = nextId('pane'),
): { tree: SplitNode; newPaneId: string; didSplit: boolean } {
  if (tree.kind === 'leaf') {
    if (tree.paneId !== targetPaneId) {
      return { tree, newPaneId, didSplit: false };
    }
    const nextLeaf: SplitLeafNode = {
      kind: 'leaf',
      paneId: newPaneId,
      sessionId: newSessionId,
    };
    return {
      tree: {
        kind: 'branch',
        branchId: nextId('branch'),
        direction,
        first: tree,
        second: nextLeaf,
        ratio: 0.5,
      },
      newPaneId,
      didSplit: true,
    };
  }

  const firstAttempt = splitPane(
    tree.first,
    targetPaneId,
    direction,
    newSessionId,
    newPaneId,
  );
  if (firstAttempt.didSplit) {
    return {
      tree: { ...tree, first: firstAttempt.tree },
      newPaneId,
      didSplit: true,
    };
  }

  const secondAttempt = splitPane(
    tree.second,
    targetPaneId,
    direction,
    newSessionId,
    newPaneId,
  );
  if (secondAttempt.didSplit) {
    return {
      tree: { ...tree, second: secondAttempt.tree },
      newPaneId,
      didSplit: true,
    };
  }

  return { tree, newPaneId, didSplit: false };
}

export function closePane(tree: SplitNode, targetPaneId: string): SplitNode | null {
  if (tree.kind === 'leaf') {
    return tree.paneId === targetPaneId ? null : tree;
  }

  const nextFirst = closePane(tree.first, targetPaneId);
  if (nextFirst === null) {
    return tree.second;
  }

  const nextSecond = closePane(tree.second, targetPaneId);
  if (nextSecond === null) {
    return tree.first;
  }

  if (nextFirst === tree.first && nextSecond === tree.second) {
    return tree;
  }

  return {
    ...tree,
    first: nextFirst,
    second: nextSecond,
  };
}

export function findPane(tree: SplitNode, paneId: string): SplitLeafNode | null {
  if (tree.kind === 'leaf') {
    return tree.paneId === paneId ? tree : null;
  }
  return findPane(tree.first, paneId) ?? findPane(tree.second, paneId);
}

export function findFirstPaneId(tree: SplitNode): string {
  if (tree.kind === 'leaf') {
    return tree.paneId;
  }
  return findFirstPaneId(tree.first);
}

export function listPaneIds(tree: SplitNode): string[] {
  if (tree.kind === 'leaf') {
    return [tree.paneId];
  }
  return [...listPaneIds(tree.first), ...listPaneIds(tree.second)];
}

export function listSessionIdsInTree(tree: SplitNode): string[] {
  if (tree.kind === 'leaf') {
    return tree.sessionId ? [tree.sessionId] : [];
  }
  return [...listSessionIdsInTree(tree.first), ...listSessionIdsInTree(tree.second)];
}

export function updatePaneSession(
  tree: SplitNode,
  paneId: string,
  sessionId: string | null,
): SplitNode {
  if (tree.kind === 'leaf') {
    return tree.paneId === paneId ? { ...tree, sessionId } : tree;
  }
  const first = updatePaneSession(tree.first, paneId, sessionId);
  const second = updatePaneSession(tree.second, paneId, sessionId);
  if (first === tree.first && second === tree.second) {
    return tree;
  }
  return { ...tree, first, second };
}
