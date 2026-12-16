import type { CompressedTreeNode, EdgeType, Locale, SpellDefinition, TraceEvent } from '../types/index.js';
import type { TranslationStore } from '../assets/translations.js';

interface OpenFrame {
  nodeId: string;
  node: CompressedTreeNode;
  parentNode: CompressedTreeNode | null;
  wasMergedIntoPrev: boolean;
}

function computeSignature(node: CompressedTreeNode): string {
  const flavor = (node.flavorProjectiles ?? []).join(',');
  const childSig = node.children.map((c) => `${c.signature}x${c.repeatCount}`).join(';');
  return [
    node.actionId,
    node.edgeType,
    node.timerFrames ?? '',
    node.recursionLimited ? '1' : '0',
    flavor,
    `[${childSig}]`,
  ].join('|');
}

export function cloneCompressedTrees(roots: CompressedTreeNode[]): CompressedTreeNode[] {
  const cloneNode = (n: CompressedTreeNode): CompressedTreeNode => ({
    ...n,
    flavorProjectiles: n.flavorProjectiles ? [...n.flavorProjectiles] : undefined,
    stepIndices: [...n.stepIndices],
    children: n.children.map(cloneNode),
  });
  return roots.map(cloneNode);
}

/**
 * Incrementally folds consecutive identical leaves (live ×2 -> ×3 -> ...) and
 * identical completed subtrees into compressed evaluation trees.
 */
export class OnlineTreeCompressor {
  private roots: CompressedTreeNode[] = [];
  private stack: OpenFrame[] = [];
  private rowCounter = 0;

  public getRoots(): CompressedTreeNode[] {
    return this.roots;
  }

  public snapshot(): CompressedTreeNode[] {
    return cloneCompressedTrees(this.roots);
  }

  public cloneState(): OnlineTreeCompressor {
    const copy = new OnlineTreeCompressor();
    copy.rowCounter = this.rowCounter;
    const nodeMap = new Map<string, CompressedTreeNode>();
    const cloneRec = (n: CompressedTreeNode): CompressedTreeNode => {
      const cloned: CompressedTreeNode = {
        ...n,
        flavorProjectiles: n.flavorProjectiles ? [...n.flavorProjectiles] : undefined,
        stepIndices: [...n.stepIndices],
        children: [],
      };
      nodeMap.set(cloned.rowId, cloned);
      cloned.children = n.children.map(cloneRec);
      return cloned;
    };
    copy.roots = this.roots.map(cloneRec);
    copy.stack = this.stack.map((f) => ({
      nodeId: f.nodeId,
      node: nodeMap.get(f.node.rowId) ?? f.node,
      parentNode: f.parentNode ? nodeMap.get(f.parentNode.rowId) ?? f.parentNode : null,
      wasMergedIntoPrev: f.wasMergedIntoPrev,
    }));
    return copy;
  }

  private nextRowId(): string {
    this.rowCounter += 1;
    return `r${this.rowCounter}`;
  }

  /**
   * If a live-merged leaf node unexpectedly spawns children, split one instance out
   * before attaching the child so earlier iterations stay intact.
   */
  private ensureUnmergedForChild(frame: OpenFrame): CompressedTreeNode {
    if (!frame.wasMergedIntoPrev || frame.node.repeatCount <= 1 || !frame.parentNode) {
      return frame.node;
    }
    const mergedNode = frame.node;
    mergedNode.repeatCount -= 1;
    const lastStep = mergedNode.stepIndices.pop() ?? 0;
    mergedNode.signature = computeSignature(mergedNode);

    const splitNode: CompressedTreeNode = {
      rowId: this.nextRowId(),
      parentRowId: frame.parentNode.rowId,
      actionId: mergedNode.actionId,
      castNumber: mergedNode.castNumber,
      edgeType: mergedNode.edgeType,
      timerFrames: mergedNode.timerFrames,
      recursionLimited: mergedNode.recursionLimited,
      flavorProjectiles: mergedNode.flavorProjectiles ? [...mergedNode.flavorProjectiles] : undefined,
      repeatCount: 1,
      stepIndices: [lastStep],
      signature: '',
      children: [],
    };
    splitNode.signature = computeSignature(splitNode);
    frame.parentNode.children.push(splitNode);
    frame.node = splitNode;
    frame.wasMergedIntoPrev = false;
    return splitNode;
  }

