import type { GrowTreeNodeParams, StepAnimationOp, TreeNodeTarget } from '../types/index.js';

export function opGrowTreeNode(params: GrowTreeNodeParams): StepAnimationOp {
  return {
    type: 'grow_tree_node',
    payload: {
      rowId: params.rowId,
      parentRowId: params.parentRowId,
      actionId: params.actionId,
      castNumber: params.castNumber ?? 1,
      edgeType: params.edgeType ?? 'draw',
      timerFrames: params.timerFrames,
      recursionLevel: params.recursionLevel,
      recursionLimited: params.recursionLimited,
      iteration: params.iteration,
      iterationLimited: params.iterationLimited,
    },
    easing: 'easeOutBack',
    highlightColor: params.highlightColor,
  };
}

export function opIncrementTreeRepeat(rowId: string, repeatCount: number): StepAnimationOp {
  return {
    type: 'increment_tree_repeat',
    payload: { rowId, repeatCount },
    easing: 'easeOutBack',
    highlightColor: '#fbd38d',
  };
}

export function opFoldTreeSubtree(
  targetRowId: string,
  removedRowId: string,
  repeatCount: number,
): StepAnimationOp {
  return {
    type: 'fold_tree_subtree',
    payload: { targetRowId, removedRowId, repeatCount },
    easing: 'easeInOutCubic',
    highlightColor: '#b794f4',
  };
}

export function opActivateTreeNode(rowId: string | null): StepAnimationOp {
  return {
    type: 'activate_tree_node',
    payload: { rowId },
    easing: 'easeOutCubic',
  };
}

export function opFocusTreeNode(target: TreeNodeTarget): StepAnimationOp {
  return {
    type: 'focus_tree_node',
    payload: { target },
    easing: 'easeOutCubic',
  };
}

export function opMarkRecursionLimit(rowId: string, recursionLevel?: number): StepAnimationOp {
  return {
    type: 'mark_recursion_limit',
    payload: { rowId, recursionLevel },
    easing: 'easeOutQuad',
    highlightColor: '#f56565',
  };
}