  public processEvent(ev: TraceEvent): string | undefined {
    const info = ev.info ?? {};

    if (ev.type === 'cast_start') {
      const castRoot: CompressedTreeNode = {
        rowId: `cast_${ev.castNumber}`,
        parentRowId: null,
        actionId: 'CAST_ROOT',
        castNumber: ev.castNumber,
        edgeType: 'root',
        repeatCount: 1,
        stepIndices: [ev.stepIndex],
        signature: `CAST_ROOT|${ev.castNumber}`,
        children: [],
      };
      this.roots.push(castRoot);
      this.stack = [
        {
          nodeId: castRoot.rowId,
          node: castRoot,
          parentNode: null,
          wasMergedIntoPrev: false,
        },
      ];
      return castRoot.rowId;
    }

    if (ev.type === 'action_start') {
      const parentFrame = this.stack[this.stack.length - 1];
      if (!parentFrame) return undefined;

      const parentNode = this.ensureUnmergedForChild(parentFrame);
      const actionId = String(info.actionId ?? '');
      const edgeType = String(info.edgeType ?? 'draw') as EdgeType;
      const timerFrames = typeof info.timerFrames === 'number' ? info.timerFrames : undefined;
      const nodeId = String(info.nodeId ?? '');

      const prevSibling = parentNode.children[parentNode.children.length - 1];
      const canLiveMergeLeaf =
        prevSibling !== undefined &&
        prevSibling.children.length === 0 &&
        prevSibling.actionId === actionId &&
        prevSibling.edgeType === edgeType &&
        prevSibling.timerFrames === timerFrames &&
        !prevSibling.recursionLimited;

      if (canLiveMergeLeaf) {
        prevSibling.repeatCount += 1;
        prevSibling.stepIndices.push(ev.stepIndex);
        this.stack.push({
          nodeId,
          node: prevSibling,
          parentNode,
          wasMergedIntoPrev: true,
        });
        return prevSibling.rowId;
      }

      const newNode: CompressedTreeNode = {
        rowId: this.nextRowId(),
        parentRowId: parentNode.rowId,
        actionId,
        castNumber: ev.castNumber,
        edgeType,
        timerFrames,
        repeatCount: 1,
        stepIndices: [ev.stepIndex],
        signature: '',
        children: [],
      };
      newNode.signature = computeSignature(newNode);
      parentNode.children.push(newNode);
      this.stack.push({
        nodeId,
        node: newNode,
        parentNode,
        wasMergedIntoPrev: false,
      });
      return newNode.rowId;
    }

    if (ev.type === 'recursion_limit') {
      const parentFrame = this.stack[this.stack.length - 1];
      if (!parentFrame) return undefined;
      const parentNode = this.ensureUnmergedForChild(parentFrame);
      const actionId = String(info.actionId ?? '');

      const prevSibling = parentNode.children[parentNode.children.length - 1];
      if (
        prevSibling &&
        prevSibling.recursionLimited &&
        prevSibling.actionId === actionId &&
        prevSibling.children.length === 0
      ) {
        prevSibling.repeatCount += 1;
        prevSibling.stepIndices.push(ev.stepIndex);
        return prevSibling.rowId;
      }

      const limitNode: CompressedTreeNode = {
        rowId: this.nextRowId(),
        parentRowId: parentNode.rowId,
        actionId,
        castNumber: ev.castNumber,
        edgeType: 'copy',
        recursionLimited: true,
        repeatCount: 1,
        stepIndices: [ev.stepIndex],
        signature: '',
        children: [],
      };
      limitNode.signature = computeSignature(limitNode);
      parentNode.children.push(limitNode);
      return limitNode.rowId;
    }

    if (ev.type === 'action_end') {
      const frame = this.stack.pop();
      if (!frame) return undefined;

      const finished = frame.node;
      finished.signature = computeSignature(finished);

      // Fold completed non-leaf subtrees into immediately preceding sibling if identical
      if (!frame.wasMergedIntoPrev && frame.parentNode && frame.parentNode.children.length >= 2) {
        const siblings = frame.parentNode.children;
        const idx = siblings.indexOf(finished);
        if (idx > 0) {
          const prev = siblings[idx - 1];
          if (prev.signature === finished.signature) {
            prev.repeatCount += finished.repeatCount;
            prev.stepIndices.push(...finished.stepIndices);
            siblings.splice(idx, 1);
            return prev.rowId;
          }
        }
      }
      return finished.rowId;
    }

    if (ev.type === 'cast_done') {
      const castRoot = this.roots[this.roots.length - 1];
      this.stack = [];
      return castRoot?.rowId;
    }

    const top = this.stack[this.stack.length - 1];
    return top?.node.rowId;
  }
}

export interface TreeTextFormatOptions {
  locale?: Locale;
  translations?: TranslationStore;
  catalogMap?: Map<string, SpellDefinition>;
  truncated?: boolean;
}

export function formatCompressedTreeText(
  roots: CompressedTreeNode[],
  options: TreeTextFormatOptions = {},
): string {
  const locale = options.locale ?? 'en';
  const lines: string[] = [];

  const getLabel = (actionId: string): string => {
    const def = options.catalogMap?.get(actionId);
    if (def) {
      return locale === 'zh-cn' ? def.nameZh : def.nameEn;
    }
    if (options.translations) {
      return options.translations.resolveSpellName(actionId, '', locale);
    }
    return actionId;
  };

  const formatBadge = (node: CompressedTreeNode): string => {
    const parts: string[] = [];
    if (node.edgeType === 'always_cast') {
      parts.push(locale === 'zh-cn' ? '[始终施放]' : '[Always Cast]');
    } else if (node.edgeType === 'trigger') {
      parts.push(locale === 'zh-cn' ? '[触发]' : '[Trigger]');
    } else if (node.edgeType === 'timer') {
      parts.push(
        locale === 'zh-cn'
          ? `[定时 ${node.timerFrames ?? 0}f]`
          : `[Timer ${node.timerFrames ?? 0}f]`,
      );
    } else if (node.edgeType === 'death_trigger') {
      parts.push(locale === 'zh-cn' ? '[失效触发]' : '[Death Trigger]');
    } else if (node.edgeType === 'divide') {
      parts.push(locale === 'zh-cn' ? '[分裂]' : '[Divide]');
    } else if (node.edgeType === 'copy') {
      parts.push(locale === 'zh-cn' ? '[复制]' : '[Copy]');
    }
    if (node.recursionLimited) {
      parts.push(locale === 'zh-cn' ? '[递归上限]' : '[Recursion Limit]');
    }
    return parts.length > 0 ? `${parts.join(' ')} ` : '';
  };

  const walk = (node: CompressedTreeNode, prefix: string, isLast: boolean) => {
    const branch = isLast ? '└── ' : '├── ';
    const repeatSuffix = node.repeatCount > 1 ? ` × ${node.repeatCount}` : '';
    const label = `${formatBadge(node)}${getLabel(node.actionId)}${repeatSuffix}`;
    lines.push(`${prefix}${branch}${label}`);

    const childPrefix = prefix + (isLast ? '    ' : '│   ');
    for (let i = 0; i < node.children.length; i++) {
      walk(node.children[i], childPrefix, i === node.children.length - 1);
    }
  };

  for (const root of roots) {
    const castHeader =
      locale === 'zh-cn' ? `施法轮次 @${root.castNumber}` : `Cast @${root.castNumber}`;
    lines.push(castHeader);
    for (let i = 0; i < root.children.length; i++) {
      walk(root.children[i], '', i === root.children.length - 1);
    }
  }

  if (options.truncated) {
    lines.push(
      locale === 'zh-cn'
        ? '... (已达到最大步数上限，评估树已截断)'
        : '... (Max step limit reached, evaluation tree truncated)',
    );
  }

  return lines.join('\n');
}
